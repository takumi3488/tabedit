import { devices, expect, test } from "@playwright/test";
import { editor, expectDraft, writeBody } from "./editor";

test("表のセルと本文からソース表示を切り替えても原稿とカーソル位置を保つ", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  const markdown = editor(page);
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  const original = "| Header |\n| --- |\n| cell |\n";

  await source.click();
  await writeBody(page, original);
  await source.click();

  const cell = page.getByRole("textbox", { name: "本文 1行 1列", exact: true });
  await cell.fill("edited");
  await expect(cell).toBeFocused();
  await cell.press("ControlOrMeta+Shift+Enter");
  await expect(source).toHaveAttribute("aria-pressed", "true");
  await expectDraft(page, "| Header |\n| --- |\n| edited |\n");

  // The table-cell shortcut places the raw cursor at the selected row's start.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.insertText("new-");
  await page.keyboard.press("ControlOrMeta+Shift+Enter");
  await expect(source).toHaveAttribute("aria-pressed", "false");
  await expect(cell).toHaveValue("new-edited");

  // Switching modes without moving the cursor keeps its raw position.
  await page.keyboard.press("ControlOrMeta+Shift+Enter");
  await page.keyboard.insertText("more-");
  await expectDraft(page, "| Header |\n| --- |\n| new-more-edited |\n");
  await page.keyboard.press("ControlOrMeta+Shift+Enter");
  await expect(cell).toHaveValue("new-more-edited");

  await page.keyboard.press("ControlOrMeta+Shift+Enter");
  await markdown.press("ControlOrMeta+End");
  await markdown.press("Enter");
  await expect(source).toHaveAttribute("aria-pressed", "true");
  await expectDraft(page, "| Header |\n| --- |\n| new-more-edited |\n\n");

  // Repeated keydown is still canceled, but must not toggle back a second time.
  await source.focus();
  await expect(source).toBeFocused();
  const modifier = process.platform === "darwin" ? "Meta" : "Control";
  await page.keyboard.down(modifier);
  await page.keyboard.down("Shift");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.keyboard.up("Shift");
  await page.keyboard.up(modifier);
  await expect(source).toHaveAttribute("aria-pressed", "false");
});

test("IMEの変換確定キーではソース表示を切り替えない", async ({ page }) => {
  await page.goto("/?la=ja");
  const markdown = editor(page);
  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  await markdown.focus();
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    await markdown.dispatchEvent("keydown", {
      key: "Enter",
      ctrlKey: true,
      shiftKey: true,
      ...composition,
    });
    await expect(source).toHaveAttribute("aria-pressed", "false");
  }
});

test.describe("AndroidのChrome", () => {
  test.use({ userAgent: devices["Pixel 7"].userAgent });

  test("ショートカットが改行として再実行されない", async ({ page }) => {
    await page.clock.install();
    await page.goto("/?la=ja");
    await page.getByRole("button", { name: "新規ノート", exact: true }).click();
    const markdown = editor(page);
    await writeBody(page, "本文");
    await expectDraft(page, "本文");
    await page.clock.runFor(100);

    await markdown.press("Control+Shift+Enter");
    await page.clock.runFor(32);
    await expect(
      page.getByRole("button", { name: "ソース表示", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(markdown.locator(".cm-line")).toHaveCount(1);
    await expectDraft(page, "本文");
  });
});
