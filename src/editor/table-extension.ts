import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  StateField,
  type Extension,
  type Range,
} from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import {
  Table as GFMTable,
  type BlockContext,
  type Element,
  type LeafBlock,
  type LeafBlockParser,
  type Line,
  type MarkdownConfig,
} from "@lezer/markdown";
import { inlineCodeSpans, parseTable } from "./table-model";
import { focusFirstTableCell, TableWidget } from "./table-widget";

function hasTablePipe(source: string, start = 0): boolean {
  const spans = inlineCodeSpans(source);
  let spanIndex = 0;
  let escaped = false;
  for (let i = start; i < source.length; i++) {
    while (spanIndex < spans.length && spans[spanIndex].to <= i) spanIndex++;
    const inCode = spanIndex < spans.length && spans[spanIndex].from <= i;
    if (source[i] === "|" && !escaped && (!inCode || source[i - 1] !== "\\"))
      return true;
    escaped = !escaped && source[i] === "\\";
  }
  return false;
}

function tableRowCount(
  cx: BlockContext,
  line: string,
  start = 0,
  elements?: Element[],
  offset = 0,
): number {
  let count = 0;
  let first = true;
  let cellStart = -1;
  let cellEnd = -1;
  let escaped = false;
  const spans = inlineCodeSpans(line);
  let spanIndex = 0;
  const addCell = () => {
    elements!.push(
      cx.elt(
        "TableCell",
        offset + cellStart,
        offset + cellEnd,
        cx.parser.parseInline(
          line.slice(cellStart, cellEnd),
          offset + cellStart,
        ),
      ),
    );
  };

  for (let i = start; i < line.length; i++) {
    while (spanIndex < spans.length && spans[spanIndex].to <= i) spanIndex++;
    const inCode = spanIndex < spans.length && spans[spanIndex].from <= i;
    const next = line.charCodeAt(i);
    if (next === 124 && !escaped && (!inCode || line[i - 1] !== "\\")) {
      if (!first || cellStart > -1) count++;
      first = false;
      if (elements) {
        if (cellStart > -1) addCell();
        elements.push(cx.elt("TableDelimiter", i + offset, i + offset + 1));
      }
      cellStart = cellEnd = -1;
    } else if (escaped || (next !== 32 && next !== 9)) {
      if (cellStart < 0) cellStart = i;
      cellEnd = i + 1;
    }
    escaped = !escaped && next === 92;
  }
  if (cellStart > -1) {
    count++;
    if (elements) addCell();
  }
  return count;
}

const delimiterLine = /^(?:\s*>)*(?:\s*\|)?(\s*:?-+:?\s*\|)+(\s*:?-+:?\s*)?$/;

class TableParser implements LeafBlockParser {
  rows: false | null | Element[] = null;

  nextLine(cx: BlockContext, line: Line, leaf: LeafBlock): boolean {
    if (this.rows == null) {
      this.rows = false;
      let lineText: string;
      if (
        (line.next === 45 || line.next === 58 || line.next === 124) &&
        delimiterLine.test((lineText = line.text.slice(line.pos)))
      ) {
        const firstRow: Element[] = [];
        const firstCount = tableRowCount(
          cx,
          leaf.content,
          0,
          firstRow,
          leaf.start,
        );
        if (firstCount === tableRowCount(cx, lineText))
          this.rows = [
            cx.elt(
              "TableHeader",
              leaf.start,
              leaf.start + leaf.content.length,
              firstRow,
            ),
            cx.elt(
              "TableDelimiter",
              cx.lineStart + line.pos,
              cx.lineStart + line.text.length,
            ),
          ];
      }
    } else if (this.rows) {
      const content: Element[] = [];
      tableRowCount(cx, line.text, line.pos, content, cx.lineStart);
      this.rows.push(
        cx.elt(
          "TableRow",
          cx.lineStart + line.pos,
          cx.lineStart + line.text.length,
          content,
        ),
      );
    }
    return false;
  }

  finish(cx: BlockContext, leaf: LeafBlock): boolean {
    if (!this.rows) return false;
    cx.addLeafElement(
      leaf,
      cx.elt("Table", leaf.start, leaf.start + leaf.content.length, this.rows),
    );
    return true;
  }
}

/** GFM table parsing with code-span-aware pipe scanning. */
export const tableMarkdown: MarkdownConfig = {
  ...GFMTable,
  parseBlock: [
    {
      name: "Table",
      leaf(_cx, leaf) {
        return hasTablePipe(leaf.content) ? new TableParser() : null;
      },
      endLeaf(cx, line, leaf) {
        if (
          leaf.parsers.some((parser) => parser instanceof TableParser) ||
          !hasTablePipe(line.text, line.basePos)
        )
          return false;
        const next = cx.peekLine();
        return (
          delimiterLine.test(next) &&
          tableRowCount(cx, line.text, line.basePos) ===
            tableRowCount(cx, next, line.basePos)
        );
      },
      before: "SetextHeading",
    },
  ],
};

function tableDecorations(state: EditorState) {
  const tree = syntaxTree(state);
  const ranges: Range<Decoration>[] = [];
  tree.iterate({
    enter(ref) {
      if (ref.type.name !== "Table") return;
      // A flat grid cannot own the `>` or indentation on every line of a nested table.
      if (
        ref.node.parent?.name !== "Document" ||
        state.doc.lineAt(ref.from).from !== ref.from ||
        state.doc.lineAt(ref.to).to !== ref.to
      )
        return false;
      const source = state.doc.sliceString(ref.from, ref.to);
      const table = parseTable(source);
      if (table)
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new TableWidget(source, table),
          }).range(ref.from, ref.to),
        );
      return false;
    },
  });

  return { tree, decorations: Decoration.set(ranges) };
}

const tableField = StateField.define({
  create: tableDecorations,
  update(value, transaction) {
    const tree = syntaxTree(transaction.state);
    if (!transaction.docChanged && tree === value.tree) return value;
    return tableDecorations(transaction.state);
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(field).decorations),
  ],
});

export const tableExtension: Extension = tableField;

const defaultTable = ["|  |  |", "| --- | --- |", "|  |  |"].join("\n");

function blockInsertionPosition(
  state: EditorState,
  caret: number,
): number | undefined {
  const tree = syntaxTree(state);
  for (const side of [1, -1] as const) {
    for (
      let node = tree.resolveInner(caret, side);
      node.parent;
      node = node.parent
    ) {
      if (node.name === "Table" || node.name === "CodeBlock") return node.to;
      if (node.name === "FencedCode")
        return node.getChildren("CodeMark").length > 1
          ? node.to
          : state.doc.lineAt(node.from).from;
      if (node.name === "CommentBlock")
        return state.doc.sliceString(node.from, node.to).includes("-->")
          ? node.to
          : state.doc.lineAt(node.from).from;
    }
  }
  return undefined;
}

export function insertTable(view: EditorView): void {
  const { state } = view;
  const focusedTable =
    view.dom.ownerDocument.activeElement?.closest(".md-table");
  const caret =
    focusedTable && view.contentDOM.contains(focusedTable)
      ? view.posAtDOM(focusedTable)
      : state.selection.main.to;
  const insertAt = blockInsertionPosition(state, caret) ?? caret;
  const line = state.doc.lineAt(insertAt);
  const before =
    insertAt === 0
      ? 0
      : insertAt !== line.from
        ? 2
        : state.doc.line(line.number - 1).length === 0
          ? 0
          : 1;
  const after =
    insertAt < line.to || insertAt === state.doc.length
      ? 2
      : Number(state.doc.line(line.number + 1).length > 0);
  const inserted = "\n".repeat(before) + defaultTable + "\n".repeat(after);
  const tableStart = insertAt + before;

  view.dispatch({
    changes: { from: insertAt, to: insertAt, insert: inserted },
    selection: EditorSelection.cursor(insertAt + inserted.length),
    userEvent: "input",
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
  });

  if (
    !view.state.field(tableField, false) ||
    !focusFirstTableCell(view, tableStart)
  )
    view.focus();
}
