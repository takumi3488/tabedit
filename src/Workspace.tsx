import { Link } from "@tanstack/solid-router";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  flush,
  For,
  onSettled,
  Show,
} from "solid-js";
import MarkdownEditor from "./editor/MarkdownEditor";
import { exportMarkdown, openMarkdown, requestFileAccess } from "./lib/files";
import { createNoteIndex } from "./lib/search";
import {
  deleteNote,
  loadNotes,
  noteTitle,
  saveNote,
  syncNoteFile,
  type Note,
} from "./lib/notebook";

type LocalWriteState = "pending" | "current" | "failed";

type FileSyncFailure = {
  kind: "permission" | "sync";
  message: string;
};

const ACTIVE_NOTE_KEY = "tabedit.active-note";
const FILE_SYNC_DELAY = 450;
const WELCOME_BODY = `# Tabedit へようこそ

このまま書き始めるか、「新規ノート」で別の原稿を作れます。`;

function makeNote(body = "", fileName?: string): Note {
  return {
    id: crypto.randomUUID(),
    title: noteTitle(body, fileName),
    body,
    updatedAt: Date.now(),
  };
}

function issueMessage(reason: unknown, fallback: string): string {
  if (reason instanceof DOMException && reason.name === "QuotaExceededError") {
    return "端末の空き容量が足りません。閉じる前に原稿を書き出してください。";
  }
  // Use application messages, not platform error strings containing picker/API names.
  return reason instanceof Error && reason.name === "Error"
    ? reason.message
    : fallback;
}

function fileSyncFailure(error: unknown): FileSyncFailure {
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return {
      kind: "permission",
      message: "リンク先のファイルへのアクセス許可が必要です。",
    };
  }

  return {
    kind: "sync",
    message: issueMessage(
      error,
      "元ファイルを更新できません。別のファイルに書き出すか、開き直してください。",
    ),
  };
}

function unavailableFileFailure(): FileSyncFailure {
  return {
    kind: "sync",
    message:
      "元ファイルとの連携を保存できません。この原稿は端末に保存されています。Markdownを書き出すか、ファイルを開き直してください。",
  };
}

export default function Workspace() {
  const noteIndex = createNoteIndex();
  const [notes, setNotes] = createSignal<Note[]>([]);
  const [activeId, setActiveId] = createSignal<string>();
  const [query, setQuery] = createSignal("");
  const [sidebarOpen, setSidebarOpen] = createSignal(true);
  const [loading, setLoading] = createSignal(true);
  const [busyFiles, setFileBusy] = createStore<
    Record<string, true | undefined>
  >({});
  const [error, setError] = createSignal<string>();
  const [localStates, setLocalStates] = createSignal<
    Record<string, LocalWriteState>
  >({});
  const [localErrors, setLocalErrors] = createSignal<Record<string, string>>(
    {},
  );
  const [fileErrors, setFileError] = createStore<
    Record<string, FileSyncFailure | undefined>
  >({});
  const revisions = new Map<string, number>();
  const fileSyncTimers = new Map<string, number>();
  let localQueue: Promise<void> = Promise.resolve();
  let interaction = 0;
  let disposed = false;
  let searchInput!: HTMLInputElement;
  let sidebarToggleButton!: HTMLButtonElement;
  let sidebarContent!: HTMLElement;

  const activeNote = createMemo(() =>
    notes().find((note) => note.id === activeId()),
  );
  const visibleNotes = createMemo(() => {
    const all = notes();
    const search = query().trim();
    if (!search) return [...all].sort((a, b) => b.updatedAt - a.updatedAt);
    const notesById = new Map(all.map((note) => [note.id, note] as const));
    const matches: Note[] = [];
    for (const id of noteIndex.search(search)) {
      const note = notesById.get(id);
      if (note) matches.push(note);
    }
    return matches;
  });
  const activeLocalError = createMemo(() => {
    const note = activeNote();
    return note ? localErrors()[note.id] : undefined;
  });
  const activeFileError = createMemo(() => {
    const note = activeNote();
    return note ? fileErrors[note.id] : undefined;
  });

  function setLocalState(id: string, state: LocalWriteState) {
    setLocalStates((states) => ({ ...states, [id]: state }));
  }

  function isFileBusy(id: string | undefined) {
    return id ? busyFiles[id] : false;
  }

  function clearFileSyncTimer(id: string) {
    window.clearTimeout(fileSyncTimers.get(id));
    fileSyncTimers.delete(id);
  }

  function canSync(id: string) {
    flush();
    const note = notes().find((item) => item.id === id);
    return (
      !disposed &&
      note?.handle &&
      note.filePending &&
      !busyFiles[id] &&
      !fileErrors[id] &&
      (localStates()[id] ?? "current") === "current"
    );
  }

  function scheduleFileSync(id: string, immediate = document.hidden) {
    clearFileSyncTimer(id);
    if (!canSync(id)) return;
    const enqueue = () => {
      fileSyncTimers.delete(id);
      if (!canSync(id)) return;
      const revision = revisions.get(id);
      setFileBusy((s) => {
        s[id] = true;
      });
      void (async () => {
        try {
          const fileDigest = await syncNoteFile(id);
          if (disposed) return;
          if (fileDigest === undefined) {
            throw new Error(
              "リンク先の状態を確認できませんでした。Markdownを書き出すか、ファイルを開き直してください。",
            );
          }
          const filePending = revisions.get(id) !== revision;
          setNotes((all) =>
            all.map((note) =>
              note.id === id ? { ...note, fileDigest, filePending } : note,
            ),
          );
        } catch (reason) {
          if (!disposed)
            setFileError((s) => {
              s[id] = fileSyncFailure(reason);
            });
        } finally {
          setFileBusy((s) => {
            s[id] = undefined;
          });
          scheduleFileSync(id);
        }
      })();
    };
    if (immediate) enqueue();
    else fileSyncTimers.set(id, window.setTimeout(enqueue, FILE_SYNC_DELAY));
  }

  function flushHiddenFiles() {
    if (document.hidden) {
      for (const id of fileSyncTimers.keys()) scheduleFileSync(id, true);
    }
  }

  function markFileLinkUnavailable(id: string) {
    const note = notes().find((item) => item.id === id);
    if (!note) return;
    const unavailable: Note = {
      ...note,
      handle: undefined,
      fileDigest: undefined,
      fileBinding: undefined,
      filePending: undefined,
      fileLinkUnavailable: true,
    };
    replaceNote(unavailable);
    setFileError((s) => {
      s[id] = unavailableFileFailure();
    });
  }

  function queueLocalSave(note: Note, revision: number) {
    clearFileSyncTimer(note.id);
    setLocalState(note.id, "pending");
    const save = localQueue.then(() => {
      if (revisions.get(note.id) !== revision) return;
      const latest = notes().find((item) => item.id === note.id);
      if (!latest) return;
      return saveNote(latest);
    });
    localQueue = save.then(
      () => undefined,
      () => undefined,
    );
    void save.then(
      (result) => {
        if (revisions.get(note.id) !== revision) return;
        setLocalState(note.id, "current");
        setLocalErrors((errors) => {
          if (!(note.id in errors)) return errors;
          const next = { ...errors };
          delete next[note.id];
          return next;
        });
        if (result === "unlinked") markFileLinkUnavailable(note.id);
        else if (notes().find((item) => item.id === note.id)?.filePending)
          scheduleFileSync(note.id);
      },
      (reason: unknown) => {
        if (revisions.get(note.id) === revision) {
          setLocalState(note.id, "failed");
          setLocalErrors((errors) => ({
            ...errors,
            [note.id]: issueMessage(
              reason,
              "この端末に変更を反映できません。タブを閉じる前に原稿を書き出してください。",
            ),
          }));
        }
      },
    );
  }

  function replaceNote(note: Note) {
    noteIndex.put(note);
    setNotes((all) => all.map((item) => (item.id === note.id ? note : item)));
  }

  function rememberActive(id: string | undefined) {
    setActiveId(id);
    if (!id) return;
    try {
      localStorage.setItem(ACTIVE_NOTE_KEY, id);
    } catch {
      // Selection persistence is optional when browser storage is unavailable.
    }
  }

  function addNote(note: Note) {
    revisions.set(note.id, 0);
    noteIndex.put(note);
    setNotes((all) => [note, ...all]);
    queueLocalSave(note, 0);
    rememberActive(note.id);
  }

  function createNewNote() {
    interaction += 1;
    setError(undefined);
    addNote(makeNote());
  }

  function selectNote(id: string) {
    if (id === activeId()) return;
    interaction += 1;
    setError(undefined);
    rememberActive(id);
  }

  function updateBody(id: string, body: string) {
    const existing = notes().find((note) => note.id === id);
    if (!existing) return;
    interaction += 1;
    const revision = (revisions.get(id) ?? 0) + 1;
    revisions.set(id, revision);
    const note: Note = {
      ...existing,
      body,
      title: noteTitle(body, existing.fileName),
      updatedAt: Date.now(),
      filePending: existing.handle ? true : undefined,
    };
    replaceNote(note);
    queueLocalSave(note, revision);
  }

  async function initialize() {
    try {
      const loaded = await loadNotes();
      if (disposed) return;
      for (const note of loaded.notes) {
        revisions.set(note.id, 0);
        noteIndex.put(note);
        if (note.fileLinkUnavailable)
          setFileError((s) => {
            s[note.id] = unavailableFileFailure();
          });
      }
      setNotes(loaded.notes);
      if (loaded.unreadable.length)
        setError(
          `「${loaded.unreadable[0]}」${loaded.unreadable.length > 1 ? `ほか${loaded.unreadable.length - 1}件` : ""}を読み込めませんでした。`,
        );
      for (const note of loaded.notes) {
        if (note.handle && note.filePending) scheduleFileSync(note.id);
      }
      let preferred: string | null = null;
      try {
        preferred = localStorage.getItem(ACTIVE_NOTE_KEY);
      } catch {
        // Selection persistence is optional.
      }
      if (loaded.notes.length === 0) {
        if (!preferred && !loaded.unreadable.length)
          addNote(makeNote(WELCOME_BODY));
      } else {
        const selected =
          loaded.notes.find((note) => note.id === preferred) ?? loaded.notes[0];
        rememberActive(selected?.id);
      }
    } catch (reason) {
      if (!disposed)
        setError(
          issueMessage(
            reason,
            "ノートを読み込めません。ページを開き直してください。",
          ),
        );
    } finally {
      if (!disposed) setLoading(false);
    }
  }

  async function openFile() {
    const openingInteraction = ++interaction;
    setError(undefined);
    try {
      const opened = await openMarkdown();
      if (!opened) return;
      const note: Note = {
        ...makeNote(opened.body, opened.fileName),
        fileName: opened.fileName,
        handle: opened.handle,
        fileDigest: opened.fileDigest,
        fileBinding: opened.handle ? crypto.randomUUID() : undefined,
        filePending: opened.handle ? false : undefined,
      };
      revisions.set(note.id, 0);
      noteIndex.put(note);
      setNotes((all) => [note, ...all]);
      queueLocalSave(note, 0);
      if (interaction === openingInteraction) rememberActive(note.id);
    } catch (reason) {
      setError(
        issueMessage(
          reason,
          "ファイルを開けません。ファイルとアクセス権を確認してください。",
        ),
      );
    }
  }

  async function exportActiveMarkdown() {
    const snapshot = activeNote();
    if (!snapshot || isFileBusy(snapshot.id)) return;
    setError(undefined);
    clearFileSyncTimer(snapshot.id);
    setFileBusy((s) => {
      s[snapshot.id] = true;
    });
    try {
      const result = await exportMarkdown(snapshot);
      if (!result?.handle) return;
      const latest = notes().find((item) => item.id === snapshot.id);
      if (!latest) return;
      const currentRevision = (revisions.get(snapshot.id) ?? 0) + 1;
      revisions.set(snapshot.id, currentRevision);
      const filePending = latest.body !== snapshot.body;
      const updated: Note = {
        ...latest,
        fileName: result.fileName,
        handle: result.handle,
        fileDigest: result.fileDigest,
        fileBinding: crypto.randomUUID(),
        filePending,
        fileLinkUnavailable: undefined,
        title: noteTitle(latest.body, result.fileName),
      };
      replaceNote(updated);
      setFileError((s) => {
        s[updated.id] = undefined;
      });
      queueLocalSave(updated, currentRevision);
    } catch (reason) {
      setError(
        issueMessage(
          reason,
          "Markdownを書き出せません。別のファイルを選んでください。",
        ),
      );
    } finally {
      setFileBusy((s) => {
        s[snapshot.id] = undefined;
      });
      scheduleFileSync(snapshot.id);
    }
  }

  async function allowActiveFileAccess() {
    const snapshot = activeNote();
    if (
      !snapshot?.handle ||
      busyFiles[snapshot.id] ||
      activeFileError()?.kind !== "permission"
    )
      return;
    setError(undefined);
    setFileBusy((s) => {
      s[snapshot.id] = true;
    });
    try {
      await requestFileAccess(snapshot.handle);
      setFileError((s) => {
        s[snapshot.id] = undefined;
      });
    } catch (reason) {
      setFileError((s) => {
        s[snapshot.id] = fileSyncFailure(reason);
      });
    } finally {
      setFileBusy((s) => {
        s[snapshot.id] = undefined;
      });
      scheduleFileSync(snapshot.id, true);
    }
  }

  async function removeActiveNote() {
    const note = activeNote();
    const pendingLink = note?.handle && note.filePending;
    if (
      !note ||
      !window.confirm(
        `「${note.title}」をノート一覧から削除しますか？${
          pendingLink ? "\n元ファイルに反映されていない変更も失われます。" : ""
        }\nこの操作はローカルのノートだけに適用されます。`,
      )
    )
      return;
    interaction += 1;
    setError(undefined);
    const remaining = notes().filter((item) => item.id !== note.id);
    revisions.set(note.id, (revisions.get(note.id) ?? 0) + 1);
    clearFileSyncTimer(note.id);
    setFileError((s) => {
      s[note.id] = undefined;
    });
    noteIndex.remove(note.id);
    setNotes(remaining);
    setLocalStates((states) => {
      const next = { ...states };
      delete next[note.id];
      return next;
    });
    if (activeId() === note.id) rememberActive(remaining[0]?.id);
    try {
      const deletion = localQueue.then(() => deleteNote(note.id));
      localQueue = deletion.catch(() => undefined);
      await deletion;
      setLocalErrors((errors) => {
        const next = { ...errors };
        delete next[note.id];
        return next;
      });
    } catch {
      noteIndex.put(note);
      setNotes((all) =>
        all.some((item) => item.id === note.id) ? all : [...all, note],
      );
      const message =
        "ノートを削除できませんでした。ノートは一覧に戻しました。";
      setLocalState(note.id, "failed");
      setLocalErrors((errors) => ({ ...errors, [note.id]: message }));
      setError(message);
    }
  }

  function toggleSidebar() {
    const willClose = sidebarOpen();
    if (willClose && sidebarContent.contains(document.activeElement)) {
      sidebarToggleButton.focus();
    }
    setSidebarOpen(!willClose);
    flush();
  }

  function handleShortcut(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey === event.metaKey
    )
      return;
    if (event.shiftKey) {
      if (event.code !== "Digit1") return;
      event.preventDefault();
      if (!event.repeat) toggleSidebar();
      return;
    }
    const key = event.key.toLowerCase();
    if (key === "k") {
      event.preventDefault();
      setSidebarOpen(true);
      flush();
      searchInput.focus();
    } else if (key === "s") {
      event.preventDefault();
      const note = activeNote();
      if (note?.handle && note.filePending) scheduleFileSync(note.id, true);
    }
  }

  createEffect(
    () => Object.values(localStates()).some((state) => state !== "current"),
    (unsaved) => {
      if (!unsaved) return;
      const warn = (event: BeforeUnloadEvent) => {
        event.preventDefault();
        event.returnValue = true;
      };
      window.addEventListener("beforeunload", warn);
      return () => window.removeEventListener("beforeunload", warn);
    },
  );
  onSettled(() => {
    void initialize();
    window.addEventListener("keydown", handleShortcut);
    document.addEventListener("visibilitychange", flushHiddenFiles);
    return () => {
      disposed = true;
      for (const timer of fileSyncTimers.values()) window.clearTimeout(timer);
      fileSyncTimers.clear();
      window.removeEventListener("keydown", handleShortcut);
      document.removeEventListener("visibilitychange", flushHiddenFiles);
    };
  });

  return (
    <main class="workspace-shell">
      <header class="workspace-topbar">
        <Link class="brand-mark" to="/" aria-label="Tabedit ホーム">
          Tabedit
        </Link>
        <Show when={activeNote()?.fileName}>
          {(name) => (
            <span class="document-file-name" title={name()}>
              {name()}
            </span>
          )}
        </Show>
        <div class="workspace-topbar-actions">
          <button
            class="button"
            type="button"
            onClick={openFile}
            disabled={loading()}
            aria-label="ファイルを開く"
          >
            開く
          </button>
          <button
            class="button note-actions-toggle"
            type="button"
            aria-label="ノート操作"
            title="ノート操作"
            popovertarget="note-actions"
          >
            ⋯
          </button>
          <div
            id="note-actions"
            class="note-actions"
            popover="auto"
            onClick={(event) => event.currentTarget.hidePopover()}
          >
            <button
              class="button"
              type="button"
              onClick={() => void exportActiveMarkdown()}
              disabled={
                !activeNote() || loading() || isFileBusy(activeNote()?.id)
              }
            >
              Markdownを書き出す
            </button>
            <button
              class="button"
              type="button"
              onClick={() => void removeActiveNote()}
              disabled={
                !activeNote() || loading() || isFileBusy(activeNote()?.id)
              }
            >
              ノートを削除
            </button>
          </div>
        </div>
      </header>

      <div
        class={["workspace-layout", { "is-sidebar-collapsed": !sidebarOpen() }]}
      >
        <aside
          id="notes-sidebar"
          class="notes-sidebar"
          aria-label="ノートライブラリ"
        >
          <button
            class="button sidebar-toggle"
            type="button"
            ref={(button) => {
              sidebarToggleButton = button;
            }}
            aria-label="ノート一覧を開閉"
            aria-expanded={sidebarOpen() ? "true" : "false"}
            aria-controls="notes-sidebar-content"
            aria-keyshortcuts="Control+Shift+1 Meta+Shift+1"
            title="Ctrl+Shift+1 / ⌘+Shift+1"
            onClick={toggleSidebar}
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
            >
              <path
                d={sidebarOpen() ? "M10 3 5 8l5 5" : "M6 3l5 5-5 5"}
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <div
            id="notes-sidebar-content"
            class="notes-sidebar-content"
            ref={(element) => {
              sidebarContent = element;
            }}
            hidden={!sidebarOpen()}
          >
            <div class="sidebar-heading">
              <h2>ノート</h2>
              <button
                class="button button-new-note"
                type="button"
                onClick={createNewNote}
                disabled={loading()}
              >
                新規ノート
              </button>
            </div>
            <label class="search-field">
              <input
                ref={(input) => {
                  searchInput = input;
                }}
                type="search"
                aria-label="ノートを検索"
                aria-keyshortcuts="Control+K Meta+K"
                title="Ctrl+K / ⌘K"
                placeholder="ノートを検索"
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
              />
            </label>
            <div class="notes-list" aria-label="ノート一覧">
              <Show
                when={!loading()}
                fallback={<p class="list-message">ノートを読み込んでいます…</p>}
              >
                <Show
                  when={visibleNotes().length > 0}
                  fallback={
                    <p class="list-message">該当するノートはありません。</p>
                  }
                >
                  <For each={visibleNotes()}>
                    {(note) => (
                      <button
                        class="note-list-item"
                        type="button"
                        aria-label={note.title}
                        title={note.title}
                        aria-current={
                          activeId() === note.id ? "page" : undefined
                        }
                        onClick={() => selectNote(note.id)}
                      >
                        <span class="note-list-title">{note.title}</span>
                      </button>
                    )}
                  </For>
                </Show>
              </Show>
            </div>
          </div>
        </aside>

        <section class="writing-area" aria-label="Markdown エディター">
          <Show when={activeId()} keyed>
            {(id) => (
              <MarkdownEditor
                initialText={activeNote()?.body ?? ""}
                onChange={(body) => updateBody(id, body)}
              />
            )}
          </Show>
          <Show when={!activeNote() && !loading()}>
            <div class="empty-workspace">
              <h1>書くことから、はじめよう。</h1>
              <p>Markdown のノートを作成するか、ファイルを開いてください。</p>
              <button
                class="button button-primary"
                type="button"
                onClick={createNewNote}
              >
                最初のノートを作成
              </button>
            </div>
          </Show>
          <Show
            when={error() ?? activeLocalError() ?? activeFileError()?.message}
          >
            {(message) => (
              <div class="workspace-error" role="alert">
                {message()}
                <Show
                  when={
                    !activeLocalError() &&
                    activeFileError()?.kind === "permission" &&
                    activeNote()?.handle
                  }
                >
                  <button
                    class="button"
                    type="button"
                    onClick={() => void allowActiveFileAccess()}
                    disabled={isFileBusy(activeNote()?.id)}
                  >
                    アクセスを許可
                  </button>
                </Show>
              </div>
            )}
          </Show>
        </section>
      </div>
    </main>
  );
}
