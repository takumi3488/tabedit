import { ui } from "../ui";
import { createSignal, onCleanup, onMount } from "solid-js";
import {
  history,
  historyKeymap,
  indentWithTab,
  defaultKeymap,
  redo,
} from "@codemirror/commands";
import {
  Compartment,
  EditorState,
  EditorSelection,
  Prec,
  type Range,
} from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import { Autolink, Strikethrough, TaskList } from "@lezer/markdown";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { insertTable, tableExtension, tableMarkdown } from "./table-extension";
import { focusedTablePosition } from "./table-widget";
import {
  lineEndingsField,
  normalizeLineEndings,
  restoreLineEndings,
} from "./line-endings";
import "./editor.css";

export type MarkdownEditorProps = {
  initialText: string;
  onChange: (body: string) => void;
};

class MarkerWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly className: string,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof MarkerWidget &&
      other.text === this.text &&
      other.className === this.className
    );
  }

  toDOM(): HTMLElement {
    const marker = document.createElement("span");
    marker.className = this.className;
    marker.textContent = this.text;
    return marker;
  }
}

class TaskCheckbox extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }

  eq(other: TaskCheckbox) {
    return this.checked === other.checked;
  }

  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-md-task-widget";
    box.checked = this.checked;
    box.setAttribute("aria-label", ui.task);
    box.onchange = () => {
      const from = view.posAtDOM(box) + 1;
      view.dispatch({
        changes: { from, to: from + 1, insert: box.checked ? "x" : " " },
        userEvent: "input",
      });
    };
    return box;
  }
}

const formattingMarks: Record<string, true> = {
  HeaderMark: true,
  EmphasisMark: true,
  CodeMark: true,
  LinkMark: true,
  QuoteMark: true,
  StrikethroughMark: true,
};

const formattingOwners: Record<string, true> = {
  ATXHeading1: true,
  ATXHeading2: true,
  ATXHeading3: true,
  ATXHeading4: true,
  ATXHeading5: true,
  ATXHeading6: true,
  SetextHeading1: true,
  SetextHeading2: true,
  StrongEmphasis: true,
  Emphasis: true,
  InlineCode: true,
  FencedCode: true,
  Link: true,
  Image: true,
  Blockquote: true,
  ListItem: true,
  Strikethrough: true,
};

function makeDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  const decorations: Range<Decoration>[] = [];
  const mark = (from: number, to: number, className: string) => {
    const start = Math.max(from, view.viewport.from);
    const end = Math.min(to, view.viewport.to);
    if (start < end)
      decorations.push(Decoration.mark({ class: className }).range(start, end));
  };
  const lineStyle = (
    from: number,
    to: number,
    className: string,
    frame = false,
  ) => {
    if (to < view.viewport.from || from > view.viewport.to) return;
    const first = state.doc.lineAt(Math.max(from, view.viewport.from)).number;
    const last = state.doc.lineAt(Math.min(to, view.viewport.to)).number;
    for (let number = first; number <= last; number += 1) {
      const line = state.doc.line(number);
      if (line.to < from || line.from > to) continue;
      let classes = className;
      if (frame && line.from <= from) classes += " cm-md-code-block-first";
      if (frame && line.to >= to) classes += " cm-md-code-block-last";
      decorations.push(Decoration.line({ class: classes }).range(line.from));
    }
  };
  const hide = (from: number, to: number, widget?: WidgetType) => {
    let position = Math.max(from, view.viewport.from);
    const end = Math.min(to, view.viewport.to);
    while (position < end) {
      const line = state.doc.lineAt(position);
      const lineEnd = Math.min(end, line.to);
      if (position < lineEnd)
        decorations.push(
          Decoration.replace(widget ? { widget } : {}).range(position, lineEnd),
        );
      if (lineEnd === end) break;
      position = line.to + 1;
    }
  };
  const activeAt = (from: number, to: number) => {
    if (!view.hasFocus) return false;
    for (const selection of state.selection.ranges) {
      if (
        selection.empty
          ? selection.head >= from && selection.head <= to
          : selection.from <= to && selection.to >= from
      )
        return true;
    }
    return false;
  };

  syntaxTree(state).iterate({
    from: view.viewport.from,
    to: view.viewport.to,
    enter(ref) {
      const { name } = ref.type;
      if (name === "Table") return false;
      const { node } = ref;
      let parent = node.parent;
      let linkOwner: typeof node | undefined;
      let listItem: typeof node | undefined;
      let formattingOwner: typeof node | undefined;
      while (parent) {
        if (!linkOwner && (parent.name === "Link" || parent.name === "Image"))
          linkOwner = parent;
        if (!listItem && parent.name === "ListItem") listItem = parent;
        if (!formattingOwner && formattingOwners[parent.name])
          formattingOwner = parent;
        parent = parent.parent;
      }

      const heading = /^(?:ATXHeading([1-6])|SetextHeading([12]))$/.exec(name);
      if (heading) {
        const level = heading[1] ?? heading[2];
        mark(ref.from, ref.to, `cm-md-heading cm-md-heading-${level}`);
      } else if (name === "HorizontalRule") {
        const line = state.doc.lineAt(ref.from);
        if (!activeAt(line.from, line.to)) {
          decorations.push(
            Decoration.line({
              class: "cm-md-divider",
              attributes: { role: "separator" },
            }).range(line.from),
          );
          hide(ref.from, ref.to);
        }
      } else if (name === "StrongEmphasis") {
        mark(ref.from, ref.to, "cm-md-strong");
      } else if (name === "Emphasis") {
        mark(ref.from, ref.to, "cm-md-emphasis");
      } else if (name === "Strikethrough") {
        mark(ref.from, ref.to, "cm-md-strikethrough");
      } else if (name === "InlineCode") {
        mark(ref.from, ref.to, "cm-md-inline-code");
      } else if (name === "FencedCode" || name === "CodeBlock") {
        lineStyle(ref.from, ref.to, "cm-md-code-block", true);
      } else if (name === "Link" || name === "Autolink") {
        mark(ref.from, ref.to, "cm-md-link");
      } else if (name === "Image") {
        mark(ref.from, ref.to, "cm-md-image");
      } else if (name === "Blockquote") {
        lineStyle(ref.from, ref.to, "cm-md-blockquote");
      }

      if (name === "TaskMarker") {
        const checked = /\[[xX]\]/.test(
          state.doc.sliceString(ref.from, ref.to),
        );
        if (activeAt(ref.from, ref.to)) {
          mark(ref.from, ref.to, "cm-md-task-marker-active");
        } else {
          hide(ref.from, ref.to, new TaskCheckbox(checked));
        }
      } else if (name === "ListMark") {
        if (activeAt(ref.from, ref.to)) {
          mark(ref.from, ref.to, "cm-md-list-marker-active");
        } else {
          if (listItem?.getChild("Task")) {
            hide(ref.from, ref.to);
            return;
          }
          const source = state.doc.sliceString(ref.from, ref.to).trim();
          const ordered = listItem?.parent?.name === "OrderedList";
          hide(
            ref.from,
            ref.to,
            new MarkerWidget(
              ordered ? source : "•",
              `cm-md-list-widget${ordered ? " cm-md-list-widget-ordered" : ""}`,
            ),
          );
        }
      } else if (name === "URL" && linkOwner) {
        if (!activeAt(linkOwner.from, linkOwner.to)) hide(ref.from, ref.to);
      } else if (name === "LinkTitle") {
        if (linkOwner && !activeAt(linkOwner.from, linkOwner.to))
          hide(ref.from, ref.to);
      } else if (formattingMarks[name]) {
        const owner = formattingOwner ?? ref;
        if (!activeAt(owner.from, owner.to)) {
          const separator =
            name === "HeaderMark" &&
            owner.from === ref.from &&
            /[ \t]/.test(state.doc.sliceString(ref.to, ref.to + 1));
          hide(ref.from, separator ? ref.to + 1 : ref.to);
        }
      }
    },
  });

  return Decoration.set(decorations, true);
}

const syntaxFormatting = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    tree: object;

    constructor(view: EditorView) {
      this.decorations = makeDecorations(view);
      this.tree = syntaxTree(view.state);
    }

    update(update: ViewUpdate) {
      const tree = syntaxTree(update.state);
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.focusChanged ||
        tree !== this.tree
      ) {
        this.tree = tree;
        this.decorations = makeDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);
function matchingFormattingMarks(
  view: EditorView,
  from: number,
  to: number,
  ownerName: "StrongEmphasis" | "Emphasis",
) {
  if (from === to) return undefined;
  const tree = syntaxTree(view.state);
  const selectedNode = tree.resolveInner(from, 1);
  for (
    let node: typeof selectedNode | null = selectedNode;
    node;
    node = node.parent
  ) {
    if (node.name !== ownerName || node.from > from || node.to < to) continue;
    let opening: { from: number; to: number } | undefined;
    let closing: { from: number; to: number } | undefined;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name !== "EmphasisMark") continue;
      if (child.from === node.from)
        opening = { from: child.from, to: child.to };
      if (child.to === node.to) closing = { from: child.from, to: child.to };
    }
    if (!opening || !closing) continue;

    const markers: { from: number; to: number }[] = [];
    tree.iterate({
      from: node.from,
      to: node.to,
      enter(ref) {
        if (ref.type.name === "EmphasisMark")
          markers.push({ from: ref.from, to: ref.to });
      },
    });
    const onlyMarkers = (start: number, end: number) => {
      let position = start;
      for (const marker of markers) {
        if (marker.from < start || marker.to > end) continue;
        if (marker.from !== position) return false;
        position = marker.to;
      }
      return position === end;
    };
    if (onlyMarkers(opening.to, from) && onlyMarkers(to, closing.from))
      return { opening, closing };
  }
  return undefined;
}

function wrapSelection(
  view: EditorView,
  opening: string,
  closing: string,
  ownerName: "StrongEmphasis" | "Emphasis",
) {
  const { state } = view;
  const selection = state.selection.main;
  const marks = matchingFormattingMarks(
    view,
    selection.from,
    selection.to,
    ownerName,
  );
  if (marks) {
    const openingLength = marks.opening.to - marks.opening.from;
    view.dispatch({
      changes: [
        { from: marks.opening.from, to: marks.opening.to, insert: "" },
        { from: marks.closing.from, to: marks.closing.to, insert: "" },
      ],
      selection: EditorSelection.range(
        selection.from - openingLength,
        selection.to - openingLength,
      ),
      scrollIntoView: true,
    });
    return;
  }

  const selected = state.doc.sliceString(selection.from, selection.to);
  const text = `${opening}${selected}${closing}`;
  const innerFrom = selection.from + opening.length;
  view.dispatch({
    changes: { from: selection.from, to: selection.to, insert: text },
    selection: EditorSelection.range(innerFrom, innerFrom + selected.length),
    scrollIntoView: true,
  });
}

export default function MarkdownEditor(props: MarkdownEditorProps) {
  let host!: HTMLDivElement;
  let view: EditorView | undefined;
  const [sourceMode, setSourceMode] = createSignal(false);
  const syntaxMode = new Compartment();
  const normalized = normalizeLineEndings(props.initialText);
  const endings = lineEndingsField(normalized.preferred, normalized.exceptions);
  const richMode = [syntaxFormatting, tableExtension];

  onMount(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: normalized.text,
        extensions: [
          markdown({
            extensions: [TaskList, Autolink, Strikethrough, tableMarkdown],
          }),
          EditorState.lineSeparator.of("\n"),
          history(),
          keymap.of([
            {
              key: "Mod-b",
              run: (editor) => {
                wrapSelection(editor, "**", "**", "StrongEmphasis");
                return true;
              },
            },
            {
              key: "Mod-i",
              run: (editor) => {
                wrapSelection(editor, "*", "*", "Emphasis");
                return true;
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
          ]),
          // Chromium can report shifted Z as a lowercase key, which CodeMirror routes to undo first.
          Prec.high(
            EditorView.domEventHandlers({
              keydown(event, editor) {
                if (
                  event.isComposing ||
                  event.altKey ||
                  !event.shiftKey ||
                  (!event.ctrlKey && !event.metaKey) ||
                  event.key.toLowerCase() !== "z"
                )
                  return false;
                event.preventDefault();
                redo(editor);
                return true;
              },
            }),
          ),
          endings,
          EditorView.lineWrapping,
          syntaxMode.of(richMode),
          EditorView.contentAttributes.of({
            role: "textbox",
            "aria-label": ui.body,
            "aria-multiline": "true",
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged)
              props.onChange(
                restoreLineEndings(
                  update.state.doc.toString(),
                  update.state.field(endings),
                ),
              );
          }),
        ],
      }),
    });
    if (!props.initialText) view.focus();
  });

  onCleanup(() => view?.destroy());

  const toggleMode = () => {
    const raw = !sourceMode();
    setSourceMode(raw);
    if (!view) return;
    const focusedPosition = raw ? focusedTablePosition(view) : undefined;
    view.dispatch({
      effects: syntaxMode.reconfigure(raw ? [] : richMode),
      ...(focusedPosition === undefined
        ? {}
        : { selection: EditorSelection.cursor(focusedPosition) }),
    });
    view.focus();
  };

  const handleModeShortcut = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.key !== "Enter" ||
      !event.shiftKey ||
      event.altKey ||
      event.ctrlKey === event.metaKey
    )
      return;
    event.preventDefault();
    // CodeMirror can replay Enter on Android if it receives the shortcut.
    event.stopPropagation();
    if (!event.repeat) toggleMode();
  };

  return (
    <section
      class="markdown-editor"
      classList={{ "is-source": sourceMode() }}
      on:keydown={{ handleEvent: handleModeShortcut, capture: true }}
    >
      <div
        class="markdown-editor__toolbar"
        role="toolbar"
        aria-label={ui.toolbar}
      >
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (view) insertTable(view);
          }}
        >
          {ui.insertTable}
        </button>
        <button
          type="button"
          class="markdown-editor__source-toggle"
          aria-label={ui.source}
          aria-pressed={sourceMode()}
          aria-keyshortcuts="Control+Shift+Enter Meta+Shift+Enter"
          title="Ctrl+Shift+Enter / ⌘+Shift+Enter"
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggleMode}
        >
          {ui.source}
        </button>
      </div>
      <div
        class="markdown-editor__surface"
        ref={(element) => {
          host = element;
        }}
      />
    </section>
  );
}
