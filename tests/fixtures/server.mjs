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
import { deflateSync } from "node:zlib";

import { passivePages } from "./passive-pages.mjs";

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
  ".xml": "application/xml; charset=utf-8",
};

// 1×1 transparent PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** A solid-colour RGB PNG of any size (for page-weight and image-size fixtures). */
function solidPng(width, height, rgb = [40, 90, 160]) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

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
  // Switches for the site-level passive checks (security.txt, sitemap.xml).
  const state = { securityTxt: null, sitemap: null };
  const images = new Map();
  const image = (key, width, height) => {
    if (!images.has(key)) images.set(key, solidPng(width, height));
    return images.get(key);
  };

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
      if (path === "/.well-known/security.txt" && state.securityTxt) {
        const expires = new Date(
          Date.now() + (state.securityTxt === "expired" ? -1 : 1) * 30 * 86_400_000,
        );
        res.writeHead(200, { "content-type": TYPES[".txt"] });
        return res.end(
          `# BugRadar test fixture\nContact: mailto:security@fixture.invalid\nExpires: ${expires.toISOString()}\n`,
        );
      }
      if (path === "/sitemap.xml" && state.sitemap) {
        res.writeHead(200, { "content-type": TYPES[".xml"] });
        if (state.sitemap === "invalid") return res.end("<html><body>Not a sitemap</body></html>");
        const origin = `http://${host}:${sitePort}`;
        return res.end(
          `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${(state.sitemapPaths ?? ["/passive/strong.html", "/passive/dup-b.html"]).map((p) => `<url><loc>${origin}${p}</loc></url>`).join("")}</urlset>`,
        );
      }
      if (path === "/passive/big.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(image("big", 1400, 1000));
      }
      if (path === "/passive/slow-hero.png") {
        await new Promise((r) => setTimeout(r, 2_800));
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(image("hero", 1000, 400));
      }
      if (path === "/passive/small.js") {
        res.writeHead(200, { "content-type": TYPES[".js"] });
        return res.end("window.__fixtureSmall = true;");
      }
      if (path === "/passive/big.js") {
        // ~2.7 MB of uncompressed script comments: page weight + compression fixture.
        res.writeHead(200, { "content-type": TYPES[".js"] });
        return res.end(`${"// BugRadar fixture padding ".padEnd(99, "x")}\n`.repeat(27_000));
      }
      if (path.startsWith("/passive/") && passivePages[path]) {
        const page = passivePages[path];
        res.writeHead(200, { "content-type": TYPES[".html"], ...page.headers });
        return res.end(page.body);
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
    state,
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
