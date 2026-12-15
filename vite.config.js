import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";
import { tanstackRouter } from "@tanstack/router-plugin/vite";

function publicFiles(directory, prefix = "") {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory())
      return publicFiles(join(directory, entry.name), name);
    return entry.isFile() ? [name] : [];
  });
}

function offlineShell() {
  let publicDir = "";

  return {
    name: "tabedit-offline-shell",
    apply: "build",
    configResolved(config) {
      publicDir = config.publicDir;
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const paths = [
          ...Object.keys(bundle),
          ...publicFiles(publicDir),
        ].filter((name) => name !== "sw.js");
        const files = [...new Set(paths)].sort();
        const assets = [];

        for (const name of files) {
          const output = bundle[name];
          const content = output
            ? output.type === "chunk"
              ? output.code
              : output.source
            : readFileSync(join(publicDir, name));
          assets.push([
            name,
            `sha256-${createHash("sha256").update(content).digest("base64")}`,
          ]);
        }

        const shellAssets = JSON.stringify(assets);
        const worker = `const CACHE_PREFIX = "tabedit-shell:" + new URL(self.registration.scope).pathname + ":";
const CACHE_NAME = CACHE_PREFIX + "__VERSION__";
const SHELL_ASSETS = ${shellAssets}.map(([file, integrity]) => ({
  url: new URL(file === "index.html" ? "." : file, self.registration.scope).href,
  integrity,
}));
const SHELL_URLS = SHELL_ASSETS.map(({ url }) => url);
const SHELL_ROOT_URL = new URL(".", self.registration.scope).href;
const INDEX_PATH = new URL("index.html", self.registration.scope).pathname;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL_ASSETS.map(({ url, integrity }) =>
      new Request(url, { cache: "reload", redirect: "error", integrity })
    ));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    !url.href.startsWith(self.registration.scope)
  ) return;

  if (request.mode === "navigate" && url.pathname === INDEX_PATH) {
    event.respondWith(Response.redirect(SHELL_ROOT_URL + url.search));
    return;
  }

  const key = SHELL_URLS.includes(url.href) ? url.href : request.mode === "navigate" ? SHELL_ROOT_URL : null;
  if (!key) return;

  event.respondWith(caches.open(CACHE_NAME).then(async (cache) =>
    // These build assets are identical for script, style and precache requests (Vary: Origin).
    (await cache.match(key, { ignoreVary: true })) || fetch(request)
  ));
});
`;

        const version = createHash("sha256")
          .update(worker)
          .digest("hex")
          .slice(0, 16);

        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: worker.replace("__VERSION__", version),
        });
      },
    },
  };
}

export default defineConfig({
  plugins: [offlineShell(), tanstackRouter({ target: "solid" }), solid()],
});
