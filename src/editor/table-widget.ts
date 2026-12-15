import { ui } from "../ui";
import { isolateHistory, redo, undo } from "@codemirror/commands";
import { WidgetType, type EditorView } from "@codemirror/view";
import { printTable, type TableData } from "./table-model";

type CellPosition = { row: number; column: number };
type WidgetState = {
  source: string;
  table: TableData;
  head: HTMLTableSectionElement;
  body: HTMLTableSectionElement;
  buttons: Map<string, HTMLButtonElement>;
  composing: Set<HTMLInputElement>;
  active: CellPosition;
  pendingInput?: HTMLInputElement;
};

const widgetStates = new WeakMap<HTMLElement, WidgetState>();
type CellHistory = { position: number; row: number; column: number };
const cellHistory = new WeakMap<EditorView, CellHistory>();
const actionsMap = {
  "add-row": ui.addRow,
  "add-column": ui.addColumn,
  "delete-row": ui.deleteRow,
  "delete-column": ui.deleteColumn,
  "delete-table": ui.deleteTable,
} as const;
type TableAction = keyof typeof actionsMap;

function cellInput(
  view: EditorView,
  root: HTMLElement,
  state: WidgetState,
  row: number,
  column: number,
): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "text";
  input.autocomplete = "off";
  input.dataset.tableRow = String(row);
  input.dataset.tableColumn = String(column);
  input.setAttribute("aria-label", ui.cell(row, column + 1));
  input.addEventListener("compositionstart", () => state.composing.add(input));
  input.addEventListener("compositionend", () => {
    state.composing.delete(input);
    writeCell(view, root, state, input);
  });
  input.addEventListener("input", () => {
    if (!state.composing.has(input)) writeCell(view, root, state, input);
  });
  return input;
}

function syncRows(
  view: EditorView,
  root: HTMLElement,
  state: WidgetState,
  section: HTMLTableSectionElement,
  rows: number,
  rowOffset: number,
  table: TableData,
  columns: number,
): void {
  while (section.rows.length < rows)
    section.append(document.createElement("tr"));
  while (section.rows.length > rows) section.deleteRow(section.rows.length - 1);

  for (let rowIndex = 0; rowIndex < rows; rowIndex += 1) {
    const documentRow = rowIndex + rowOffset;
    const row = section.rows[rowIndex];
    while (row.cells.length < columns) {
      const column = row.cells.length;
      const cell = document.createElement(rowOffset === 0 ? "th" : "td");
      if (documentRow === 0) cell.setAttribute("scope", "col");
      cell.append(cellInput(view, root, state, documentRow, column));
      row.append(cell);
    }
    while (row.cells.length > columns) row.deleteCell(-1);

    for (let column = 0; column < columns; column++) {
      const cell = row.cells[column];
      const input = cell.firstElementChild as HTMLInputElement;
      const value = table.rows[documentRow][column];
      if (
        !state.composing.has(input) &&
        state.pendingInput !== input &&
        input.value !== value
      )
        input.value = value;
      const alignment = table.align[column];
      cell.style.textAlign = alignment ?? "";
    }
  }
}

function renderTable(
  view: EditorView,
  root: HTMLElement,
  state: WidgetState,
  source: string,
  parsed: TableData,
): void {
  state.source = source;
  state.table = parsed;
  const columns = parsed.align.length;
  root.style.setProperty("--md-table-columns", String(columns));
  syncRows(view, root, state, state.head, 1, 0, parsed, columns);
  syncRows(
    view,
    root,
    state,
    state.body,
    Math.max(0, parsed.rows.length - 1),
    1,
    parsed,
    columns,
  );
  state.active.row = Math.min(state.active.row, parsed.rows.length - 1);
  state.active.column = Math.min(state.active.column, columns - 1);
  state.buttons.get("delete-row")!.disabled =
    parsed.rows.length <= 1 || state.active.row === 0;
  state.buttons.get("delete-column")!.disabled = columns <= 1;
}

function focusCell(
  view: EditorView,
  position: number,
  row: number,
  column: number,
): boolean {
  for (const root of view.dom.querySelectorAll<HTMLElement>(".md-table")) {
    if (view.posAtDOM(root) !== position) continue;
    const input = root.querySelector<HTMLInputElement>(
      `input[data-table-row="${row}"][data-table-column="${column}"]`,
    );
    if (!input) return false;
    input.focus();
    return true;
  }
  return false;
}

/** Focuses the first header cell of the table beginning at `position`. */
export function focusFirstTableCell(
  view: EditorView,
  position: number,
): boolean {
  return focusCell(view, position, 0, 0);
}

function tableRowOffset(source: string, row: number): number | undefined {
  const sourceLine = row === 0 ? 0 : row + 1;
  let offset = 0;
  for (let line = 0; line < sourceLine; line++) {
    const newline = source.indexOf("\n", offset);
    if (newline < 0) return undefined;
    offset = newline + 1;
  }
  return offset;
}

/** Returns the selected cell row's source position for a collapsed widget caret. */
export function focusedTablePosition(view: EditorView): number | undefined {
  const active = view.dom.ownerDocument.activeElement;
  if (!(active instanceof HTMLInputElement)) return undefined;
  const root = active.closest<HTMLElement>(".md-table");
  if (!root || !view.contentDOM.contains(root)) return undefined;
  const state = widgetStates.get(root);
  if (!state) return undefined;
  const rowOffset = tableRowOffset(state.source, state.active.row);
  return rowOffset === undefined ? undefined : view.posAtDOM(root) + rowOffset;
}

function writeTable(
  view: EditorView,
  root: HTMLElement,
  state: WidgetState,
  table: TableData,
  active: CellPosition,
  pendingInput?: HTMLInputElement,
): void {
  const from = view.posAtDOM(root);
  const to = from + state.source.length;
  const insert = printTable(table);
  if (
    insert === state.source ||
    view.state.doc.sliceString(from, to) !== state.source
  )
    return;
  state.active = active;
  state.pendingInput = pendingInput;
  const previous = cellHistory.get(view);
  const separateHistory =
    !pendingInput ||
    !previous ||
    previous.position !== from ||
    previous.row !== active.row ||
    previous.column !== active.column;

  view.dispatch({
    changes: { from, to, insert },
    userEvent: pendingInput ? "input.type" : "input.table",
    annotations: pendingInput
      ? separateHistory
        ? isolateHistory.of("before")
        : undefined
      : isolateHistory.of("full"),
  });
  if (pendingInput)
    cellHistory.set(view, {
      position: from,
      row: active.row,
      column: active.column,
    });
  else cellHistory.delete(view);
  state.pendingInput = undefined;
  if (!pendingInput) focusCell(view, from, active.row, active.column);
}

function writeCell(
  view: EditorView,
  root: HTMLElement,
  state: WidgetState,
  input: HTMLInputElement,
): void {
  const row = Number(input.dataset.tableRow);
  const column = Number(input.dataset.tableColumn);
  if (state.table.rows[row][column] === input.value) return;
  const table = { ...state.table, rows: state.table.rows.slice() };
  table.rows[row] = table.rows[row].slice();
  table.rows[row][column] = input.value;
  writeTable(view, root, state, table, { row, column }, input);
}

function performAction(
  view: EditorView,
  root: HTMLElement,
  state: WidgetState,
  action: TableAction,
): void {
  if (action === "delete-table") {
    const from = view.posAtDOM(root);
    const to = from + state.source.length;
    const doc = view.state.doc;
    if (doc.sliceString(from, to) !== state.source) return;

    let deleteFrom = from;
    let deleteTo = to;
    let beforeBreaks = 0;
    for (
      let position = from;
      position > 0 && doc.sliceString(position - 1, position) === "\n";
      position--
    )
      beforeBreaks++;
    let afterBreaks = 0;
    for (
      let position = to;
      position < doc.length && doc.sliceString(position, position + 1) === "\n";
      position++
    )
      afterBreaks++;
    if (beforeBreaks && afterBreaks) {
      if (beforeBreaks >= afterBreaks) deleteTo += afterBreaks;
      else deleteFrom -= beforeBreaks;
    } else if (beforeBreaks) deleteFrom -= beforeBreaks;
    else deleteTo += afterBreaks;
    cellHistory.delete(view);

    view.dispatch({
      changes: { from: deleteFrom, to: deleteTo },
      selection: { anchor: deleteFrom },
      userEvent: "input.table",
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    });
    view.focus();
    return;
  }

  const { rows, align } = state.table;
  const table = {
    rows: action.endsWith("column")
      ? rows.map((row) => row.slice())
      : rows.slice(),
    align: action.endsWith("column") ? align.slice() : align,
  };
  const target = state.active;
  const columns = align.length;
  let focus = target;

  switch (action) {
    case "add-row": {
      const row = target.row + 1;
      table.rows.splice(row, 0, Array<string>(columns).fill(""));
      focus = { row, column: target.column };
      break;
    }
    case "add-column": {
      const column = target.column + 1;
      for (const row of table.rows) row.splice(column, 0, "");
      table.align.splice(column, 0, null);
      focus = { row: target.row, column };
      break;
    }
    case "delete-row": {
      if (table.rows.length <= 1 || target.row === 0) return;
      const row = target.row;
      table.rows.splice(row, 1);
      focus = {
        row: Math.min(row, table.rows.length - 1),
        column: target.column,
      };
      break;
    }
    case "delete-column": {
      if (columns <= 1) return;
      for (const row of table.rows) row.splice(target.column, 1);
      table.align.splice(target.column, 1);
      focus = { row: target.row, column: Math.min(target.column, columns - 2) };
      break;
    }
  }

  writeTable(view, root, state, table, focus);
}

function makeWidgetDOM(
  view: EditorView,
  source: string,
  parsed: TableData,
): HTMLElement {
  const root = document.createElement("div");
  root.className = "md-table";
  root.contentEditable = "false";

  const scroll = document.createElement("div");
  scroll.className = "md-table-scroll";
  const table = document.createElement("table");
  table.setAttribute("aria-label", ui.table);
  const head = document.createElement("thead");
  const body = document.createElement("tbody");
  table.append(head, body);
  scroll.append(table);

  const actions = document.createElement("div");
  actions.className = "md-table-actions";
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", ui.tableActions);
  const buttons = new Map<string, HTMLButtonElement>();
  for (const name of Object.keys(actionsMap) as TableAction[]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = actionsMap[name];
    button.onclick = () => performAction(view, root, state, name);
    buttons.set(name, button);
    actions.append(button);
  }
  root.append(scroll, actions);
  const state: WidgetState = {
    source,
    table: parsed,
    head,
    body,
    buttons,
    composing: new Set(),
    active: { row: 0, column: 0 },
  };

  widgetStates.set(root, state);
  renderTable(view, root, state, source, parsed);

  root.addEventListener("focusin", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    state.active = {
      row: Number(target.dataset.tableRow),
      column: Number(target.dataset.tableColumn),
    };
    state.buttons.get("delete-row")!.disabled =
      state.table.rows.length <= 1 || state.active.row === 0;
  });

  root.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const key = event.key.toLowerCase();
    const mod = (event.metaKey || event.ctrlKey) && !event.altKey;
    if (mod && key === "z") {
      event.preventDefault();
      event.stopPropagation();
      const position = view.posAtDOM(root);
      const { row, column } = state.active;
      cellHistory.delete(view);
      if (event.shiftKey) redo(view);
      else undo(view);
      if (!focusCell(view, position, row, column)) view.focus();
      return;
    }
    if (event.ctrlKey && !event.metaKey && key === "y") {
      event.preventDefault();
      event.stopPropagation();
      const position = view.posAtDOM(root);
      const { row, column } = state.active;
      cellHistory.delete(view);
      redo(view);
      if (!focusCell(view, position, row, column)) view.focus();
      return;
    }

    const target = event.target;
    if (
      event.key === "Escape" &&
      (target instanceof HTMLInputElement ||
        target instanceof HTMLButtonElement)
    ) {
      const end = view.posAtDOM(root) + state.source.length;
      const doc = view.state.doc;
      let nextParagraph = end;
      while (
        nextParagraph < doc.length &&
        nextParagraph - end < 2 &&
        doc.sliceString(nextParagraph, nextParagraph + 1) === "\n"
      )
        nextParagraph++;
      const missing = 2 - (nextParagraph - end);
      event.preventDefault();
      event.stopPropagation();
      view.dispatch({
        changes:
          missing > 0
            ? { from: nextParagraph, insert: "\n".repeat(missing) }
            : undefined,
        selection: { anchor: nextParagraph + missing },
        scrollIntoView: true,
      });
      view.focus();
      return;
    }
  });
  return root;
}

export class TableWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly parsedTable: TableData,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return other instanceof TableWidget && other.source === this.source;
  }

  toDOM(view: EditorView): HTMLElement {
    return makeWidgetDOM(view, this.source, this.parsedTable);
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const state = widgetStates.get(dom);
    if (!state) return false;
    renderTable(view, dom, state, this.source, this.parsedTable);
    return true;
  }
}
