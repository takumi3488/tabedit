// The URL selects the interface for this page load, never a different notebook.
const ja =
  typeof location !== "undefined" &&
  new URLSearchParams(location.search).get("la") === "ja";
export const language = ja ? "ja" : "en";

export const ui = {
  description: ja
    ? "ローカルで使えるMarkdownノート"
    : "Local-first Markdown notes",
  welcome: ja
    ? "# Tabedit へようこそ\n\nこのまま書き始めるか、「新規ノート」で別の原稿を作れます。"
    : "# Welcome to Tabedit\n\nStart writing here or choose “New note” to create a separate draft.",
  home: ja ? "Tabedit ホーム" : "Tabedit home",
  openFile: ja ? "ファイルを開く" : "Open file",
  open: ja ? "開く" : "Open",
  noteActions: ja ? "ノート操作" : "Note actions",
  exportMarkdown: ja ? "Markdownを書き出す" : "Export Markdown",
  deleteNote: ja ? "ノートを削除" : "Delete note",
  library: ja ? "ノートライブラリ" : "Note library",
  toggleNotes: ja ? "ノート一覧を開閉" : "Toggle note list",
  notes: ja ? "ノート" : "Notes",
  newNote: ja ? "新規ノート" : "New note",
  search: ja ? "ノートを検索" : "Search notes",
  noteList: ja ? "ノート一覧" : "Note list",
  loading: ja ? "ノートを読み込んでいます…" : "Loading notes…",
  noMatches: ja ? "該当するノートはありません。" : "No matching notes.",
  editor: ja ? "Markdown エディター" : "Markdown editor",
  emptyTitle: ja ? "書くことから、はじめよう。" : "Start writing",
  emptyHint: ja
    ? "Markdown のノートを作成するか、ファイルを開いてください。"
    : "Create a Markdown note or open a file.",
  firstNote: ja ? "最初のノートを作成" : "Create your first note",
  grantAccess: ja ? "アクセスを許可" : "Grant access",
  quota: ja
    ? "端末の空き容量が足りません。閉じる前に原稿を書き出してください。"
    : "Your device is out of space. Export your draft before closing this tab.",
  accessRequired: ja
    ? "リンク先のファイルへのアクセス許可が必要です。"
    : "Allow access to the linked file to continue.",
  syncFailed: ja
    ? "元ファイルを更新できません。別のファイルに書き出すか、開き直してください。"
    : "Could not update the original file. Export to a different file or reopen the original.",
  linkFailed: ja
    ? "元ファイルとの連携を保存できません。この原稿は端末に保存されています。Markdownを書き出すか、ファイルを開き直してください。"
    : "Could not save the file link. Your draft is saved on this device. Export it as Markdown or reopen the file.",
  linkUnknown: ja
    ? "リンク先の状態を確認できませんでした。Markdownを書き出すか、ファイルを開き直してください。"
    : "Could not check the linked file. Export your draft as Markdown or reopen the file.",
  saveFailed: ja
    ? "この端末に変更を反映できません。タブを閉じる前に原稿を書き出してください。"
    : "Could not save changes on this device. Export your draft before closing this tab.",
  loadFailed: ja
    ? "ノートを読み込めません。ページを開き直してください。"
    : "Could not load notes. Reload the page.",
  openFailed: ja
    ? "ファイルを開けません。ファイルとアクセス権を確認してください。"
    : "Could not open the file. Check the file and your access permissions.",
  exportFailed: ja
    ? "Markdownを書き出せません。別のファイルを選んでください。"
    : "Could not export Markdown. Choose a different file.",
  deleteFailed: ja
    ? "ノートを削除できませんでした。ノートは一覧に戻しました。"
    : "Could not delete the note. It has been restored to the list.",
  back: ja ? "ノート一覧に戻る" : "Back to notes",
  task: ja ? "タスクの完了" : "Complete task",
  body: ja ? "Markdown 本文" : "Markdown body",
  toolbar: ja ? "編集ツール" : "Editing tools",
  insertTable: ja ? "表を挿入" : "Insert table",
  source: ja ? "ソース表示" : "Source view",
  addRow: ja ? "行を追加" : "Add row",
  addColumn: ja ? "列を追加" : "Add column",
  deleteRow: ja ? "行を削除" : "Delete row",
  deleteColumn: ja ? "列を削除" : "Delete column",
  deleteTable: ja ? "表を削除" : "Delete table",
  table: ja ? "Markdown表" : "Markdown table",
  tableActions: ja ? "表の編集" : "Table actions",
  untitled: ja ? "無題のノート" : "Untitled note",
  unavailable: ja
    ? "このブラウザーではローカルデータを利用できません。ブラウザーの設定を確認してください。"
    : "Local storage is unavailable. Check your browser settings.",
  readFailed: ja
    ? "このノートのローカル本文を読み込めませんでした。"
    : "Could not read this note on your device.",
  conflict: ja
    ? "別のタブでこのノートが変更または削除されています。現在の下書きを書き出すか、最新のノートを再読み込みしてから操作してください。"
    : "This note was changed or deleted in another tab. Export your draft or reload the latest version before continuing.",
  linkChanged: ja
    ? "このノートの連携先が変更されています。最新のノートを再読み込みしてください。"
    : "This note is now linked to a different file. Reload the latest version of the note.",
  externalChange: ja
    ? "このファイルは外部で変更されています。Markdownを書き出すときに別のファイルを選ぶか、ファイルを開き直してください。"
    : "This file changed outside Tabedit. Choose a different file when exporting Markdown or reopen the original.",
  cannotVerify: ja
    ? "元ファイルの内容を確認できません。外部で変更された可能性があります。別のファイルを選ぶか、ファイルを開き直してください。"
    : "Could not verify the original file. It may have changed outside Tabedit. Choose a different file or reopen the original.",
  permissionUnknown: ja
    ? "この環境では元ファイルのアクセス許可を確認できません。原稿は「Markdownを書き出す」で取り出せます。"
    : "Could not check permissions for the original file. Use “Export Markdown” to save your draft.",
  cannotGrant: ja
    ? "ファイルへの書き込み許可がありません。このブラウザーでは再取得できないため、Markdownを書き出してください。"
    : "Write access is missing and this browser cannot request it again. Export your draft as Markdown.",
  writeRequired: ja
    ? "このファイルを更新するにはアクセス許可が必要です。"
    : "Allow access to update this file.",
  cannotRequest: ja
    ? "このブラウザーではファイルへの許可を再取得できません。Markdownを書き出してください。"
    : "This browser cannot request file access again. Export your draft as Markdown.",
  writeDenied: ja
    ? "ファイルへの書き込み許可がありません。Markdownを書き出してください。"
    : "No write access to the file. Export your draft as Markdown.",
  cell(row: number, column: number) {
    if (row === 0)
      return ja ? `見出し ${column}列` : `Header, column ${column}`;
    return ja ? `本文 ${row}行 ${column}列` : `Row ${row}, column ${column}`;
  },
  unreadable(titles: string[]) {
    const more = titles.length - 1;
    if (ja)
      return `「${titles[0]}」${more ? `ほか${more}件` : ""}を読み込めませんでした。`;
    return more
      ? `Could not load “${titles[0]}” and ${more} other ${more === 1 ? "note" : "notes"}.`
      : `Could not load “${titles[0]}”.`;
  },
  confirmDelete(title: string, pending: boolean) {
    if (ja)
      return `「${title}」をノート一覧から削除しますか？${pending ? "\n元ファイルに反映されていない変更も失われます。" : ""}\nこの操作はローカルのノートだけに適用されます。`;
    return `Delete “${title}” from the note list?${pending ? "\nChanges not yet written to the original file will be lost." : ""}\nOnly the local note will be deleted.`;
  },
};
