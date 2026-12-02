import type { Note } from "./notebook";

type FilePickerType = {
  description: string;
  accept: Record<string, string[]>;
};

type NativeFileHandle = FileSystemFileHandle & {
  queryPermission?(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: {
    mode: "readwrite";
  }): Promise<PermissionState>;
};

type ExclusiveWritableHandle = Omit<NativeFileHandle, "createWritable"> & {
  createWritable(options: {
    mode: "exclusive";
  }): Promise<FileSystemWritableFileStream>;
};

type FilePickerWindow = Window & {
  showOpenFilePicker?: (options: {
    multiple?: boolean;
    types?: FilePickerType[];
  }) => Promise<NativeFileHandle[]>;
  showSaveFilePicker?: (options: {
    suggestedName?: string;
    types?: FilePickerType[];
  }) => Promise<NativeFileHandle>;
};

type FileLink = {
  fileName: string;
  handle?: FileSystemFileHandle;
  fileDigest?: string;
};

const markdownType: FilePickerType = {
  description: "Markdown",
  accept: { "text/markdown": [".md", ".markdown"] },
};

function cancelled(error: unknown): undefined {
  if (error instanceof DOMException && error.name === "AbortError")
    return undefined;
  throw error;
}

function safeSuggestedName(note: Note): string {
  const source = note.fileName || note.title || "無題のノート";
  const basename = source.split(/[\\/]/u).at(-1) ?? "";
  let name = basename
    .normalize("NFC")
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, "-")
    .trim()
    .replace(/[. ]+$/u, "");

  if (!name || name === "." || name === "..") name = "無題のノート";
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(name)) {
    name = `_${name}`;
  }
  if (!/\.(?:md|markdown)$/iu.test(name)) name += ".md";
  return name;
}

const readwrite = { mode: "readwrite" } as const;

async function digestBytes(bytes: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function digestFile(handle: FileSystemFileHandle): Promise<string> {
  const file = await handle.getFile();
  return digestBytes(await file.arrayBuffer());
}

function externalChangeError(): Error {
  return new Error(
    "このファイルは外部で変更されています。Markdownを書き出すときに別のファイルを選ぶか、ファイルを開き直してください。",
  );
}

type LinkedWrite = {
  expectedDigest?: string;
  attemptedDigest?: string;
  prepare?: (currentDigest: string, nextDigest: string) => Promise<void>;
};

// The exclusive browser lock does not exclude native editors. A native write in
// the final check-to-close gap can still race; readback detects a surviving change
// but the filesystem API provides no compare-and-swap to prevent that race.
async function writeFile(
  handle: FileSystemFileHandle,
  body: string,
  link?: LinkedWrite,
): Promise<string> {
  const bodyBytes = new TextEncoder().encode(body);
  const nextDigest = await digestBytes(bodyBytes);
  const writable = await (handle as ExclusiveWritableHandle).createWritable({
    mode: "exclusive",
  });

  try {
    const currentDigest = await digestFile(handle);
    if (currentDigest === nextDigest) {
      await writable.abort();
      return currentDigest;
    }
    if (
      link &&
      currentDigest !== link.expectedDigest &&
      currentDigest !== link.attemptedDigest
    ) {
      if (
        link.expectedDigest === undefined &&
        link.attemptedDigest === undefined
      ) {
        throw new Error(
          "元ファイルの内容を確認できません。外部で変更された可能性があります。別のファイルを選ぶか、ファイルを開き直してください。",
        );
      }
      throw externalChangeError();
    }

    if (link?.prepare) await link.prepare(currentDigest, nextDigest);

    await writable.write(bodyBytes);
    if ((await digestFile(handle)) !== currentDigest) {
      throw externalChangeError();
    }
    await writable.close();

    const readbackDigest = await digestFile(handle);
    if (readbackDigest !== nextDigest) throw externalChangeError();
    return readbackDigest;
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

export async function writeLinkedMarkdown(
  handle: NativeFileHandle,
  body: string,
  expectedDigest: string | undefined,
  attemptedDigest: string | undefined,
  prepare: (currentDigest: string, nextDigest: string) => Promise<void>,
): Promise<string> {
  const permission = await handle
    .queryPermission?.(readwrite)
    .catch(() => undefined);
  if (permission === undefined) {
    throw new Error(
      "この環境では元ファイルのアクセス許可を確認できません。原稿は「Markdownを書き出す」で取り出せます。",
    );
  }
  if (permission !== "granted") {
    if (!handle.requestPermission) {
      throw new Error(
        "ファイルへの書き込み許可がありません。このブラウザーでは再取得できないため、Markdownを書き出してください。",
      );
    }
    throw new DOMException(
      "このファイルを更新するにはアクセス許可が必要です。",
      "NotAllowedError",
    );
  }
  return writeFile(handle, body, { expectedDigest, attemptedDigest, prepare });
}

async function openWithInput(): Promise<File | undefined> {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".md,.markdown,text/markdown";
  input.hidden = true;
  document.body.append(input);
  try {
    return await new Promise<File | undefined>((resolve) => {
      input.onchange = () => resolve(input.files?.[0]);
      input.oncancel = () => resolve(undefined);
      input.click();
    });
  } finally {
    input.remove();
  }
}

function downloadMarkdown(body: string, fileName: string): void {
  const url = URL.createObjectURL(
    new Blob([body], { type: "text/markdown;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

export async function openMarkdown(): Promise<
  (FileLink & { body: string }) | undefined
> {
  const pickerWindow = window as FilePickerWindow;
  let handle: NativeFileHandle | undefined;
  let file: File | undefined;
  if (pickerWindow.showOpenFilePicker) {
    const handles = await pickerWindow
      .showOpenFilePicker({ types: [markdownType] })
      .catch(cancelled);
    handle = handles?.[0];
    if (handle) {
      await handle.requestPermission?.(readwrite).catch(() => undefined);
      file = await handle.getFile();
    }
  } else {
    file = await openWithInput();
  }
  if (!file) return undefined;
  if (!handle) return { body: await file.text(), fileName: file.name };

  const bytes = await file.arrayBuffer();
  return {
    body: new TextDecoder().decode(bytes),
    fileName: file.name,
    handle,
    fileDigest: await digestBytes(bytes),
  };
}

export async function exportMarkdown(
  note: Note,
): Promise<FileLink | undefined> {
  const pickerWindow = window as FilePickerWindow;
  const suggestedName = safeSuggestedName(note);
  if (pickerWindow.showSaveFilePicker) {
    const handle = await pickerWindow
      .showSaveFilePicker({
        suggestedName,
        types: [markdownType],
      })
      .catch(cancelled);
    if (!handle) return undefined;

    const original =
      note.handle &&
      (handle === note.handle || (await handle.isSameEntry(note.handle)));
    const fileDigest = await writeFile(
      handle,
      note.body,
      original ? { expectedDigest: note.fileDigest } : undefined,
    );
    return {
      fileName: handle.name,
      handle,
      fileDigest,
    };
  }

  downloadMarkdown(note.body, suggestedName);
}

export async function requestFileAccess(
  handle: NativeFileHandle,
): Promise<void> {
  if (!handle.requestPermission) {
    throw new Error(
      "このブラウザーではファイルへの許可を再取得できません。Markdownを書き出してください。",
    );
  }
  const permission = await handle
    .requestPermission(readwrite)
    .catch(() => undefined);
  if (permission !== "granted") {
    throw new DOMException(
      "ファイルへの書き込み許可がありません。Markdownを書き出してください。",
      "NotAllowedError",
    );
  }
}
