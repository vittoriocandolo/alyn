// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineConfig } from "vite-plus";
import { playwright } from "vite-plus/test/browser-playwright";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

/**
 * The offline worker (docs/tech.md §9): written with the build, it keeps exactly this build's files, under a name made
 * from them all (the bundle and `public/`), so that a new build replaces the old one whole. A new worker waits until no
 * page runs the old code: taking over an open page would leave it asking for files the old cache no longer has. The
 * page registers it (src/main.ts).
 */
const offline = {
  name: "alyn-offline",
  apply: "build" as const,
  generateBundle(
    this: { emitFile(file: { type: "asset"; fileName: string; source: string }): void },
    _: unknown,
    bundle: Record<string, { fileName: string; type: string; code?: string; source?: unknown }>,
  ) {
    const built = Object.values(bundle)
      .map((b) => b.fileName)
      .filter((f) => f !== "index.html");
    const kept = readdirSync("public", { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => `${e.parentPath.slice("public".length + 1)}/${e.name}`.replace(/^\//, ""));
    // the picture a shared link shows is never needed to play: it is left to whatever shows the link
    const files = ["./", ...built, ...kept.filter((f) => f !== "preview.png")].sort();
    const hash = createHash("sha256");
    for (const b of Object.values(bundle)) {
      const body = b.code ?? b.source;
      hash.update(b.fileName).update(typeof body === "string" || body instanceof Uint8Array ? body : "");
    }
    for (const file of kept) hash.update(file).update(readFileSync(`public/${file}`));
    const name = `alyn-${hash.digest("hex").slice(0, 12)}`;
    this.emitFile({
      type: "asset",
      fileName: "sw.js",
      source: `// Written by the build (vite.config.ts): this build's files, kept for playing offline.
const CACHE = ${JSON.stringify(name)};
const FILES = ${JSON.stringify(files)};
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("alyn-") && k !== CACHE).map((k) => caches.delete(k)))),
  );
});
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== location.origin) return;
  // the page itself, at any address (?still): this build's page; everything else by its own name
  const key = r.mode === "navigate" ? "./" : r;
  e.respondWith(caches.match(key, { ignoreSearch: r.mode === "navigate" }).then((hit) => hit ?? fetch(r)));
});
`,
    });
  },
};

/**
 * The page's Content Security Policy, written into the built page (GitHub Pages sends no headers): the game loads
 * nothing but its own files, and the one inline style is allowed by its hash alone. Not in development, whose server
 * needs inline scripts and a socket of its own.
 */
const policy = {
  name: "alyn-policy",
  apply: "build" as const,
  transformIndexHtml(html: string): string {
    const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(
      (m) =>
        `'sha256-${createHash("sha256")
          .update(m[1] ?? "")
          .digest("base64")}'`,
    );
    const csp = [
      "default-src 'none'",
      "script-src 'self'",
      "worker-src 'self'",
      `style-src ${styles.join(" ") || "'none'"}`,
      "img-src 'self'",
      "manifest-src 'self'",
      "connect-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join("; ");
    return html.replace(
      '<meta charset="UTF-8" />',
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
    );
  },
};

// The one config for every tool: build, format, lint, types, tests (docs/tech.md).
export default defineConfig({
  // every address the page uses is relative, so that it plays wherever it is put: at a domain's root or under a path
  base: "./",
  plugins: [offline, policy],
  fmt: {
    printWidth: 120, // as the other repositories' code
    // Markdown is mdformat's (`pnpm run markdown`), as in the other repositories; the game's data and the reference
    // fixtures keep their own layout
    ignorePatterns: ["**/*.md", "data/**", "reference/**"],
  },
  lint: {
    ignorePatterns: ["dist/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    plugins: ["eslint", "typescript", "unicorn", "oxc", "import"],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-non-null-assertion": "error",
      "import/no-default-export": "error",
      "no-console": "error",
      "import/extensions": ["error", "always", { ignorePackages: true }],
    },
    overrides: [
      { files: ["vite.config.ts"], rules: { "import/no-default-export": "off" } },
      { files: ["sim/**", "tools/**"], rules: { "no-console": "off" } },
    ],
    options: { typeAware: true, typeCheck: true },
  },
  test: {
    // Measured over the Node tests and the browser tests in Chromium (V8's coverage is Chromium's), by `pnpm run
    // verify`. The thresholds are what was measured when they were last raised (21 November 2026): they may rise, never
    // fall. What no test here reaches is the page itself (main.ts, app.ts), which the whole runs of tools/e2e.ts play
    // in CI, and the paint worker's own thread.
    coverage: {
      provider: "v8",
      include: ["src/**"],
      reporter: ["text-summary"],
      thresholds: { statements: 81, branches: 70, functions: 81, lines: 83 },
    },
    // Two projects (docs/tech.md §11): everything that can run in Node, and the rest in real browsers.
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          include: ["tests/**/*.test.ts"],
          exclude: ["tests/**/*.browser.test.ts"],
          environment: "node",
        },
      },
      {
        extends: true,
        test: {
          name: "browser",
          include: ["tests/**/*.browser.test.ts"],
          // On CI (a fresh machine, few cores, drawing in software): one file at a time, and a test that ran out of
          // time once is given a second try. A first run here, before Vite has prepared its dependencies, did run out.
          ...(process.env["CI"] ? { fileParallelism: false, retry: 1 } : {}),
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            viewport: { width: 1280, height: 800 },
            // Headless Firefox has no WebGL on a machine without a GPU, as CI's are; headed, on the virtual display CI
            // gives it (xvfb-run), it draws in software as Chromium and WebKit do headless.
            instances: [
              { browser: "chromium" },
              { browser: "firefox", headless: !(process.env["CI"] && process.env["DISPLAY"]) },
              { browser: "webkit" },
            ],
          },
        },
      },
    ],
  },
});
