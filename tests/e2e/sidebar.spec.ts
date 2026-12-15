import { expect, test } from "@playwright/test";
import { editor } from "./editor";

test("デスクトップで一覧を折りたたむとエディターが広がり、開き直しても原稿と検索を保つ", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?la=ja");

  const notes = page.getByRole("complementary", { name: "ノートライブラリ" });
  const noteToggle = notes.getByRole("button", {
    name: "ノート一覧を開閉",
    exact: true,
  });
  const notesContent = notes.locator("#notes-sidebar-content");
  const writing = page.locator(".writing-area");
  const markdown = editor(page);
  const searchbox = page.getByRole("searchbox", {
    name: "ノートを検索",
  });
  const toggleShortcut = "ControlOrMeta+Shift+Digit1";

  await expect(markdown).toBeVisible();
  await expect(notes).toBeVisible();
  await expect(noteToggle).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();

  await searchbox.fill("編集");
  const before = await writing.boundingBox();
  const openToggle = await noteToggle.boundingBox();
  expect(openToggle).not.toBeNull();
  expect(before).not.toBeNull();

  await markdown.press(toggleShortcut);
  await expect(notesContent).toBeHidden();
  await expect(notes).toBeVisible();
  await expect(noteToggle).toHaveAttribute("aria-expanded", "false");
  await expect(markdown).toBeFocused();
  expect(await noteToggle.boundingBox()).toEqual(openToggle);
  const after = await writing.boundingBox();
  expect(after).not.toBeNull();
  expect(after!.width).toBeGreaterThan(before!.width);
  await markdown.fill("折りたたみ中の編集原稿");

  await noteToggle.click();
  await expect(notesContent).toBeVisible();
  await expect(noteToggle).toHaveAttribute("aria-expanded", "true");
  await expect(searchbox).toHaveValue("編集");
  await expect(markdown).toContainText("折りたたみ中の編集原稿");
  await markdown.press("ControlOrMeta+z");
  await expect(markdown).toHaveText("");

  await noteToggle.click();
  await expect(notesContent).toBeHidden();
  await markdown.press("ControlOrMeta+k");
  await expect(notesContent).toBeVisible();
  await expect(searchbox).toBeFocused();
  await expect(noteToggle).toHaveAttribute("aria-expanded", "true");
  await expect(searchbox).toHaveValue("編集");

  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  for (const [control, shortcut] of [
    [noteToggle, "Ctrl+Shift+1 / ⌘+Shift+1"],
    [searchbox, "Ctrl+K / ⌘K"],
    [source, "Ctrl+Shift+Enter / ⌘+Shift+Enter"],
  ] as const) {
    await control.hover();
    await expect(control).toHaveAccessibleDescription(shortcut);
  }

  const modifier = process.platform === "darwin" ? "Meta" : "Control";
  await page.keyboard.down(modifier);
  await page.keyboard.down("Shift");
  await page.keyboard.down("Digit1");
  await page.keyboard.down("Digit1");
  await page.keyboard.up("Digit1");
  await page.keyboard.up("Shift");
  await page.keyboard.up(modifier);
  await expect(notesContent).toBeHidden();
  await expect(noteToggle).toBeFocused();

  await noteToggle.press(toggleShortcut);
  await expect(notesContent).toBeVisible();
  await expect(searchbox).toHaveValue("編集");
});

test("320pxでも折りたたみでエディターが縦に広がり、開き直しても原稿と検索を保つ", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/?la=ja");

  const notes = page.getByRole("complementary", { name: "ノートライブラリ" });
  const noteToggle = notes.getByRole("button", {
    name: "ノート一覧を開閉",
    exact: true,
  });
  const notesContent = notes.locator("#notes-sidebar-content");
  const writing = page.locator(".writing-area");
  const markdown = editor(page);
  const searchbox = page.getByRole("searchbox", {
    name: "ノートを検索",
  });
  await expect(notes).toBeVisible();
  await expect(noteToggle).toBeVisible();
  await markdown.fill("狭い画面の検索原稿");
  await searchbox.fill("検索");
  const before = await writing.boundingBox();
  const openToggle = await noteToggle.boundingBox();
  expect(openToggle).not.toBeNull();
  expect(before).not.toBeNull();

  await noteToggle.click();
  await expect(notesContent).toBeHidden();
  await expect(notes).toBeVisible();
  expect(await noteToggle.boundingBox()).toEqual(openToggle);
  const after = await writing.boundingBox();
  expect(after).not.toBeNull();
  expect(after!.height).toBeGreaterThan(before!.height);
  await expect(page.locator(".cm-editor")).toBeInViewport({ ratio: 1 });

  await noteToggle.click();
  await expect(notesContent).toBeVisible();
  await expect(markdown).toContainText("狭い画面の検索原稿");
  await expect(searchbox).toHaveValue("検索");
});
