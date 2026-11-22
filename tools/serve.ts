// Copyright (C) 2026 Vittorio Candolo
// SPDX-License-Identifier: GPL-3.0-or-later
// The built game, served for the browser tools (e2e.ts, look.ts, crossing.ts, phone.ts): `dist/` on a free port of
// localhost, as GitHub Pages would serve it, and nothing outside it.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".css": "text/css; charset=utf-8",
};

export type Served = { address: string; close(): void };

/** Serves `dir` (by default `dist/`), its index at `/`, and answers 404 for anything not inside it. */
export function serve(dir = "dist"): Promise<Served> {
  const root = path.resolve(dir);
  const server = http.createServer((request, response) => {
    let asked: string;
    try {
      asked = decodeURIComponent((request.url ?? "/").split("?")[0] ?? "/");
    } catch {
      response.writeHead(400).end(); // a malformed escape: refused, and the server goes on
      return;
    }
    // a NUL cannot be in a file's name, and would make the file system throw
    if (asked.includes("\0")) {
      response.writeHead(404).end();
      return;
    }
    const file = path.resolve(root, `.${asked.endsWith("/") ? `${asked}index.html` : asked}`);
    // only what is inside the directory is served: not a path that climbs out of it (`..`), nor the directory itself
    if (!file.startsWith(root + path.sep)) {
      response.writeHead(404).end();
      return;
    }
    fs.readFile(file, (error, data) => {
      if (error) response.writeHead(404).end();
      else
        response
          .writeHead(200, {
            "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
          })
          .end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      resolve({
        address: `http://127.0.0.1:${port}/`,
        close: () => {
          server.close();
        },
      });
    });
  });
}
