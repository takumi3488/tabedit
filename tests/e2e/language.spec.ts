import { expect, test } from "@playwright/test";
import { expectDraft, editor } from "./editor";

test.use({ locale: "ja-JP" });

test("English is the default even in a Japanese browser", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const body = page.getByRole("textbox", { name: "Markdown body" });
  await expect(body).toContainText("Welcome to Tabedit");
  await expect(
    page.getByRole("searchbox", { name: "Search notes" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Source view" }),
  ).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "New note" }).click();
  await page.getByRole("button", { name: "Insert table" }).click();
  await expect(
    page.getByRole("textbox", { name: "Header, column 1" }),
  ).toBeFocused();
  await expect(page.getByRole("button", { name: "Add row" })).toBeVisible();
  await page.getByRole("button", { name: "Note actions" }).click();
  const dialog = page.waitForEvent("dialog");
  const remove = page.getByRole("button", { name: "Delete note" }).click();
  const confirmation = await dialog;
  await confirmation.dismiss();
  await remove;
  expect(confirmation.message()).toContain(
    "Only the local note will be deleted.",
  );
});

test("Japanese survives home navigation and offline redirects; switching languages preserves notes", async ({
  page,
  context,
}) => {
  await page.goto("/?la=ja");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(editor(page)).toContainText("Tabedit へようこそ");
  await page.getByRole("button", { name: "新規ノート" }).click();
  const note = "# 春の旅\n\nDay 1";
  await editor(page).fill(note);
  await expectDraft(page, note);
  await page.getByRole("link", { name: "Tabedit ホーム" }).click();
  await expect(page).toHaveURL("/?la=ja");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(editor(page)).toContainText("Day 1");
  await context.setOffline(true);
  await page.goto("/index.html?la=ja");
  await expect(page).toHaveURL("/?la=ja");
  await expect(editor(page)).toContainText("Day 1");
  await page.goto("/?la=unknown");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("textbox", { name: "Markdown body" }),
  ).toContainText("Day 1");
  await expect(page.getByRole("button", { name: "春の旅" })).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Tabedit へようこそ" }),
  ).toHaveCount(1);
  await expectDraft(page, note);
});

test("file errors use the interface language", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showOpenFilePicker", {
      value: async () => {
        throw new DOMException("Picker failed", "NotReadableError");
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Open file" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Could not open the file.",
  );
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "ファイルを開く" }).click();
  await expect(page.getByRole("alert")).toContainText("ファイルを開けません。");
});
