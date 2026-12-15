import { EventEmitter, once } from "node:events";
import { expect, test, type Page } from "@playwright/test";
import {
  editor,
  expectDraft,
  expectFile,
  noteAction,
  writeBody,
} from "./editor";

// Replace the OS chooser, not the file: reads, writes and IndexedDB cloning are native.
async function chooseDestination(page: Page) {
  await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    const handle = await dir.getFileHandle("draft.md", { create: true });
    Object.defineProperty(window, "showOpenFilePicker", {
      value: async () => [handle],
    });
    Object.defineProperty(window, "showSaveFilePicker", {
      value: async () => handle,
    });
  });
}

test("書き込み許可がなくても原稿は残り、明示的な許可と再読込で連携を再開する", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const state = sessionStorage.getItem("test-permission");
    Object.defineProperty(FileSystemFileHandle.prototype, "queryPermission", {
      value:
        state === "missing"
          ? undefined
          : async () => sessionStorage.getItem("test-permission") ?? "denied",
    });
    Object.defineProperty(FileSystemFileHandle.prototype, "requestPermission", {
      value: async () => {
        const count = Number(sessionStorage.getItem("permission-requests"));
        sessionStorage.setItem("permission-requests", String(count + 1));
        const activated = navigator.userActivation.isActive;
        sessionStorage.setItem("permission-request-gesture", String(activated));
        if (activated && sessionStorage.getItem("allow-request") === "yes") {
          sessionStorage.setItem("test-permission", "granted");
          return "granted";
        }
        return "denied";
      },
    });
  });
  await page.goto("/?la=ja");
  await chooseDestination(page);
  await page.getByRole("button", { name: "ファイルを開く" }).click();
  await expect(page.getByText("draft.md", { exact: true })).toBeVisible();
  const requests = () =>
    page.evaluate(() => Number(sessionStorage.getItem("permission-requests")));
  const afterOpen = await requests();
  let downloads = 0;
  page.on("download", () => downloads++);
  const text = "許可を待つ間に書いた原稿";
  await writeBody(page, text);
  await expectDraft(page, text);
  await expect(page.getByRole("alert")).toContainText("許可");
  await expect(
    page.getByRole("button", { name: "アクセスを許可" }),
  ).toBeVisible();
  await expectFile(page, "draft.md", "");
  expect(await requests()).toBe(afterOpen);

  await page.evaluate(() => sessionStorage.setItem("allow-request", "yes"));
  await page.getByRole("button", { name: "アクセスを許可" }).click();
  await expect.poll(requests).toBe(afterOpen + 1);
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("permission-request-gesture"),
    ),
  ).toBe("true");
  await expectFile(page, "draft.md", text);
  await expectDraft(page, text);
  expect(await requests()).toBe(afterOpen + 1);

  const resumed = "再読込後に再開する原稿";
  await page.evaluate(() =>
    sessionStorage.setItem("test-permission", "denied"),
  );
  await page.reload();
  await expect(editor(page)).toContainText(text);
  await expectDraft(page, text);
  await writeBody(page, resumed);
  await expectDraft(page, resumed);
  await expect(page.getByRole("alert")).toContainText("許可");
  await expectFile(page, "draft.md", text);
  expect(await requests()).toBe(afterOpen + 1);

  await page.evaluate(() =>
    sessionStorage.setItem("test-permission", "missing"),
  );
  await page.reload();
  await expect(editor(page)).toContainText(resumed);
  await expectDraft(page, resumed);
  await expect(page.getByRole("alert")).toContainText("許可");
  await expectFile(page, "draft.md", text);
  expect(await requests()).toBe(afterOpen + 1);

  await page.evaluate(() =>
    sessionStorage.setItem("test-permission", "granted"),
  );
  await page.reload();
  await expectFile(page, "draft.md", resumed);
  await expectDraft(page, resumed);
  expect(await requests()).toBe(afterOpen + 1);
  expect(downloads).toBe(0);
});

test("自動保存中の追記を古い書き込み完了で取り消さない", async ({ page }) => {
  await page.goto("/?la=ja");
  await chooseDestination(page);
  await page.getByRole("button", { name: "新規ノート" }).click();
  await writeBody(page, "最初の原稿");
  await expectDraft(page, "最初の原稿");
  await noteAction(page, "Markdownを書き出す");
  await expect(page.getByText("draft.md", { exact: true })).toBeVisible();
  await expectFile(page, "draft.md", "最初の原稿");

  const gate = new EventEmitter();
  const release = once(gate, "continue");
  let checking = false;
  await page.exposeFunction("testWritePermission", async () => {
    checking = true;
    await release;
    return "granted";
  });
  await page.evaluate(() => {
    Object.defineProperty(FileSystemFileHandle.prototype, "queryPermission", {
      value: Reflect.get(window, "testWritePermission"),
    });
  });
  await writeBody(page, "転記中の原稿");
  await expect.poll(() => checking).toBe(true);
  await writeBody(page, "転記中に追記した最終稿");
  await expect(editor(page)).toContainText("転記中に追記した最終稿");
  await expect(page.getByText("draft.md", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /保存|save/i })).toHaveCount(0);
  await expect(page.getByText(/保存|save/i)).toHaveCount(0);
  await expect(
    page.locator("[aria-live]").filter({ hasText: /保存|saving|saved/i }),
  ).toHaveCount(0);
  expect(await page.title()).not.toMatch(/保存|save/i);
  await expectDraft(page, "転記中に追記した最終稿");

  await page.getByRole("button", { name: "新規ノート" }).click();
  await writeBody(page, "別ノートの原稿");
  await expectDraft(page, "別ノートの原稿");
  gate.emit("continue");
  await expectFile(page, "draft.md", "転記中に追記した最終稿");
  await page.getByRole("button", { name: "転記中に追記した最終稿" }).click();
  await expectDraft(page, "転記中に追記した最終稿");
  await page.reload();
  await expect(editor(page)).toContainText("転記中に追記した最終稿");
  await expectDraft(page, "転記中に追記した最終稿");
});

test("未反映のリンク付きノート削除をキャンセルすると最新の原稿が残る", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(FileSystemFileHandle.prototype, "queryPermission", {
      value: async () => "denied",
    });
  });
  await page.goto("/?la=ja");
  await chooseDestination(page);
  await page.getByRole("button", { name: "新規ノート" }).click();
  await writeBody(page, "保存済みの原稿");
  await expectDraft(page, "保存済みの原稿");
  await noteAction(page, "Markdownを書き出す");
  await expectFile(page, "draft.md", "保存済みの原稿");

  await writeBody(page, "この端末だけの最新版");
  await expectDraft(page, "この端末だけの最新版");
  await expect(page.getByRole("alert")).toContainText("許可");
  let confirmation = "";
  page.once("dialog", (dialog) => {
    confirmation = dialog.message();
    void dialog.dismiss();
  });
  await noteAction(page, "ノートを削除");
  expect(confirmation).toContain(
    "元ファイルに反映されていない変更も失われます",
  );
  await expect(editor(page)).toContainText("この端末だけの最新版");
  await expectDraft(page, "この端末だけの最新版");
  await expectFile(page, "draft.md", "保存済みの原稿");
});

test("別の書き出しに失敗してもファイル許可の操作を続けられる", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(FileSystemFileHandle.prototype, "queryPermission", {
      value: async () => "denied",
    });
  });
  await page.goto("/?la=ja");
  await chooseDestination(page);
  await page.getByRole("button", { name: "新規ノート" }).click();
  await writeBody(page, "連携先より新しい原稿");
  await expectDraft(page, "連携先より新しい原稿");
  await noteAction(page, "Markdownを書き出す");
  await expectFile(page, "draft.md", "連携先より新しい原稿");

  await writeBody(page, "連携を再開したい原稿");
  await expectDraft(page, "連携を再開したい原稿");
  await expect(page.getByRole("alert")).toContainText("許可");
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      value: async () => {
        throw new Error("別の書き出しに失敗しました");
      },
    });
  });
  await noteAction(page, "Markdownを書き出す");
  await expect(page.getByRole("alert")).toContainText(
    "別の書き出しに失敗しました",
  );
  await expect(
    page.getByRole("button", { name: "アクセスを許可" }),
  ).toBeVisible();
});
