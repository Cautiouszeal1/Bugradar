#!/usr/bin/env node
// BugRadar test fixture website. Every page is labelled as a test fixture.
// Serves tests/fixtures/site plus a few dynamic routes (redirects, slow and
// failing endpoints). A second "secret" server stands in for an internal
// service: the scanner must never reach it.
//
//   npm run fixtures            # http://127.0.0.1:4010
//   FIXTURE_PORT=4020 npm run fixtures
//
// To verify the fixture in the dashboard, paste its token into
// tests/fixtures/.verification-token (or set FIXTURE_VERIFICATION_TOKEN).

import { readFile } from "node:fs/promises";
import http from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const fixturesDir = dirname(fileURLToPath(import.meta.url));
const siteDir = join(fixturesDir, "site");
// Local development only: the domain-verification token for this fixture,
// from FIXTURE_VERIFICATION_TOKEN or the git-ignored file below (read on each
// request, so no restart is needed after pasting a new token).
const tokenFile = join(fixturesDir, ".verification-token");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

// 1×1 transparent PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server.address().port));
  });
}

/** Starts the fixture site and the secret server. */
export async function startFixtureServer({ port = 0, host = "127.0.0.1" } = {}) {
  const secretHits = [];
  const stateChangingHits = [];
  const secret = http.createServer((req, res) => {
    secretHits.push(req.url);
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("internal secret");
  });
  const secretPort = await listen(secret, 0, host);
  const secretOrigin = `http://${host}:${secretPort}`;

  const site = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    const path = url.pathname;
    try {
      if (path === "/favicon.ico") return res.writeHead(204).end();
      if (path === "/redirect-loop")
        return res.writeHead(302, { location: "/redirect-loop-b" }).end();
      if (path === "/redirect-loop-b")
        return res.writeHead(302, { location: "/redirect-loop" }).end();
      if (path === "/redirect-private")
        return res.writeHead(302, { location: `${secretOrigin}/admin` }).end();
      if (path === "/api/fails") {
        res.writeHead(500, { "content-type": "application/json" });
        return res.end('{"error":"fixture failure"}');
      }
      if (path === "/api/data") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end('{"ok":true}');
      }
      if (path === "/slow.js") {
        await new Promise((r) => setTimeout(r, 4_000));
        res.writeHead(200, { "content-type": TYPES[".js"] });
        return res.end("window.__slowLoaded = true;");
      }
      if (path === "/img/ok.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(PNG);
      }
      if (path === "/bugradar-verification.html") {
        const token = (
          process.env.FIXTURE_VERIFICATION_TOKEN ||
          (await readFile(tokenFile, "utf8").catch(() => ""))
        ).trim();
        if (/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
          res.writeHead(200, { "content-type": TYPES[".html"] });
          return res.end(token);
        }
      }
      if (path === "/logout") {
        stateChangingHits.push(req.method);
        res.writeHead(500, { "content-type": "text/plain" });
        return res.end("The scanner must never visit this state-changing link.");
      }

      let file = normalize(join(siteDir, path.endsWith("/") ? `${path}index.html` : path));
      if (!file.startsWith(siteDir)) return res.writeHead(400).end();
      if (!extname(file)) file += ".html";
      let body = await readFile(file);
      const type = TYPES[extname(file)] ?? "application/octet-stream";
      if (type.startsWith("text/html"))
        body = Buffer.from(body.toString("utf8").replaceAll("{{SECRET_ORIGIN}}", secretOrigin));
      res.writeHead(200, { "content-type": type });
      res.end(body);
    } catch {
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      res.end('<!doctype html><html lang="en"><title>Not found</title><h1>Not found</h1></html>');
    }
  });
  const sitePort = await listen(site, port, host);

  return {
    url: `http://${host}:${sitePort}`,
    port: sitePort,
    secretOrigin,
    secretHits,
    stateChangingHits,
    async close() {
      site.closeAllConnections?.();
      secret.closeAllConnections?.();
      await Promise.all([new Promise((r) => site.close(r)), new Promise((r) => secret.close(r))]);
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.FIXTURE_PORT ?? 4010);
  const server = await startFixtureServer({ port });
  console.log(`BugRadar fixture site: ${server.url}/  (internal stand-in: ${server.secretOrigin})`);
  console.log("Press Ctrl+C to stop.");
}
