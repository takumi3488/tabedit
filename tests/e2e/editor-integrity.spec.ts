import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { editor, expectDraft, noteAction, writeBody } from "./editor";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test("switching to source from a focused table cell preserves other prose while typing", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await button(page, "新規ノート").click();
  const markdown = editor(page);
  const body = "Unrelated prose.\n\n| H |\n| --- |\n| cell |\n";
  await writeBody(page, body);

  const source = button(page, "ソース表示");
  await source.click();
  await markdown.press("ControlOrMeta+Home");
  for (let index = 0; index < "Unrelated".length; index += 1)
    await markdown.press("Shift+ArrowRight");
  await source.click();

  const cell = page.getByRole("textbox", { name: "本文 1行 1列", exact: true });
  await cell.click();
  await expect(cell).toBeFocused();
  await source.click();
  await page.keyboard.insertText("prefix\n\n");

  await expectDraft(
    page,
    "Unrelated prose.\n\n| H |\n| --- |\nprefix\n\n| cell |\n",
  );
});

test("Mod-I toggles emphasis inside bold syntax without removing bold", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await button(page, "新規ノート").click();
  const markdown = editor(page);
  const source = button(page, "ソース表示");
  await writeBody(page, "**word**");

  await source.click();
  await markdown.press("ControlOrMeta+Home");
  await markdown.press("ArrowRight");
  await markdown.press("ArrowRight");
  for (let index = 0; index < 4; index += 1)
    await markdown.press("Shift+ArrowRight");
  await source.click();

  await markdown.press("ControlOrMeta+i");
  await expectDraft(page, "***word***");
  await markdown.press("ControlOrMeta+i");
  await expectDraft(page, "**word**");

  await source.click();
  await expect(markdown).toContainText("**word**");
});

test("edited imports export their original mixed and CR-only line-ending bytes", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showOpenFilePicker", { value: undefined });
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined });
  });
  await page.goto("/?la=ja");
  const fixtures = [
    {
      name: "mixed.md",
      body: "# Mixed\r\nline\nsecond\r\nthird\n",
      preferred: "\r\n",
    },
    {
      name: "cr-only.md",
      body: "# CR only\rlone\rline\r",
      preferred: "\r",
    },
  ] as const;

  for (const { name, body, preferred } of fixtures) {
    const chooser = page.waitForEvent("filechooser");
    await button(page, "ファイルを開く").click();
    await (
      await chooser
    ).setFiles({
      name,
      mimeType: "text/markdown",
      buffer: Buffer.from(body, "utf8"),
    });

    const markdown = editor(page);
    const source = button(page, "ソース表示");
    if ((await source.getAttribute("aria-pressed")) !== "true")
      await source.click();
    await markdown.press("ControlOrMeta+Home");
    await markdown.press("ArrowRight");
    await page.keyboard.insertText("!\ninserted");
    const edited = body.replace(/^#/u, `#!${preferred}inserted`);
    await expectDraft(page, edited);
    await markdown.press("ControlOrMeta+z");
    await expectDraft(page, body);
    await markdown.press("ControlOrMeta+Shift+z");
    await expectDraft(page, edited);

    const downloadPromise = page.waitForEvent("download");
    await noteAction(page, "Markdownを書き出す");
    const download = await downloadPromise;
    expect(await readFile(await download.path())).toEqual(
      Buffer.from(edited, "utf8"),
    );
  }
});
