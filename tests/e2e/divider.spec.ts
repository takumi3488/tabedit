import { expect, test } from "@playwright/test";
import { editor, expectDraft, writeBody } from "./editor";

test.beforeEach(async ({ page }) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
});

test("水平線だけを組版し、ソース表示で元の記号と空白を保つ", async ({
  page,
}) => {
  const body = [
    "見出し",
    "---",
    "",
    "---",
    "***",
    "___",
    "  * * *",
    "",
    "```",
    "---",
    "```",
    "",
    "    ***",
    "",
    "| 項目 | 値 |",
    "| --- | --- |",
    "| A | B |",
    "",
    "本文中の --- はそのまま",
  ];
  await writeBody(page, body.join("\n"));
  const rules = editor(page).getByRole("separator");
  await expect(rules).toHaveCount(4);
  await expect(rules.first()).toHaveCSS("background-size", "100% 1px");
  await expect(rules.first()).toHaveText("");
  await expect(page.locator(".cm-md-heading-2")).toContainText("見出し");
  await expect(page.locator(".cm-md-code-block")).toHaveText([
    "",
    "---",
    "",
    "    ***",
  ]);
  await expect(page.getByRole("table")).toHaveCount(1);
  const source = page.getByRole("button", { name: "ソース表示" });
  await source.click();
  await expect(rules).toHaveCount(0);
  expect(await editor(page).locator(".cm-line").allTextContents()).toEqual(
    body,
  );
  await source.click();
  await expect(rules).toHaveCount(4);
});

test("水平線をクリックして編集し、カーソルを離すと再表示する", async ({
  page,
}) => {
  await writeBody(page, "前の段落\n\n---\n\n次の段落");
  const rule = editor(page).getByRole("separator");
  await rule.click();
  await expect(rule).toHaveCount(0);
  const line = editor(page).locator(".cm-line").nth(2);
  await expect(line).toHaveText("---");
  await page.keyboard.press("End");
  await page.keyboard.type("-");
  await page.keyboard.press("ArrowDown");
  await expect(rule).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await expect(line).toHaveText("----");
  await expectDraft(page, "前の段落\n\n----\n\n次の段落");
  await page.reload();
  await expect(rule).toBeVisible();
});
