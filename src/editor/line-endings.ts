import { invertedEffects } from "@codemirror/commands";
import {
  MapMode,
  StateEffect,
  StateField,
  type ChangeDesc,
} from "@codemirror/state";

type LineEnding = "\n" | "\r\n" | "\r";
type LineEndingException = { position: number; ending: LineEnding };

export type LineEndingState = {
  preferred: LineEnding;
  exceptions: ReadonlyMap<number, LineEnding>;
};

const restoreBreaks = StateEffect.define<ReadonlyMap<number, LineEnding>>({
  map: (positions, changes) => mapBreaks(positions, changes),
});

function mapBreaks(
  exceptions: ReadonlyMap<number, LineEnding>,
  changes: ChangeDesc,
  removed?: Map<number, LineEnding>,
): Map<number, LineEnding> {
  const surviving = new Map<number, LineEnding>();
  for (const [position, ending] of exceptions) {
    const mapped = changes.mapPos(position, 1, MapMode.TrackAfter);
    if (mapped !== null) surviving.set(mapped, ending);
    else removed?.set(position, ending);
  }
  return surviving;
}

export function normalizeLineEndings(source: string) {
  const found: LineEndingException[] = [];
  const counts = new Map<LineEnding, number>();
  let position = 0;

  for (let index = 0; index < source.length;) {
    const character = source[index];
    if (character !== "\r" && character !== "\n") {
      position += 1;
      index += 1;
      continue;
    }

    const ending: LineEnding =
      character === "\r" && source[index + 1] === "\n" ? "\r\n" : character;
    found.push({ position, ending });
    counts.set(ending, (counts.get(ending) ?? 0) + 1);
    position += 1;
    index += ending.length;
  }

  let preferred: LineEnding = "\n";
  let mostCommon = 0;
  for (const ending of ["\r\n", "\n", "\r"] as const) {
    const count = counts.get(ending) ?? 0;
    if (count > mostCommon) {
      preferred = ending;
      mostCommon = count;
    }
  }

  return {
    text: source.replace(/\r\n?|\n/gu, "\n"),
    preferred,
    exceptions: new Map(
      found
        .filter(({ ending }) => ending !== preferred)
        .map(({ position: offset, ending }) => [offset, ending]),
    ),
  };
}

export function lineEndingsField(
  preferred: LineEnding,
  exceptions: ReadonlyMap<number, LineEnding>,
) {
  return StateField.define<LineEndingState>({
    create: () => ({ preferred, exceptions }),
    update(value, transaction) {
      if (
        !transaction.docChanged ||
        (!value.exceptions.size && !transaction.effects.length)
      )
        return value;
      const updated = mapBreaks(value.exceptions, transaction.changes);
      for (const effect of transaction.effects) {
        if (effect.is(restoreBreaks)) {
          for (const [position, ending] of effect.value)
            updated.set(position, ending);
        }
      }
      return { preferred: value.preferred, exceptions: updated };
    },
    provide: (field) =>
      invertedEffects.of((transaction) => {
        const current = transaction.startState.field(field).exceptions;
        if (!transaction.docChanged || !current.size) return [];
        const removed = new Map<number, LineEnding>();
        mapBreaks(current, transaction.changes, removed);
        return removed.size ? [restoreBreaks.of(removed)] : [];
      }),
  });
}

export function restoreLineEndings(text: string, endings: LineEndingState) {
  if (!endings.exceptions.size) {
    return endings.preferred === "\n"
      ? text
      : text.replaceAll("\n", endings.preferred);
  }
  const parts: string[] = [];
  let from = 0;
  while (true) {
    const position = text.indexOf("\n", from);
    if (position < 0) break;
    parts.push(
      text.slice(from, position),
      endings.exceptions.get(position) ?? endings.preferred,
    );
    from = position + 1;
  }
  parts.push(text.slice(from));
  return parts.join("");
}
