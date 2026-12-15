import { expect, test, type Page } from "@playwright/test";
import { editor, expectDraft, expectFile, writeBody } from "./editor";

const button = (page: Page, name: string) => page.getByRole("button", { name });

async function installFile(page: Page, fileName: string) {
  await page.goto("/?la=ja");
  await page.evaluate(async (name) => {
    const directory = await navigator.storage.getDirectory();
    const handle = await directory.getFileHandle(name, { create: true });
    const initial = await handle.createWritable();
    await initial.write("# 連携ファイル\n\n元の内容");
    await initial.close();

    Object.defineProperty(File.prototype, "lastModified", {
      configurable: true,
      get: () => 1_700_000_000_000,
    });

    const prototype = FileSystemFileHandle.prototype;
    const nativeCreate = prototype.createWritable as unknown as (
      this: FileSystemFileHandle,
      options?: { mode?: string },
    ) => Promise<FileSystemWritableFileStream>;
    const nativeGetFile = prototype.getFile;
    const externalCreate = handle.createWritable.bind(handle);
    let createArmed = false;
    let createWaiting = false;
    function gate() {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => {
        release = () => resolve();
      });
      return { promise, release };
    }
    let createGate = gate();
    let readbackArmed = false;
    let readbackPending = false;
    let readbackWaiting = false;
    let readbackGate = gate();

    Object.defineProperty(prototype, "createWritable", {
      configurable: true,
      value: async function (
        this: FileSystemFileHandle,
        options?: { mode?: string },
      ) {
        if (this.name === name && createArmed) {
          createArmed = false;
          createWaiting = true;
          await createGate.promise;
          createWaiting = false;
        }

        const waitForReadback = this.name === name && readbackArmed;
        const writer = await nativeCreate.call(this, options);
        if (!waitForReadback) return writer;

        return {
          write: (chunk: FileSystemWriteChunkType) => writer.write(chunk),
          close: async () => {
            await writer.close();
            readbackArmed = false;
            readbackPending = true;
          },
          abort: () => writer.abort(),
        };
      },
    });
    Object.defineProperty(prototype, "getFile", {
      configurable: true,
      value: async function (this: FileSystemFileHandle) {
        if (this.name === name && readbackPending) {
          readbackPending = false;
          readbackWaiting = true;
          await readbackGate.promise;
          readbackWaiting = false;
        }
        return nativeGetFile.call(this);
      },
    });

    Object.defineProperty(window, "showOpenFilePicker", {
      configurable: true,
      value: async () => [handle],
    });
    Object.defineProperty(window, "__fileIntegrityHooks", {
      configurable: true,
      value: {
        armCreate() {
          createArmed = true;
          createGate = gate();
        },
        releaseCreate() {
          createGate.release();
        },
        get createWaiting() {
          return createWaiting;
        },
        armReadback() {
          readbackArmed = true;
          readbackGate = gate();
        },
        releaseReadback() {
          readbackGate.release();
        },
        get readbackWaiting() {
          return readbackWaiting;
        },
        async writeExternal(body: string) {
          const writer = await externalCreate();
          await writer.write(body);
          await writer.close();
        },
      },
    });
  }, fileName);
}

async function waitForHook(
  page: Page,
  name: "createWaiting" | "readbackWaiting",
) {
  await page.waitForFunction(
    (hook) =>
      Boolean(Reflect.get(Reflect.get(window, "__fileIntegrityHooks"), hook)),
    name,
  );
}

async function externalWrite(page: Page, body: string) {
  await page.evaluate(async (nextBody) => {
    await Reflect.get(window, "__fileIntegrityHooks").writeExternal(nextBody);
  }, body);
}

test("detects changed raw bytes after writer creation even with an unchanged timestamp", async ({
  page,
}) => {
  const fileName = "same-time.md";
  await installFile(page, fileName);
  await button(page, "ファイルを開く").click();
  await expect(editor(page)).toContainText("元の内容");

  await page.evaluate(() => {
    Reflect.get(window, "__fileIntegrityHooks").armCreate();
  });
  const draft = "# 連携ファイル\n\nこの草稿は残る";
  await writeBody(page, draft);
  await expectDraft(page, draft, fileName);
  await waitForHook(page, "createWaiting");
  const external = "外部アプリが保存した内容";
  await externalWrite(page, external);
  await page.evaluate(() => {
    Reflect.get(window, "__fileIntegrityHooks").releaseCreate();
  });

  await expect(page.getByRole("alert")).toContainText("外部で変更");
  await expectFile(page, fileName, external);
  await expectDraft(page, draft, fileName);
});

test("verifies readback bytes after close and keeps the local draft on a race", async ({
  page,
}) => {
  const fileName = "readback-race.md";
  await installFile(page, fileName);
  await button(page, "ファイルを開く").click();
  await expect(editor(page)).toContainText("元の内容");

  await page.evaluate(() => {
    Reflect.get(window, "__fileIntegrityHooks").armReadback();
  });
  const draft = "# 連携ファイル\n\nローカル草稿";
  await writeBody(page, draft);
  await expectDraft(page, draft, fileName);
  await waitForHook(page, "readbackWaiting");
  const external = "close 後に外部アプリが保存";
  await externalWrite(page, external);
  await page.evaluate(() => {
    Reflect.get(window, "__fileIntegrityHooks").releaseReadback();
  });

  await expect(page.getByRole("alert")).toContainText("外部で変更");
  await expectFile(page, fileName, external);
  await expectDraft(page, draft, fileName);
});
