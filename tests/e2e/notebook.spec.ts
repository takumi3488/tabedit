import { expect, test, type Download, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  editor,
  expectDraft,
  expectFile,
  noteAction,
  writeBody,
} from "./editor";

const button = (page: Page, name: string) => page.getByRole("button", { name });

async function downloadedText(download: Download) {
  return readFile(await download.path(), "utf8");
}

test("edits Markdown in place and keeps rapid and empty drafts across note changes and reloads", async ({
  page,
}) => {
  await page.goto("/?la=ja");

  await button(page, "新規ノート").click();
  const body =
    "最初のノート\n\n# 見出し\n\nここは **太字** の段落です。\n\n- 一つ\n- 二つ";
  const markdown = editor(page);
  await markdown.fill(body);
  await expect(markdown).toContainText("見出し");
  await expect(markdown).toContainText("太字");
  await expect(markdown).not.toContainText("**太字**");

  const sourceToggle = button(page, "ソース表示");
  const initiallyRaw =
    (await sourceToggle.getAttribute("aria-pressed")) === "true";
  if (!initiallyRaw) await sourceToggle.click();
  await expect(sourceToggle).toHaveAttribute("aria-pressed", "true");
  await expect(markdown).toContainText("**太字**");
  await sourceToggle.click();
  await expect(sourceToggle).toHaveAttribute("aria-pressed", "false");
  await expect(markdown).toContainText("見出し");
  await expect(markdown).toContainText("太字");
  await expect(markdown).not.toContainText("**太字**");
  await expect(markdown).toContainText("二つ");

  await markdown.fill("最初のノート\n\n古い草稿");
  await markdown.fill("最初のノート\n\n最新の草稿");
  await button(page, "新規ノート").click();
  await markdown.fill("二つ目のノート\n\n別の本文");
  await button(page, "最初のノート").click();
  await expect(markdown).toContainText("最新の草稿");
  await expect(markdown).not.toContainText("古い草稿");

  await page.reload();
  await button(page, "二つ目のノート").click();
  await expect(markdown).toContainText("別の本文");
  await markdown.fill("");
  await expectDraft(page, "");
  await page.reload();
  await expect(button(page, "無題のノート")).toBeVisible();
  await expect(markdown).toHaveText("");
});

test("searches Japanese note bodies and removes edited and deleted matches", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await button(page, "新規ノート").click();
  const markdown = editor(page);
  await markdown.fill("科学の記録\n\n宇宙探査 はやぶさ2 の帰還を調べた");
  await button(page, "新規ノート").click();
  await markdown.fill("旅の記録\n\n京都の喫茶店で読書");

  const search = page.getByRole("searchbox", { name: "ノートを検索" });
  await search.fill("はやぶさ2");
  await expect(button(page, "科学の記録")).toBeVisible();
  await expect(button(page, "旅の記録")).toHaveCount(0);

  await search.fill("");
  await button(page, "科学の記録").click();
  await markdown.fill("科学の記録\n\n海洋調査 しんかい6500 の記録");
  await search.fill("はやぶさ2");
  await expect(button(page, "科学の記録")).toHaveCount(0);
  await search.fill("しんかい6500");
  await expect(button(page, "科学の記録")).toBeVisible();

  await search.fill("");
  await button(page, "科学の記録").click();
  page.once("dialog", (dialog) => dialog.accept());
  await noteAction(page, "ノートを削除");
  await search.fill("しんかい6500");
  await expect(button(page, "科学の記録")).toHaveCount(0);
});

test("imports and exports UTF-8 Markdown through the browser chooser and download fallback", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showOpenFilePicker", {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      value: undefined,
    });
  });
  await page.goto("/?la=ja");

  let downloads = 0;
  page.on("download", () => downloads++);
  await button(page, "新規ノート").click();
  await editor(page).fill("キャンセル前のノート");
  await expectDraft(page, "キャンセル前のノート");
  expect(downloads).toBe(0);
  const beforeCancel = page.waitForEvent("filechooser");
  await button(page, "ファイルを開く").click();
  await (await beforeCancel).setFiles([]);
  await expect(editor(page)).toContainText("キャンセル前のノート");

  const content =
    "# 東京の記録\r\n\r\n日本語の本文と UTF-8: 雪、春、喫茶店。\r\n\r\n| 店名 | 区 |\r\n| :--- | ---: |\r\n| 栞 | 北 |\r\n";
  const chooser = page.waitForEvent("filechooser");
  await button(page, "ファイルを開く").click();
  await (
    await chooser
  ).setFiles({
    name: "東京の記録.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(content, "utf8"),
  });
  await expect(editor(page)).toContainText("喫茶店");
  await expect(editor(page)).toContainText("雪、春");

  const downloadPromise = page.waitForEvent("download");
  await noteAction(page, "Markdownを書き出す");
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.md$/i);
  expect(await downloadedText(download)).toBe(content);

  const cell = page.getByRole("textbox", { name: "本文 1行 2列", exact: true });
  await cell.fill("南|北");
  const edited = content.replace("| 栞 | 北 |", "| 栞 | 南\\|北 |");
  await expectDraft(page, edited);
  const editedDownload = page.waitForEvent("download");
  await noteAction(page, "Markdownを書き出す");
  expect(await downloadedText(await editedDownload)).toBe(edited);
});

test("編集を連携ファイルに反映し、競合後は書き出したコピーだけを更新する", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.evaluate(async () => {
    const directory = await navigator.storage.getDirectory();
    const handle = await directory.getFileHandle("picked-note.md", {
      create: true,
    });
    const writable = await handle.createWritable();
    await writable.write("OPFS の元ファイル\n\n保存前の内容");
    await writable.close();
    Object.defineProperty(window, "showOpenFilePicker", {
      configurable: true,
      value: async () => [handle],
    });
  });

  await button(page, "ファイルを開く").click();
  const markdown = editor(page);
  await expect(markdown).toContainText("OPFS の元ファイル");
  const updated = "OPFS の元ファイル\n\n実際のファイルハンドルへ保存";
  await writeBody(page, "OPFS の元ファイル\n\n途中稿");
  await writeBody(page, updated);
  await button(page, "新規ノート").click();
  await expectFile(page, "picked-note.md", updated);
  await button(page, "OPFS の元ファイル").click();
  await page.reload();
  await expect(markdown).toContainText("実際のファイルハンドルへ保存");
  await writeBody(page, "");
  await expectDraft(page, "");
  await expectFile(page, "picked-note.md", "");

  await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    const handle = await dir.getFileHandle("picked-note.md");
    const writer = await handle.createWritable();
    await writer.write("外部アプリで編集した原稿");
    await writer.close();
    let savePickerCall = 0;
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      value: async () =>
        savePickerCall++ === 0
          ? handle
          : dir.getFileHandle("copy.md", { create: true }),
    });
  });
  await writeBody(page, updated);
  await expect(page.getByRole("alert")).toContainText("外部で変更");
  await noteAction(page, "Markdownを書き出す");
  await expect(page.getByRole("alert")).toContainText("外部で変更");
  await expectFile(page, "picked-note.md", "外部アプリで編集した原稿");
  await noteAction(page, "Markdownを書き出す");
  await expectFile(page, "copy.md", updated);
  await writeBody(page, "保存先を変えた後の追記");
  await expectFile(page, "copy.md", "保存先を変えた後の追記");
  await expectFile(page, "picked-note.md", "外部アプリで編集した原稿");
});

test("タスクのチェックを本文で切り替えるとMarkdownの原稿にも反映する", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await button(page, "新規ノート").click();
  const markdown = editor(page);
  await markdown.fill("# 進行表\n\n- [ ] 校正\n\n作業メモ");
  await page.getByRole("checkbox", { name: "タスクの完了" }).check();
  await button(page, "ソース表示").click();
  await expect(markdown).toContainText("- [x] 校正");
  await expectDraft(page, "# 進行表\n\n- [x] 校正\n\n作業メモ");
  await page.reload();
  await expect(
    page.getByRole("checkbox", { name: "タスクの完了" }),
  ).toBeChecked();
});

test("loads the installable app once, then navigates, edits, reloads, and searches offline", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      value: undefined,
    });
  });
  await page.goto("/?la=ja");
  const manifestHref = await page
    .locator('link[rel="manifest"]')
    .getAttribute("href");
  expect(manifestHref).toBeTruthy();
  const manifestResponse = await page.request.get(
    new URL(manifestHref!, page.url()).toString(),
  );
  expect(manifestResponse.ok()).toBeTruthy();
  const manifest = await manifestResponse.json();
  expect(manifest.name ?? manifest.short_name).toContain("Tabedit");

  const activeWorker = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return Boolean(registration.active?.scriptURL);
  });
  expect(activeWorker).toBe(true);
  await page.reload();
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBe(true);

  await context.setOffline(true);
  const offlinePage = await context.newPage();
  await offlinePage.goto("/?la=ja");
  await expect(editor(offlinePage)).toBeVisible();
  await button(offlinePage, "新規ノート").click();
  const offlineBody = "オフラインの草稿\n\nオフライン検索語 を残した";
  await editor(offlinePage).fill(offlineBody);
  await expectDraft(offlinePage, offlineBody);
  await offlinePage.reload();
  await expect(editor(offlinePage)).toContainText("オフライン検索語");
  await offlinePage
    .getByRole("searchbox", { name: "ノートを検索" })
    .fill("オフライン検索語");
  await expect(button(offlinePage, "オフラインの草稿")).toBeVisible();
  const downloadPromise = offlinePage.waitForEvent("download");
  await noteAction(offlinePage, "Markdownを書き出す");
  expect(await downloadedText(await downloadPromise)).toBe(offlineBody);
});
