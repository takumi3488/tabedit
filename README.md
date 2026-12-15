# Tabedit

English | [日本語](./README.ja.md)

**Open Tabedit:** <https://tabedit.takumi3488.com/>

The interface defaults to English. Open [Tabedit in Japanese](https://tabedit.takumi3488.com/?la=ja) to use the same notes with Japanese controls. Changing the interface language does not translate existing notes.

Tabedit is a local-first Markdown editor. Sharing the app URL doesn't share your notes. Each browser stores its own notes, and Tabedit doesn't automatically sync them across browsers or devices.

## Editing Markdown

Write and see formatting in the same editor, without switching to a preview. Move the cursor into a heading or emphasized text to edit its Markdown markers. Choose **Source view** or press `Ctrl+Shift+Enter` / `⌘+Shift+Enter` while editing to toggle the full Markdown source.

- **Dividers:** Type `---`, `***`, or `___` after a blank line and move the cursor to another line to see a horizontal rule. Directly below a paragraph, `---` turns the text above it into a heading instead.
- **Tables:** Choose **Insert table**, then select a cell to edit rows and columns. **Delete table** removes the entire selected table. Press `Ctrl+Z` / `⌘Z` immediately afterward to undo. In source view, edit the same table as pipe-delimited text.
- **Code:** Indented code blocks and blocks fenced with backticks or tildes have a thin border. Inline code has no border.

## Notes and files

- Reopen Tabedit in the same browser to pick up where you left off. **Clearing site data deletes local notes.** Export important notes first.
- Choose **Open** to import a Markdown file. If you allow write access, Tabedit also saves edits to the original file. If it detects an external change, it stops writing to that file and keeps your draft in the browser.
- Choose **Note actions** → **Export Markdown** to save a copy. If your browser lets you choose a destination file, Tabedit also writes subsequent edits to it. Otherwise, you get a `.md` download.
- Search titles and text in the note list. Deleting a note doesn't delete the file you imported it from.
- Toggle the note list with **Toggle note list** in the left sidebar or `Ctrl+Shift+1` / `⌘+Shift+1`. The button stays visible when the list is collapsed. Press `Ctrl+K` / `⌘K` to search even when the list is closed. Hover over the controls or search field to see their shortcuts.

## Run locally

```sh
bun install
bun run dev
```

To try the PWA and its service worker, run the production build:

```sh
bun run build
bun run serve
```

Open the app online over HTTPS or on localhost and wait for the service worker to finish installing. You can then launch the app, edit notes, and search offline.

To apply an update, close all Tabedit tabs and reopen the app.

## Browser tests

```sh
bunx playwright install chromium
bun run test:e2e
```
