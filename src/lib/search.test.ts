import { deepStrictEqual } from "node:assert";
import { test } from "node:test";
import { createNoteIndex } from "./search";

test("全角・半角を区別せず、日本語と英単語の両方を含むノートを返す", () => {
  const index = createNoteIndex();
  index.put({
    id: "a",
    title: "執筆予定",
    body: "明日は東京でＭａｒｋｄｏｗｎを書く。",
  });
  index.put({ id: "b", title: "別の予定", body: "東京を散歩する。" });
  deepStrictEqual(index.search("東京 mark"), ["a"]);
});
