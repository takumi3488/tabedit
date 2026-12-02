import { deepStrictEqual, strictEqual } from "node:assert";
import { test } from "node:test";
import { parseTable, printTable, type TableData } from "./table-model";

test("parses escaped pipes, backslash runs, empty cells, and ragged rows", () => {
  const table = parseTable(String.raw`| left\|right | paired\\slash | tail\\\\ |
| --- | --- | --- |
|  | extra | overflow |
| missing |`);

  deepStrictEqual(table, {
    rows: [
      ["left|right", "paired\\\\slash", "tail\\\\"],
      ["", "extra", "overflow"],
      ["missing", "", ""],
    ],
    align: [null, null, null],
  });
});

test("parses optional outer pipes, padding, and GFM alignment markers", () => {
  deepStrictEqual(
    parseTable("name | value\n:--- | ---:\n padded | body | extra\n"),
    {
      rows: [
        ["name", "value"],
        ["padded", "body", "extra"],
      ],
      align: ["left", "right"],
    },
  );
});

test("preserves an empty header and supports a one-column header-only table", () => {
  deepStrictEqual(parseTable("||\n| :---: |"), {
    rows: [[""]],
    align: ["center"],
  });
});

test("keeps inline markup and raw HTML literally", () => {
  deepStrictEqual(
    parseTable(
      "| `code\\|pipe` | <b>raw</b> | \\*literal\\* |\n| --- | --- | --- |",
    ),
    {
      rows: [["`code|pipe`", "<b>raw</b>", "\\*literal\\*"]],
      align: [null, null, null],
    },
  );
});

test("round-trips literal pipes, adjacent backslashes, and trailing slashes", () => {
  const tables = [
    { rows: [["bare|pipe"]], align: [null] },
    { rows: [["backslash\\|pipe"]], align: [null] },
    { rows: [["one\\"]], align: [null] },
    { rows: [["two\\\\"]], align: [null] },
    { rows: [["", ""]], align: [null, null] },
  ];

  for (const table of tables) {
    deepStrictEqual(parseTable(printTable(table)), table);
  }

  const aligned: TableData = {
    rows: [["header|pipe", "slashes\\|pipe", "trailing\\"]],
    align: ["left", "center", "right"],
  };
  strictEqual(
    printTable(aligned),
    String.raw`| header\|pipe | slashes\\\|pipe | trailing\\ |
| :--- | :---: | ---: |`,
  );
});

test("does not interpret invalid table-like source as a table", () => {
  strictEqual(parseTable("header | value\nnot a delimiter"), null);
  strictEqual(parseTable("header | value\n| --- |"), null);
  strictEqual(parseTable("single column\n| --- |"), null);
});

test("keeps body overflow outside the declared table width", () => {
  const table = parseTable(
    "| A | B |\n| --- | --- |\n| first | second | hidden |",
  );
  deepStrictEqual(table, {
    rows: [
      ["A", "B"],
      ["first", "second", "hidden"],
    ],
    align: [null, null],
  });
  table!.rows[0][0] = "Changed";
  strictEqual(
    printTable(table!),
    "| Changed | B |\n| --- | --- |\n| first | second | hidden |",
  );
});

test("adds only the table escape to a literal pipe in inline code", () => {
  const table: TableData = { rows: [["`a\\|b`"]], align: [null] };
  const markdown = "| `a\\\\|b` |\n| --- |";
  strictEqual(printTable(table), markdown);
  deepStrictEqual(parseTable(markdown), table);

  deepStrictEqual(parseTable("| `a\\\\|b` | other |\n| --- | --- |"), {
    rows: [["`a\\|b`", "other"]],
    align: [null, null],
  });
});
