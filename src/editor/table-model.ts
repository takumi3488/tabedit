export type TableAlignment = "left" | "center" | "right" | null;

export type TableData = {
  rows: string[][];
  align: TableAlignment[];
};

// Padding around a cell isn't content. An escaped trailing space is.
function cellValue(source: string): string {
  let end = source.length;
  while (end && (source[end - 1] === " " || source[end - 1] === "\t")) {
    let i = end - 1;
    while (i && source[i - 1] === "\\") i--;
    if ((end - 1 - i) % 2) break;
    end--;
  }
  return decodeCell(source.slice(0, end).replace(/^[ \t]+/, ""));
}

type CodeSpan = { from: number; to: number };

export function inlineCodeSpans(source: string): CodeSpan[] {
  const spans: CodeSpan[] = [];
  for (let i = 0; i < source.length;) {
    if (source[i] !== "`") {
      i++;
      continue;
    }
    let runEnd = i + 1;
    while (source[runEnd] === "`") runEnd++;
    let backslashes = 0;
    for (let before = i - 1; before >= 0 && source[before] === "\\"; before--)
      backslashes++;
    if (backslashes % 2) {
      i = runEnd;
      continue;
    }

    const runLength = runEnd - i;
    let close = runEnd;
    let spanEnd = -1;
    while (close < source.length) {
      if (source[close] !== "`") {
        close++;
        continue;
      }
      let closeEnd = close + 1;
      while (source[closeEnd] === "`") closeEnd++;
      if (closeEnd - close === runLength) {
        spanEnd = closeEnd;
        break;
      }
      close = closeEnd;
    }
    if (spanEnd < 0) i = runEnd;
    else {
      spans.push({ from: i, to: spanEnd });
      i = spanEnd;
    }
  }
  return spans;
}

function decodeCell(source: string): string {
  const spans = inlineCodeSpans(source);
  let spanIndex = 0;
  let result = "";
  let copiedTo = 0;

  for (let i = 0; i < source.length;) {
    while (spanIndex < spans.length && spans[spanIndex].to <= i) spanIndex++;
    const inCode = spanIndex < spans.length && spans[spanIndex].from <= i;
    if (source[i] !== "\\") {
      i++;
      continue;
    }

    let runEnd = i + 1;
    while (source[runEnd] === "\\") runEnd++;
    const count = runEnd - i;
    if (source[runEnd] === "|") {
      result += source.slice(copiedTo, i);
      result += "\\".repeat(inCode ? count - 1 : (count - 1) / 2);
      result += "|";
      i = runEnd + 1;
      copiedTo = i;
    } else if (runEnd === source.length) {
      result += source.slice(copiedTo, i);
      result += "\\".repeat(inCode ? count : Math.ceil(count / 2));
      i = runEnd;
      copiedTo = i;
    } else {
      i = runEnd;
    }
  }
  return result + source.slice(copiedTo);
}

function parseRow(source: string, requirePipe = false): string[] {
  const cells: string[] = [];
  const codeSpans = inlineCodeSpans(source);
  let spanIndex = 0;
  let start = 0;
  let first = true;
  let escaped = false;

  for (let i = 0; i < source.length; i++) {
    while (spanIndex < codeSpans.length && codeSpans[spanIndex].to <= i)
      spanIndex++;
    const inCode =
      spanIndex < codeSpans.length && codeSpans[spanIndex].from <= i;
    const char = source[i];
    if (char === "|" && !escaped && (!inCode || source[i - 1] !== "\\")) {
      const value = cellValue(source.slice(start, i));
      if (!first || value) cells.push(value);
      start = i + 1;
      first = false;
    }
    escaped = !escaped && char === "\\";
  }

  if (first && requirePipe) return [];
  const last = cellValue(source.slice(start));
  if (last) cells.push(last);
  return cells;
}

function alignmentFor(cell: string): TableAlignment | undefined {
  const delimiter = /^(:)?-+(:)?$/.exec(cell);
  if (!delimiter) return undefined;
  if (delimiter[1] && delimiter[2]) return "center";
  if (delimiter[1]) return "left";
  if (delimiter[2]) return "right";
  return null;
}

/** Parse the LF-normalized source of a Lezer GFM Table node. */
export function parseTable(source: string): TableData | null {
  const lines = source.split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length < 2) return null;

  const header = parseRow(lines[0], true);
  const delimiterCells = parseRow(lines[1], true);
  if (header.length === 0 || header.length !== delimiterCells.length)
    return null;

  const align: TableAlignment[] = [];
  for (const cell of delimiterCells) {
    const alignment = alignmentFor(cell);
    if (alignment === undefined) return null;
    align.push(alignment);
  }

  const rows = [header];
  for (let i = 2; i < lines.length; i++) rows.push(parseRow(lines[i]));
  for (const row of rows) {
    while (row.length < header.length) row.push("");
  }

  return { rows, align };
}

function escapeOutsideCode(source: string, atCellEnd = true): string {
  return source.replace(
    atCellEnd ? /(\\*)\||\\+$/g : /(\\*)\|/g,
    (match, slashes: string | undefined) =>
      slashes === undefined ? match + match : slashes + slashes + "\\|",
  );
}

function escapeCell(source: string): string {
  const spans = inlineCodeSpans(source);
  let result = "";
  let copiedTo = 0;
  for (const span of spans) {
    result += escapeOutsideCode(source.slice(copiedTo, span.from), false);
    result += source.slice(span.from, span.to).replace(/\|/g, "\\|");
    copiedTo = span.to;
  }
  return result + escapeOutsideCode(source.slice(copiedTo));
}

function formatRow(cells: string[]): string {
  return `| ${cells.join(" | ")} |`;
}

/** Serialize a table as canonical GFM pipe-table source. */
export function printTable(table: TableData): string {
  const { rows, align } = table;
  const delimiter = align.map(
    (side) =>
      `${side === "left" || side === "center" ? ":" : ""}---${side === "right" || side === "center" ? ":" : ""}`,
  );
  const lines = [formatRow(rows[0].map(escapeCell)), formatRow(delimiter)];
  for (let i = 1; i < rows.length; i++)
    lines.push(formatRow(rows[i].map(escapeCell)));
  return lines.join("\n");
}
