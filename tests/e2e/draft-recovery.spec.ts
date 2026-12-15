import { expect, test } from "@playwright/test";
import {
  editor,
  expectDraft,
  expectFile,
  noteAction,
  writeBody,
} from "./editor";

test("OPFS が読み取り専用でも空でない本文を復元し、C# の見出しを保持する", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(FileSystemFileHandle.prototype, "createWritable");
  });
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const body = "# C#\n\n読み取り専用環境で書いた原稿。";
  await writeBody(page, body);
  await expectDraft(page, body);
  await expect(
    page.getByRole("button", { name: "C#", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(editor(page)).toContainText("読み取り専用環境で書いた原稿。");
  await expectDraft(page, body);
});

test("Web Locks がない複数タブでも最新の下書きと連携ファイルを守る", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: undefined,
    });
  });
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const initial = "# 二つのタブ\n\n初稿";
  await writeBody(page, initial);
  await expectDraft(page, initial);
  await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    const file = await dir.getFileHandle("shared.md", { create: true });
    Object.defineProperty(window, "showSaveFilePicker", {
      value: async () => file,
    });
  });
  await noteAction(page, "Markdownを書き出す");
  await expect(page.getByText("shared.md", { exact: true })).toBeVisible();
  await expectFile(page, "shared.md", initial);
  await expectDraft(page, initial, "shared.md");

  const other = await context.newPage();
  await other.goto("/?la=ja");
  await expect(editor(other)).toContainText("初稿");
  await expect(other.getByText("shared.md", { exact: true })).toBeVisible();
  const latest = "# 二つのタブ\n\n先に保存した決定稿";
  await writeBody(page, latest);
  await expectDraft(page, latest);
  await expectFile(page, "shared.md", latest);
  const conflicting = "# 二つのタブ\n\n別名で救出する原稿";
  await writeBody(other, conflicting);
  await expect(other.getByRole("alert")).toBeVisible();
  await expectDraft(other, latest, "shared.md");
  await expect(editor(other)).toContainText("別名で救出する原稿");
  await expectFile(page, "shared.md", latest);

  await page.reload();
  await expect(editor(page)).toContainText("先に保存した決定稿");
  await expectDraft(page, latest);
  const bodyInIdb = await page.evaluate(async () => {
    const id = localStorage.getItem("tabedit.active-note");
    if (id === null) throw new Error("Expected an active draft");
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("tabedit-notebook");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const get = database.transaction("notes").objectStore("notes").get(id);
    const note = await new Promise<{ body?: string }>((resolve, reject) => {
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    database.close();
    return note.body;
  });
  expect(bodyInIdb).toBe(latest);
});

test("壊れたOPFS本文があっても他のノートを復元し、レコードを残す", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("tabedit-notebook");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const directory = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle("tabedit-drafts", { create: true });
    const file = await directory.getFileHandle("healthy.md", { create: true });
    const writer = await file.createWritable();
    await writer.write("復元できる本文");
    await writer.close();
    const tx = database.transaction("notes", "readwrite");
    tx.objectStore("notes").put({
      id: "healthy-note",
      title: "復元できるノート",
      updatedAt: Date.now(),
      revision: "healthy",
    });
    tx.objectStore("notes").put({
      id: "unreadable-note",
      title: "壊れた下書き",
      updatedAt: Date.now() + 1,
      revision: "missing",
    });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
    localStorage.setItem("tabedit.active-note", "healthy-note");
    database.close();
  });

  await page.reload();
  await expect(editor(page)).toContainText("復元できる本文");
  await expect(page.getByRole("alert")).toContainText("壊れた下書き");
  const unreadableStillStored = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("tabedit-notebook");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const get = database
      .transaction("notes")
      .objectStore("notes")
      .get("unreadable-note");
    const record = await new Promise<{ revision: string }>(
      (resolve, reject) => {
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      },
    );
    database.close();
    return record?.revision;
  });
  expect(unreadableStillStored).toBe("missing");
});

test("保存できないファイルハンドルを外しても下書き本文を保存する", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.evaluate(async () => {
    const directory = await navigator.storage.getDirectory();
    const handle = await directory.getFileHandle("uncloneable.md", {
      create: true,
    });
    const writer = await handle.createWritable();
    await writer.write("複製できないリンクの本文");
    await writer.close();
    const uncloneable = new Proxy(handle, {
      get(target, property) {
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    Object.defineProperty(window, "showOpenFilePicker", {
      configurable: true,
      value: async () => [uncloneable],
    });
  });
  await page
    .getByRole("button", { name: "ファイルを開く", exact: true })
    .click();
  await expectDraft(page, "複製できないリンクの本文");
  const state = await page.evaluate(async () => {
    const id = localStorage.getItem("tabedit.active-note");
    if (id === null) throw new Error("Expected an active draft");
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("tabedit-notebook");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const get = database.transaction("notes").objectStore("notes").get(id);
    const note = await new Promise<Record<string, unknown>>(
      (resolve, reject) => {
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      },
    );
    database.close();
    return {
      unavailable: note.fileLinkUnavailable,
      linkFields: ["handle", "fileDigest", "filePending", "fileBinding"].filter(
        (key) => Object.hasOwn(note, key),
      ),
    };
  });
  expect(state.unavailable).toBe(true);
  expect(state.linkFields).toEqual([]);
});

test("未確認の連携書き込み後に編集してもジャーナルと新しい本文を保つ", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const initial = "# ジャーナル\n\n初稿";
  await writeBody(page, initial);
  await expectDraft(page, initial);
  await page.evaluate(async () => {
    const directory = await navigator.storage.getDirectory();
    const handle = await directory.getFileHandle("journal.md", {
      create: true,
    });
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      value: async () => handle,
    });
  });
  await noteAction(page, "Markdownを書き出す");
  await expectFile(page, "journal.md", initial);
  await page.evaluate(() => {
    const originalPut = IDBObjectStore.prototype.put;
    let failNextAcknowledgement = true;
    Object.defineProperty(IDBObjectStore.prototype, "put", {
      configurable: true,
      value: function (this: IDBObjectStore, value: { filePending?: boolean }) {
        const request = originalPut.call(this, value);
        if (failNextAcknowledgement && value?.filePending === false) {
          failNextAcknowledgement = false;
          this.transaction.abort();
        }
        return request;
      },
    });
  });

  const writtenBeforeAck = "# ジャーナル\n\n書き込み後に確認失敗";
  await writeBody(page, writtenBeforeAck);
  await expectFile(page, "journal.md", writtenBeforeAck);
  await expect(page.getByRole("alert")).toBeVisible();
  const editedAfterFailure = "# ジャーナル\n\n失敗後に追記した本文";
  await writeBody(page, editedAfterFailure);
  await expectDraft(page, editedAfterFailure, "journal.md");
  const journal = await page.evaluate(async () => {
    const id = localStorage.getItem("tabedit.active-note");
    if (id === null) throw new Error("Expected an active draft");
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("tabedit-notebook");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const get = database.transaction("notes").objectStore("notes").get(id);
    const note = await new Promise<{
      fileAttempt?: string;
      filePending?: boolean;
    }>((resolve, reject) => {
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    database.close();
    return note;
  });
  expect(journal.filePending).toBe(true);
  expect(journal.fileAttempt).toMatch(/^[a-f0-9]{64}$/);

  await page.reload();
  await expectFile(page, "journal.md", editedAfterFailure);
  await expect(editor(page)).toContainText("失敗後に追記した本文");
});
