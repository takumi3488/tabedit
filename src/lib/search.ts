import MiniSearch from "minisearch";
import type { Note } from "./notebook";

type SearchNote = Pick<Note, "id" | "title" | "body">;

export function createNoteIndex() {
  const words = new Intl.Segmenter("ja", { granularity: "word" });
  const index = new MiniSearch<SearchNote>({
    fields: ["title", "body"],
    tokenize(text) {
      const tokens: string[] = [];
      for (const part of words.segment(text.normalize("NFKC"))) {
        if (part.isWordLike) tokens.push(part.segment);
      }
      return tokens;
    },
    searchOptions: { prefix: true, combineWith: "AND", boost: { title: 3 } },
  });
  // Replace each edited document once, when a search actually needs it.
  const pending = new Map<string, SearchNote>();

  return {
    put(note: SearchNote) {
      pending.set(note.id, note);
    },
    remove(id: string) {
      pending.delete(id);
      if (index.has(id)) index.discard(id);
    },
    search(query: string): string[] {
      for (const note of pending.values()) {
        if (index.has(note.id)) index.replace(note);
        else index.add(note);
      }
      pending.clear();
      return index.search(query).map((result) => result.id);
    },
  };
}
