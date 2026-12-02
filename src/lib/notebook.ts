import { writeLinkedMarkdown } from "./files";
import { openDB, type DBSchema, type IDBPDatabase } from "idb";

export type Note = {
  id: string;
  title: string;
  body: string;
  updatedAt: number;
  fileName?: string;
  handle?: FileSystemFileHandle;
  fileDigest?: string;
  fileBinding?: string;
  fileLinkUnavailable?: true;
  filePending?: boolean;
};

type StoredNote = Omit<Note, "body"> & {
  revision: string;
  body?: string;
  fileAttempt?: string;
};

interface NotebookDatabase extends DBSchema {
  notes: {
    key: string;
    value: StoredNote;
  };
}

const DATABASE_NAME = "tabedit-notebook";
const NOTES_STORE = "notes";
const DRAFT_DIRECTORY = "tabedit-drafts";
const LOCK_NAME = `${DATABASE_NAME}:operations`;
const MAX_TITLE_LENGTH = 120;

let databasePromise: Promise<IDBPDatabase<NotebookDatabase>> | undefined;
let localOperationTail: Promise<void> = Promise.resolve();
const localSyncTails = new Map<string, Promise<void>>();
const knownRevisions = new Map<string, string>();

function remember(id: string, revision: string) {
  knownRevisions.set(id, revision);
}

function hasCrossTabLocks(): boolean {
  return typeof navigator !== "undefined" && !!navigator.locks;
}

async function serialize<T>(operation: () => Promise<T>): Promise<T> {
  if (hasCrossTabLocks())
    return await navigator.locks.request(LOCK_NAME, operation);

  const result = localOperationTail.then(operation);
  localOperationTail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
async function serializeFileSync<T>(
  id: string,
  operation: () => Promise<T>,
): Promise<T> {
  if (hasCrossTabLocks())
    return await navigator.locks.request(
      `${LOCK_NAME}:file-sync:${id}`,
      operation,
    );

  const previous = localSyncTails.get(id) ?? Promise.resolve();
  const result = previous.then(operation);
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  localSyncTails.set(id, settled);
  try {
    return await result;
  } finally {
    if (localSyncTails.get(id) === settled) localSyncTails.delete(id);
  }
}

function getDatabase(): Promise<IDBPDatabase<NotebookDatabase>> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(
      new Error(
        "このブラウザーではローカルデータを利用できません。ブラウザーの設定を確認してください。",
      ),
    );
  }

  if (!databasePromise) {
    databasePromise = openDB<NotebookDatabase>(DATABASE_NAME, 1, {
      upgrade(db) {
        db.createObjectStore(NOTES_STORE, { keyPath: "id" });
      },
    })
      .then((database) => {
        database.onversionchange = () => {
          database.close();
          databasePromise = undefined;
        };
        return database;
      })
      .catch((error: unknown) => {
        databasePromise = undefined;
        throw error;
      });
  }

  return databasePromise;
}

function draftFileName(revision: string): string {
  return `${revision}.md`;
}

async function getDraftDirectory(): Promise<
  FileSystemDirectoryHandle | undefined
> {
  if (!navigator.storage?.getDirectory) return undefined;

  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(DRAFT_DIRECTORY, { create: true });
  } catch {
    return undefined;
  }
}

async function removeOpfsBody(
  directory: FileSystemDirectoryHandle,
  revision: string,
): Promise<void> {
  try {
    await directory.removeEntry(draftFileName(revision));
  } catch {
    // Cleanup must not replace a saved note or mask the original failure.
  }
}

async function writeOpfsBody(
  directory: FileSystemDirectoryHandle,
  revision: string,
  body: string,
): Promise<void> {
  const name = draftFileName(revision);
  const file = await directory.getFileHandle(name, { create: true });
  let writable: FileSystemWritableFileStream | undefined;
  try {
    writable = await file.createWritable();
    await writable.write(body);
    await writable.close();
  } catch (error) {
    await writable?.abort().catch(() => {});
    await removeOpfsBody(directory, revision);
    throw error;
  }
}

async function readOpfsBody(
  directory: FileSystemDirectoryHandle | undefined,
  revision: string,
): Promise<string> {
  if (!directory)
    throw new Error("このノートのローカル本文を読み込めませんでした。");
  try {
    const file = await directory.getFileHandle(draftFileName(revision));
    return await (await file.getFile()).text();
  } catch (error) {
    throw new Error("このノートのローカル本文を読み込めませんでした。", {
      cause: error,
    });
  }
}

function revisionConflict(): Error {
  return new Error(
    "別のタブでこのノートが変更または削除されています。現在の下書きを書き出すか、最新のノートを再読み込みしてから操作してください。",
  );
}

function assertCurrentRevision(
  id: string,
  current: StoredNote | undefined,
): void {
  if (current?.revision !== knownRevisions.get(id)) throw revisionConflict();
}

async function mutateRecord<T>(
  database: IDBPDatabase<NotebookDatabase>,
  id: string,
  change: (current: StoredNote | undefined) => {
    next?: StoredNote | null;
    result: T;
  },
): Promise<T> {
  const tx = database.transaction(NOTES_STORE, "readwrite");
  try {
    const { next, result } = change(await tx.store.get(id));
    if (next === null) await tx.store.delete(id);
    else if (next) await tx.store.put(next);
    await tx.done;
    return result;
  } catch (error) {
    await tx.done.catch(() => {});
    throw error;
  }
}

function isDataCloneError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "DataCloneError";
}

function unlinkedRecord(record: StoredNote): StoredNote {
  const {
    handle: _handle,
    fileDigest: _fileDigest,
    filePending: _filePending,
    fileBinding: _fileBinding,
    fileAttempt: _fileAttempt,
    ...draft
  } = record;
  return { ...draft, fileLinkUnavailable: true };
}

function noteRecord(
  note: Note,
  revision: string,
  previous: StoredNote | undefined,
  bodyInOpfs: boolean,
): StoredNote {
  const { body, ...meta } = note;
  const record: StoredNote = {
    ...meta,
    revision,
    ...(bodyInOpfs ? {} : { body }),
  };

  if (record.handle) {
    delete record.fileLinkUnavailable;
    if (previous?.handle && previous.fileBinding === record.fileBinding) {
      if (previous.fileDigest === undefined) delete record.fileDigest;
      else record.fileDigest = previous.fileDigest;
      if (previous.fileAttempt === undefined) delete record.fileAttempt;
      else record.fileAttempt = previous.fileAttempt;
    } else {
      delete record.fileAttempt;
    }
  } else {
    delete record.fileDigest;
    delete record.filePending;
    delete record.fileBinding;
    delete record.fileAttempt;
  }
  return record;
}

async function commitRecord(
  database: IDBPDatabase<NotebookDatabase>,
  note: Note,
  revision: string,
  inOpfs: boolean,
) {
  const write = (unlink: boolean) =>
    mutateRecord(database, note.id, (previous) => {
      assertCurrentRevision(note.id, previous);
      const record = noteRecord(note, revision, previous, inOpfs);
      return {
        next: unlink ? unlinkedRecord(record) : record,
        result: previous,
      };
    });
  try {
    return { status: "saved" as const, previous: await write(false) };
  } catch (error) {
    if (!isDataCloneError(error)) throw error;
    return { status: "unlinked" as const, previous: await write(true) };
  }
}

function boundTitle(value: string): string {
  const title = value.trim();
  if (title.length <= MAX_TITLE_LENGTH) return title;

  let shortened = title.slice(0, MAX_TITLE_LENGTH - 1);
  const lastCodeUnit = shortened.charCodeAt(shortened.length - 1);
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
    shortened = shortened.slice(0, -1);
  }
  return `${shortened}…`;
}

export function noteTitle(body: string, fileName?: string): string {
  let start = 0;
  const endings = /\r\n?|\n/g;
  while (start <= body.length) {
    const newline = endings.exec(body);
    const line = body.slice(start, newline?.index);
    const trimmed = line.trim();
    if (trimmed) {
      const heading = trimmed.match(/^#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/u);
      return boundTitle(heading?.[1] ?? trimmed);
    }
    if (!newline) break;
    start = endings.lastIndex;
  }

  if (fileName) {
    const name = fileName.trim();
    const dot = name.lastIndexOf(".");
    const title = dot > 0 ? name.slice(0, dot) : name;
    if (title.trim()) return boundTitle(title);
  }
  return "無題のノート";
}

export function loadNotes(): Promise<{
  notes: Note[];
  unreadable: string[];
}> {
  return serialize(async () => {
    const database = await getDatabase();
    const records = await database.getAll(NOTES_STORE);
    const needsOpfs = records.some((record) => record.body === undefined);
    const directory = needsOpfs ? await getDraftDirectory() : undefined;

    knownRevisions.clear();
    for (const record of records) remember(record.id, record.revision);

    const results = await Promise.all(
      records.map(async (record) => {
        const { revision, body, fileAttempt: _fileAttempt, ...meta } = record;
        try {
          return {
            note: {
              ...meta,
              body: body ?? (await readOpfsBody(directory, revision)),
            } satisfies Note,
          };
        } catch {
          return {
            unreadable: record.title || record.fileName || "無題のノート",
          };
        }
      }),
    );

    const notes: Note[] = [];
    const unreadable: string[] = [];
    for (const result of results) {
      if (result.note) notes.push(result.note);
      else unreadable.push(result.unreadable);
    }
    notes.sort((left, right) => right.updatedAt - left.updatedAt);
    return { notes, unreadable };
  });
}

export async function saveNote(note: Note): Promise<"saved" | "unlinked"> {
  const database = await getDatabase();
  const directory = hasCrossTabLocks() ? await getDraftDirectory() : undefined;
  const inOpfs =
    directory &&
    typeof FileSystemFileHandle !== "undefined" &&
    typeof FileSystemFileHandle.prototype.createWritable === "function";

  const revision = crypto.randomUUID();
  if (inOpfs) await writeOpfsBody(directory, revision, note.body);

  try {
    return await serialize(async () => {
      const result = await commitRecord(database, note, revision, !!inOpfs);
      remember(note.id, revision);
      if (directory && result.previous && result.previous.body === undefined) {
        await removeOpfsBody(directory, result.previous.revision);
      }
      return result.status;
    });
  } catch (error) {
    if (inOpfs) await removeOpfsBody(directory, revision);
    throw error;
  }
}

export function syncNoteFile(id: string): Promise<string | undefined> {
  return serializeFileSync(id, async () => {
    const database = await getDatabase();
    const snapshot = await serialize(async () => {
      const current = await database.get(NOTES_STORE, id);
      assertCurrentRevision(id, current);
      if (!current?.handle) return;
      if (current.filePending === false) {
        remember(id, current.revision);
        return { kind: "confirmed" as const, digest: current.fileDigest };
      }
      if (!current.filePending) return;
      return {
        kind: "pending" as const,
        revision: current.revision,
        body:
          current.body ??
          (await readOpfsBody(await getDraftDirectory(), current.revision)),
        handle: current.handle,
        binding: current.fileBinding,
        expectedDigest: current.fileDigest,
        attemptedDigest: current.fileAttempt,
      };
    });
    if (!snapshot) return;
    if (snapshot.kind === "confirmed") return snapshot.digest;

    const prepare = async (precedingDigest: string, intendedDigest: string) => {
      await serialize(() =>
        mutateRecord(database, id, (latest) => {
          if (!latest?.handle || latest.fileBinding !== snapshot.binding) {
            throw new Error(
              "このノートの連携先が変更されています。最新のノートを再読み込みしてください。",
            );
          }
          if (
            latest.revision !== snapshot.revision &&
            latest.revision !== knownRevisions.get(id)
          ) {
            throw revisionConflict();
          }
          return {
            next: {
              ...latest,
              fileDigest: precedingDigest,
              fileAttempt: intendedDigest,
            },
            result: undefined,
          };
        }),
      );
    };

    const syncedDigest = await writeLinkedMarkdown(
      snapshot.handle,
      snapshot.body,
      snapshot.expectedDigest,
      snapshot.attemptedDigest,
      prepare,
    );

    return serialize(() =>
      mutateRecord(database, id, (latest) => {
        if (!latest?.handle || latest.fileBinding !== snapshot.binding)
          return { result: undefined };
        const { fileAttempt: _attempt, ...current } = latest;
        return {
          next: {
            ...current,
            fileDigest: syncedDigest,
            filePending:
              latest.revision !== snapshot.revision && latest.filePending,
          },
          result: syncedDigest,
        };
      }),
    );
  });
}

export function deleteNote(id: string): Promise<void> {
  return serialize(async () => {
    const database = await getDatabase();
    const previous = await mutateRecord(database, id, (current) => {
      assertCurrentRevision(id, current);
      return { next: current ? null : undefined, result: current };
    });
    knownRevisions.delete(id);
    if (previous && previous.body === undefined && hasCrossTabLocks()) {
      const directory = await getDraftDirectory();
      if (directory) await removeOpfsBody(directory, previous.revision);
    }
  });
}
