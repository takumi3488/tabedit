import { expect, test } from "@playwright/test";
import { writeBody } from "./editor";

const none = [0, 0, 0, 0];
const first = [1, 1, 0, 1];
const middle = [0, 1, 0, 1];
const last = [0, 1, 1, 1];
const single = [1, 1, 1, 1];

const markdownLines = [
  ["前の段落。", none],
  ["", none],
  ["```js", first],
  ["const x = 1;", middle],
  ["", middle],
  ["const y = 2;", middle],
  ["```", last],
  ["", none],
  ["~~~", first],
  ["~~~", last],
  ["", none],
  ["    indented code", single],
  ["", none],
  ["```js", first],
  ["one", middle],
  ["```", last],
  ["```js", first],
  ["two", middle],
  ["```", last],
  ["", none],
  ["`inline` を含む段落。", none],
  ["", none],
  ["後の段落。", none],
] as const;

test("コードブロックを連続した枠で囲み、ソース表示では枠を出さない", async ({
  page,
}) => {
  await page.goto("/?la=ja");
  await page.getByRole("button", { name: "新規ノート", exact: true }).click();
  await writeBody(page, markdownLines.map(([line]) => line).join("\n"));

  const lines = page.locator(".cm-line");
  const frames = () =>
    lines.evaluateAll((elements) =>
      elements.map((element) => {
        const style = getComputedStyle(element);
        return [
          style.borderTopWidth,
          style.borderRightWidth,
          style.borderBottomWidth,
          style.borderLeftWidth,
        ].map((width) => Number.parseFloat(width));
      }),
    );
  const framed = markdownLines.map(([, edges]) => edges);
  await expect.poll(frames).toEqual(framed);

  const inline = page.getByText("inline", { exact: true });
  await expect(inline).toHaveCSS("border-left-width", "0px");
  await expect(inline).toHaveCSS("border-top-width", "0px");

  const source = page.getByRole("button", { name: "ソース表示", exact: true });
  await source.click();
  await expect(source).toHaveAttribute("aria-pressed", "true");
  await expect.poll(frames).toEqual(markdownLines.map(() => none));
  await expect(lines.nth(2)).toContainText("```js");

  await source.click();
  await expect(source).toHaveAttribute("aria-pressed", "false");
  await expect.poll(frames).toEqual(framed);
});
