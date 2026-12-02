import { expect, type Page } from "@playwright/test";

export const editor = (page: Page) =>
  page.getByRole("textbox", { name: "Markdown 本文" });

export async function writeBody(page: Page, body: string) {
  await editor(page).press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  if (body) await page.keyboard.insertText(body);
}

export function fileText(page: Page, fileName: string) {
  return page.evaluate(async (name) => {
    const directory = await navigator.storage.getDirectory();
    const file = await directory.getFileHandle(name);
    return (await file.getFile()).text();
  }, fileName);
}

export async function noteAction(
  page: Page,
  name: "Markdownを書き出す" | "ノートを削除",
) {
  await page.getByRole("button", { name: "ノート操作", exact: true }).click();
  const action = page.getByRole("button", { name, exact: true });
  await action.click();
  await expect(action).toBeHidden();
}

export async function expectFile(page: Page, name: string, body: string) {
  await expect(async () => {
    expect(await fileText(page, name)).toBe(body);
  }).toPass({ timeout: 5000 });
}

// Wait for committed bytes before navigating away, not for a UI badge or a timer.
export async function expectDraft(page: Page, body: string, fileName?: string) {
  await expect(async () => {
    const persisted = await page.evaluate(async (expectedFile) => {
      const id = localStorage.getItem("tabedit.active-note");
      if (!id) return;
      function result<T>(request: IDBRequest<T>): Promise<T> {
        return new Promise((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      }
      const db = await result(indexedDB.open("tabedit-notebook"));
      try {
        const note:
          { body?: string; revision: string; fileName?: string } | undefined =
          await result(db.transaction("notes").objectStore("notes").get(id));
        if (
          !note ||
          (expectedFile !== undefined && note.fileName !== expectedFile)
        )
          return;
        if (note.body !== undefined) return note.body;
        const root = await navigator.storage.getDirectory();
        const drafts = await root.getDirectoryHandle("tabedit-drafts");
        const file = await drafts.getFileHandle(`${note.revision}.md`);
        return (await file.getFile()).text();
      } finally {
        db.close();
      }
    }, fileName);
    expect(persisted).toBe(body);
  }).toPass({ timeout: 5000 });
}
