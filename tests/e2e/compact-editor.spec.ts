import { expect, test } from "@playwright/test";
import { editor, expectDraft, writeBody } from "./editor";

test.use({ viewport: { width: 320, height: 640 } });

test("狭い画面で表だけをGUI編集し、Markdown原稿へ反映する", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const markdown = editor(page);
  const insertTable = page.getByRole("button", {
    name: "表を挿入",
    exact: true,
  });
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  await expect(insertTable).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole("toolbar", { name: "編集ツール" }).getByRole("button"),
  ).toHaveText(["表を挿入", "ソース表示"]);
  await insertTable.click();
  const grid = page.getByRole("table").first();
  const header = (col: number) =>
    grid.getByRole("textbox", { name: `見出し ${col}列`, exact: true });
  const cell = (row: number, col: number) =>
    grid.getByRole("textbox", { name: `本文 ${row}行 ${col}列`, exact: true });
  const action = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await expect(header(1)).toBeFocused();
  await header(1).fill("項目");
  await header(2).fill("値");
  await cell(1, 1).pressSequentially("north|south");
  await expect(cell(1, 1)).toHaveValue("north|south");
  await expect(cell(1, 1)).toBeFocused();
  await cell(1, 2).fill("右");

  await action("行を追加").click();
  await cell(2, 1).fill("下");
  await cell(1, 1).click();
  await action("行を追加").click();
  await expect(cell(3, 1)).toHaveValue("下");
  await cell(2, 1).click();
  await action("行を削除").click();
  await expect(cell(2, 1)).toHaveValue("下");

  await cell(1, 1).click();
  await action("列を追加").click();
  await expect(cell(1, 3)).toHaveValue("右");
  await cell(1, 2).press("ControlOrMeta+z");
  await expect(cell(1, 2)).toHaveValue("右");
  await expect(cell(1, 3)).toHaveCount(0);
  await header(1).click();
  await expect(action("行を削除")).toBeDisabled();
  await cell(1, 2).click();
  await action("列を削除").click();
  await cell(1, 1).click();
  await expect(action("列を削除")).toBeDisabled();
  await expect(cell(1, 1)).toHaveValue("north|south");
  await source.click();
  await expect(markdown).toContainText("north\\|south");
  await expect(grid).toHaveCount(0);
  await source.click();
  await expect(cell(2, 1)).toHaveValue("下");
});

test("ソースから開いた表の編集は対象の表にだけ反映される", async ({ page }) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const markdown = editor(page);
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  const writtenTables = [
    "前の段落。",
    "",
    "| 主題 | 内容 |",
    "| --- | --- |",
    "| first | keep |",
    "",
    "表の後の段落。",
    "",
    "| Other | Value |",
    "| --- | --- |",
    "| Stable | 42 |",
    "",
    "最後の段落。",
    "",
    "```text",
    "| code | pipe |",
    "| --- | --- |",
    "```",
  ].join("\n");
  const tables = page.getByRole("table");
  await source.click();
  await expect(source).toHaveAttribute("aria-pressed", "true");
  await writeBody(page, writtenTables);
  await expectDraft(page, writtenTables);
  await source.click();
  await expect(source).toHaveAttribute("aria-pressed", "false");
  await expect(tables).toHaveCount(2);
  const firstTable = tables.nth(0);
  const secondTable = tables.nth(1);
  await expect(
    firstTable.getByRole("textbox", { name: "見出し 1列" }),
  ).toHaveValue("主題");
  await expect(markdown).toContainText("前の段落。");
  await expect(markdown).toContainText("表の後の段落。");
  await expect(markdown).toContainText("最後の段落。");
  await expect(markdown).toContainText("| code | pipe |");
  await expect(markdown.getByRole("table")).toHaveCount(2);

  await firstTable
    .getByRole("textbox", { name: "本文 1行 1列" })
    .fill("Changed");
  await expect(
    firstTable.getByRole("textbox", { name: "本文 1行 1列" }),
  ).toHaveValue("Changed");
  await expect(
    secondTable.getByRole("textbox", { name: "本文 1行 1列" }),
  ).toHaveValue("Stable");
  const revised = writtenTables.replace(
    "| first | keep |",
    "| Changed | keep |",
  );
  await expectDraft(page, revised);
  await source.click();
  await expect(markdown).toContainText("| Changed | keep |");

  await page.reload();
  await expect(editor(page)).toBeVisible();
  await expect(page.locator(".md-table")).toHaveCount(2);
  const reloadedTables = page.locator(".md-table");
  await expect(
    reloadedTables.nth(0).getByRole("textbox", { name: "本文 1行 1列" }),
  ).toHaveValue("Changed");
  await expect(
    reloadedTables.nth(1).getByRole("textbox", { name: "本文 1行 1列" }),
  ).toHaveValue("Stable");
  await expect(editor(page)).toContainText("| code | pipe |");
  await expect(editor(page).getByRole("table")).toHaveCount(2);
});

test("表を削除すると対象だけを一度で取り消せ、やり直し後も保存される", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const markdown = editor(page);
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  const original = [
    "前の段落。",
    "",
    "| Name | Value |",
    "| --- | --- |",
    "| Keep | 1 |",
    "",
    "中間段落。",
    "",
    "| Label | Note |",
    "|:------|:----:|",
    "| north\\|south | keep \\*raw\\* |",
    "",
    "最後の段落。",
  ].join("\n");
  const afterDeletion = [
    "前の段落。",
    "",
    "| Name | Value |",
    "| --- | --- |",
    "| Keep | 1 |",
    "",
    "中間段落。",
    "",
    "最後の段落。",
  ].join("\n");
  await source.click();
  await writeBody(page, original);
  await expectDraft(page, original);
  await source.click();

  const tables = page.locator(".md-table");
  await expect(tables).toHaveCount(2);
  const target = tables.nth(1);
  await target
    .getByRole("textbox", { name: "本文 1行 1列", exact: true })
    .click();
  const actions = target.getByRole("group", {
    name: "表の編集",
    exact: true,
  });
  const deleteTable = actions.getByRole("button", {
    name: "表を削除",
    exact: true,
  });
  await expect(deleteTable).toBeEnabled();
  await deleteTable.click();
  await expect(tables).toHaveCount(1);
  await expect(markdown).toBeFocused();
  await expectDraft(page, afterDeletion);

  await markdown.press("ControlOrMeta+z");
  await expect(tables).toHaveCount(2);
  await expectDraft(page, original);
  await markdown.press("ControlOrMeta+Shift+z");
  await expect(tables).toHaveCount(1);
  await expectDraft(page, afterDeletion);

  await page.reload();
  await expect(editor(page)).toBeVisible();
  await expectDraft(page, afterDeletion);
  await expect(page.locator(".md-table")).toHaveCount(1);
  await expect(
    page.locator(".md-table").getByRole("textbox", {
      name: "本文 1行 1列",
      exact: true,
    }),
  ).toHaveValue("Keep");
});

test("一列だけの見出し表もキーボードで削除できる", async ({ page }) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const markdown = editor(page);
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  const original = ["上の段落", "", "| Only |", "| --- |", "", "下の段落"].join(
    "\n",
  );
  await source.click();
  await writeBody(page, original);
  await expectDraft(page, original);
  await source.click();

  const table = page.getByRole("table").first();
  const header = table.getByRole("textbox", {
    name: "見出し 1列",
    exact: true,
  });
  await expect(header).toHaveValue("Only");
  await header.focus();
  const deleteTable = page
    .locator(".md-table")
    .getByRole("group", { name: "表の編集", exact: true })
    .getByRole("button", { name: "表を削除", exact: true });
  await expect(deleteTable).toBeEnabled();
  await deleteTable.press("Enter");

  await expect(markdown).toBeFocused();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expectDraft(page, ["上の段落", "", "下の段落"].join("\n"));
});

test("空のノートに挿入した表を消すと空の原稿に戻る", async ({ page }) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const markdown = editor(page);
  await page
    .getByRole("toolbar", { name: "編集ツール" })
    .getByRole("button", { name: "表を挿入", exact: true })
    .click();

  const table = page.locator(".md-table");
  await expect(table).toHaveCount(1);
  const deleteTable = table
    .getByRole("group", { name: "表の編集", exact: true })
    .getByRole("button", { name: "表を削除", exact: true });
  await expect(deleteTable).toBeEnabled();
  await deleteTable.click();

  await expect(markdown).toBeFocused();
  await expect(markdown).toBeEditable();
  await expect(markdown).toHaveText("");
  await expectDraft(page, "");
});

test("通常の執筆は表示もダイアログも挟まず、原稿だけが残る", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      value: () => {
        sessionStorage.setItem("unexpected-file-picker", "yes");
        return Promise.reject(new DOMException("Cancelled", "AbortError"));
      },
    });
  });
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.goto("/?la=ja");
  await expect(editor(page)).toBeVisible();
  const saveLabel = /保存|\b(save|saved|saving|autosave)\b/i;
  await expect(page.getByRole("main")).not.toContainText(saveLabel);
  await page.getByRole("button", { name: "ノート操作", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Markdownを書き出す", exact: true }),
  ).toBeInViewport();
  await expect(page.getByRole("button", { name: saveLabel })).toHaveCount(0);
  await expect(
    page.locator('[title*="保存"], [aria-label*="保存"]'),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const text = "# 原稿\n\n「保存」という言葉も、そのまま書ける。";
  await writeBody(page, text);
  await editor(page).press("Control+s");
  await editor(page).press("Meta+s");
  await expectDraft(page, text);
  await page.reload();
  await expect(editor(page)).toContainText(
    "「保存」という言葉も、そのまま書ける。",
  );
  expect(
    await page.evaluate(() => sessionStorage.getItem("unexpected-file-picker")),
  ).toBeNull();
  expect(downloads).toBe(0);
});
