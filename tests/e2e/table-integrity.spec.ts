import { expect, test } from "@playwright/test";
import { editor, expectDraft, writeBody } from "./editor";

test("table deletion keeps the longer separator between fenced code and prose", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const markdown = editor(page);
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  const original = [
    "```ts",
    "const answer = 42;",
    "```",
    "| Header |",
    "| --- |",
    "",
    "Prose",
  ].join("\n");
  const expected = ["```ts", "const answer = 42;", "```", "", "Prose"].join(
    "\n",
  );
  await source.click();
  await writeBody(page, original);
  await source.click();

  const table = page.locator(".md-table");
  await table.getByRole("textbox", { name: "見出し 1列" }).click();
  await table.getByRole("button", { name: "表を削除", exact: true }).click();
  await expect(table).toHaveCount(0);
  await expect(markdown).toBeFocused();
  await source.click();
  await expectDraft(page, expected);
});

test("undo isolates the first cell write from insertion and restores editor focus", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const markdown = editor(page);
  await page
    .getByRole("toolbar", { name: "編集ツール" })
    .getByRole("button", { name: "表を挿入", exact: true })
    .click();

  const table = page.locator(".md-table");
  const header = table.getByRole("textbox", { name: "見出し 1列" });
  await header.pressSequentially("new");
  await header.press("ControlOrMeta+z");
  await expect(header).toHaveValue("");
  await expect(table).toHaveCount(1);
  await header.press("ControlOrMeta+z");
  await expect(table).toHaveCount(0);
  await expect(markdown).toBeFocused();
});

test("rapid undo keeps typing in different cells in separate history groups", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  await source.click();
  await writeBody(page, "|  |  |\n| --- | --- |\n| A |  |");
  await source.click();

  const table = page.locator(".md-table");
  const first = table.getByRole("textbox", { name: "見出し 1列" });
  const second = table.getByRole("textbox", { name: "本文 1行 2列" });
  await first.pressSequentially("alpha");
  await second.pressSequentially("beta");
  await second.press("ControlOrMeta+z");
  await expect(second).toHaveValue("");
  await expect(first).toHaveValue("alpha");
  await second.press("ControlOrMeta+z");
  await expect(first).toHaveValue("");
});

test("redoing table deletion from a cell restores editor focus after widget removal", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const markdown = editor(page);
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  await source.click();
  await writeBody(page, "| Head |\n| --- |\n| value |");
  await source.click();

  const table = page.locator(".md-table");
  await table.getByRole("textbox", { name: "見出し 1列" }).click();
  await table.getByRole("button", { name: "表を削除", exact: true }).click();
  await markdown.press("ControlOrMeta+z");
  await expect(table).toHaveCount(1);
  const cell = table.getByRole("textbox", { name: "本文 1行 1列" });
  await cell.click();
  await cell.press("ControlOrMeta+Shift+z");
  await expect(table).toHaveCount(0);
  await expect(markdown).toBeFocused();
});

test("Escape returns to the editable end of a table with zero or one trailing breaks", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const markdown = editor(page);
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  for (const trailingBreak of ["", "\n"]) {
    const body = `| Head |\n| --- |${trailingBreak}`;
    await source.click();
    await writeBody(page, body);
    await source.click();
    await page
      .locator(".md-table")
      .getByRole("textbox", { name: "見出し 1列" })
      .press("Escape");
    await expect(markdown).toBeFocused();
    await markdown.pressSequentially("!");
    await source.click();
    await expectDraft(page, "| Head |\n| --- |\n\n!");
    await source.click();
  }
});

test("table insertion leaves unfinished raw blocks intact and follows closed blocks", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  const cases = [
    { body: "```ts\nconst value = 1;", before: true },
    { body: "<!-- unfinished comment", before: true },
    { body: "```ts\nconst value = 1;\n```", before: false },
    { body: "<!-- closed comment -->", before: false },
  ];

  for (const { body, before } of cases) {
    await page.getByRole("button", { name: "新規ノート", exact: true }).click();
    const source = page.getByRole("button", {
      name: "ソース表示",
      exact: true,
    });
    await source.click();
    await writeBody(page, body);
    await source.click();
    await page
      .getByRole("toolbar", { name: "編集ツール" })
      .getByRole("button", { name: "表を挿入", exact: true })
      .click();
    await expect(page.locator(".md-table")).toHaveCount(1);
    await source.click();

    const table = "|  |  |\n| --- | --- |\n|  |  |";
    await expectDraft(
      page,
      before ? `${table}\n\n${body}` : `${body}\n\n${table}\n\n`,
    );
  }
});

test("inline-code pipes serialize as GFM Markdown and remain one rich table", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  await source.click();
  await writeBody(page, "| Head | Other |\n| --- | --- |\n| value | stable |");
  await source.click();

  const table = page.locator(".md-table");
  await table.getByRole("textbox", { name: "見出し 1列" }).fill("`a\\|b`");
  await source.click();
  const expected = [
    "| `a\\\\|b` | Other |",
    "| --- | --- |",
    "| value | stable |",
  ].join("\n");
  await expectDraft(page, expected);
  await source.click();
  await expect(table).toHaveCount(1);
  await expect(table.getByRole("textbox", { name: "見出し 1列" })).toHaveValue(
    "`a\\|b`",
  );
});
