import http from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  EgressBlockedError,
  pinnedLookup,
  resolveAllowedAddresses,
  safeFetch,
  SafeFetchError,
} from "../src/net/safe-fetch";

let server: http.Server;
let port = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/ok") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("hello");
    } else if (url.pathname === "/loop-a") {
      res.writeHead(302, { location: "/loop-b" });
      res.end();
    } else if (url.pathname === "/loop-b") {
      res.writeHead(302, { location: "/loop-a" });
      res.end();
    } else if (url.pathname === "/to-metadata") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
    } else if (url.pathname === "/to-other-host") {
      res.writeHead(301, { location: `http://localhost:${port}/ok` });
      res.end();
    } else if (url.pathname === "/big") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("x".repeat(50_000));
    } else {
      res.writeHead(404);
      res.end("missing");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const devPolicy = () => ({ allowedPorts: [port], allowLoopback: true });

describe("destination policy", () => {
  it("blocks loopback, private and metadata targets under the default policy", async () => {
    for (const url of [
      "http://127.0.0.1/",
      "http://localhost/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://10.0.0.5/",
      "http://2130706433/",
    ]) {
      await expect(safeFetch(url)).rejects.toBeInstanceOf(EgressBlockedError);
    }
  });

  it("blocks ports outside the allowlist", async () => {
    await expect(
      resolveAllowedAddresses("example.com", 22, { allowedPorts: [80, 443] }),
    ).rejects.toThrow(/port 22 is not allowed/);
  });

  it("blocks non-http schemes and credentials", async () => {
    await expect(safeFetch("file:///etc/passwd")).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(safeFetch("http://user:pw@example.com/")).rejects.toBeInstanceOf(
      EgressBlockedError,
    );
  });

  it("still blocks metadata when loopback is allowed for development", async () => {
    await expect(
      resolveAllowedAddresses("169.254.169.254", 80, { allowedPorts: [80], allowLoopback: true }),
    ).rejects.toBeInstanceOf(EgressBlockedError);
  });
});

describe("safeFetch against a local server (dev policy)", () => {
  it("fetches and reports the remote address", async () => {
    const res = await safeFetch(`http://127.0.0.1:${port}/ok`, { policy: devPolicy() });
    expect(res.status).toBe(200);
    expect(res.body.toString()).toBe("hello");
    expect(res.remoteAddress).toBe("127.0.0.1");
  });

  it("detects redirect loops", async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${port}/loop-a`, { policy: devPolicy() }),
    ).rejects.toMatchObject({
      code: "REDIRECT_LOOP",
    });
  });

  it("revalidates every redirect hop", async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${port}/to-metadata`, { policy: devPolicy() }),
    ).rejects.toBeInstanceOf(EgressBlockedError);
  });

  it("can refuse cross-host redirects", async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${port}/to-other-host`, {
        policy: devPolicy(),
        allowRedirect: (from, to) => from.hostname === to.hostname,
      }),
    ).rejects.toMatchObject({ code: "REDIRECT_OUT_OF_SCOPE" });
  });

  it("truncates large bodies", async () => {
    const res = await safeFetch(`http://127.0.0.1:${port}/big`, {
      policy: devPolicy(),
      maxBytes: 1000,
    });
    expect(res.truncated).toBe(true);
    expect(res.body.length).toBe(1000);
  });

  it("surfaces 404s as responses, not errors", async () => {
    const res = await safeFetch(`http://127.0.0.1:${port}/nope`, { policy: devPolicy() });
    expect(res.status).toBe(404);
  });

  it("times out", async () => {
    const slow = http.createServer(() => {
      /* never respond */
    });
    await new Promise<void>((resolve) => slow.listen(0, "127.0.0.1", resolve));
    const slowPort = (slow.address() as AddressInfo).port;
    await expect(
      safeFetch(`http://127.0.0.1:${slowPort}/`, {
        policy: { allowedPorts: [slowPort], allowLoopback: true },
        timeoutMs: 300,
      }),
    ).rejects.toBeInstanceOf(SafeFetchError);
    slow.closeAllConnections();
    await new Promise<void>((resolve) => slow.close(() => resolve()));
  });
});

describe("pinnedLookup", () => {
  it("only ever returns the validated addresses", async () => {
    const lookup = pinnedLookup([{ address: "93.184.215.14", family: 4 }]);
    const single = await new Promise<unknown[]>((resolve) =>
      (lookup as unknown as (h: string, o: object, cb: (...a: unknown[]) => void) => void)(
        "evil.example",
        {},
        (...args) => resolve(args),
      ),
    );
    expect(single).toEqual([null, "93.184.215.14", 4]);
    const all = await new Promise<unknown[]>((resolve) =>
      (lookup as unknown as (h: string, o: object, cb: (...a: unknown[]) => void) => void)(
        "evil.example",
        { all: true },
        (...args) => resolve(args),
      ),
    );
    expect(all).toEqual([null, [{ address: "93.184.215.14", family: 4 }]]);
  });
});

describe("safeFetch POST", () => {
  it("sends a JSON body and repeats it on a 307 redirect", async () => {
    const received: Array<{ method: string; url: string; body: string }> = [];
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        received.push({ method: req.method ?? "", url: req.url ?? "", body });
        if (req.url === "/old") return res.writeHead(307, { location: "/new" }).end();
        res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    try {
      const response = await safeFetch(`http://127.0.0.1:${port}/old`, {
        method: "POST",
        body: '{"q":1}',
        headers: { "content-type": "application/json" },
        policy: { allowedPorts: [port], allowLoopback: true },
      });
      expect(response.status).toBe(200);
      expect(received).toEqual([
        { method: "POST", url: "/old", body: '{"q":1}' },
        { method: "POST", url: "/new", body: '{"q":1}' },
      ]);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
