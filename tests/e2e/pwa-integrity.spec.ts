import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const distDirectory = resolve(
  fileURLToPath(new URL("../../dist/", import.meta.url)),
);

const contentTypes: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

test("rejects a mixed shell update and keeps the canonical shell usable offline", async ({
  page,
  context,
}) => {
  const html = await readFile(resolve(distDirectory, "index.html"), "utf8");
  const builtWorker = await readFile(resolve(distDirectory, "sw.js"), "utf8");
  const mixedHtml = `${html}\n<!-- From another release -->`;

  let workerSource = builtWorker;
  let mixAsset = false;
  let mixedAssetRequests = 0;
  let rootRequests = 0;
  const server = createServer((request, response) => {
    void (async () => {
      const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
      if (pathname === "/index.html") {
        response.writeHead(302, { location: "/", "cache-control": "no-store" });
        response.end();
        return;
      }

      let body: Buffer;
      if (pathname === "/sw.js") {
        body = Buffer.from(workerSource);
      } else if (pathname === "/") {
        rootRequests++;
        if (mixAsset) mixedAssetRequests++;
        body = Buffer.from(mixAsset ? mixedHtml : html);
      } else {
        const filePath = resolve(
          distDirectory,
          `.${decodeURIComponent(pathname)}`,
        );
        if (!filePath.startsWith(`${distDirectory}${sep}`)) {
          response.writeHead(404).end();
          return;
        }
        body = await readFile(filePath);
      }

      response.writeHead(200, {
        "content-type":
          pathname === "/"
            ? contentTypes[".html"]
            : (contentTypes[extname(pathname)] ?? "application/octet-stream"),
        "cache-control": "no-store",
      });
      response.end(body);
    })().catch(() => {
      if (!response.headersSent) response.writeHead(404);
      response.end();
    });
  });

  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Static test server did not bind");
  const origin = `http://127.0.0.1:${address.port}`;

  try {
    await page.goto(`${origin}/index.html`);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect(page).toHaveURL(`${origin}/`);
    await expect(
      page.getByRole("textbox", { name: "Markdown body" }),
    ).toBeVisible();

    workerSource = `${builtWorker}\n// failed same-version update`;
    mixAsset = true;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      const updateWindow = window as Window & { pwaUpdateState?: string };
      updateWindow.pwaUpdateState = "pending";
      registration.addEventListener(
        "updatefound",
        () => {
          const installing = registration.installing;
          if (!installing) {
            updateWindow.pwaUpdateState = "missing-installing-worker";
            return;
          }
          installing.addEventListener("statechange", () => {
            if (
              installing.state === "redundant" ||
              installing.state === "installed"
            ) {
              updateWindow.pwaUpdateState = installing.state;
            }
          });
        },
        { once: true },
      );
      void registration.update().catch(() => {
        updateWindow.pwaUpdateState = "update-error";
      });
    });
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as Window & { pwaUpdateState?: string }).pwaUpdateState,
          ),
        { timeout: 15_000 },
      )
      .toBe("redundant");

    expect(mixedAssetRequests).toBeGreaterThan(0);

    mixAsset = false;
    const onlineRequests = rootRequests;
    await context.setOffline(true);
    await page.goto(`${origin}/index.html`);
    await expect(page).toHaveURL(`${origin}/`);
    await expect(
      page.getByRole("textbox", { name: "Markdown body" }),
    ).toBeVisible();
    expect(rootRequests).toBe(onlineRequests);
  } finally {
    await context.setOffline(false);
    const closed = once(server, "close");
    server.close();
    await closed;
  }
});
