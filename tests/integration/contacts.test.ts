// Contact discovery against a throwaway local site. Run with: npm run test:integration
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { discoverContacts } from "@bugradar/shared/server";

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

const html = (body: string) =>
  `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
const future = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();

function site(routes: Record<string, { status?: number; type?: string; body: string }>): Handler {
  return (req, res) => {
    hits.push(req.url ?? "");
    const route = routes[(req.url ?? "/").split("?")[0]!];
    if (!route) {
      res.writeHead(404, { "content-type": "text/html" }).end(html("Not found"));
      return;
    }
    res
      .writeHead(route.status ?? 200, { "content-type": route.type ?? "text/html; charset=utf-8" })
      .end(route.body);
  };
}

let hits: string[] = [];
let server: Server;
let handler: Handler = () => undefined;
let origin = "";

beforeAll(async () => {
  server = createServer((req, res) => handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const options = () => ({
  policy: { allowedPorts: [Number(new URL(origin).port)], allowLoopback: true },
  respectRobots: true,
});

describe("discoverContacts", () => {
  it("reads security.txt and the contact pages a homepage links to", async () => {
    hits = [];
    handler = site({
      "/.well-known/security.txt": {
        type: "text/plain; charset=utf-8",
        body: `Contact: mailto:security@example.com\nContact: https://example.com/report\nPolicy: https://example.com/disclosure\nExpires: ${future}\n`,
      },
      "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /help\n" },
      "/": {
        body: html(`
          <a href="/contact">Contact</a>
          <a href="/help">Help</a>
          <a href="/support">Support</a>
          <a href="/vulnerability-disclosure">Vulnerability disclosure</a>
          <a href="http://other.example.net/contact">Contact elsewhere</a>`),
      },
      "/contact": { body: html('<a href="mailto:jane@example.com">Jane</a>') },
      "/support": { status: 500, body: html("Error") },
      "/vulnerability-disclosure": { body: html("Policy") },
    });

    const result = await discoverContacts({ origin, hostname: "127.0.0.1" }, options());
    const summary = result.contacts.map(
      (c) =>
        `${c.contactType} ${c.valueKind} ${c.value} ${c.verificationState} ${c.intendedForSecurity}`,
    );

    expect(summary).toEqual([
      // Served over plain HTTP here, so RFC 9116 says these can't count as valid.
      "security_txt_contact email security@example.com unverified true",
      "security_txt_contact url https://example.com/report unverified true",
      "security_policy url https://example.com/disclosure unverified true",
      `contact_page url ${origin}/contact valid false`,
      `security_policy url ${origin}/vulnerability-disclosure valid true`,
    ]);
    // robots.txt disallows /help, so it was never requested.
    expect(hits).not.toContain("/help");
    // The out-of-scope link was not followed and the failing page wasn't saved.
    expect(result.notes.some((n) => n.includes("/support returned HTTP 500"))).toBe(true);
    expect(result.notes.some((n) => n.includes("robots.txt disallows"))).toBe(true);
  });

  it("ignores an HTML soft-404 at the security.txt location and skips robots when told to", async () => {
    hits = [];
    handler = site({
      "/.well-known/security.txt": { body: html("Contact: mailto:fake@example.com") },
      "/security.txt": { type: "text/html", body: html("Contact: mailto:fake@example.com") },
      "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /\n" },
      "/": { body: html('<a href="/contact-us">Contact us</a>') },
      "/contact-us": { body: html("Form") },
    });

    const blocked = await discoverContacts({ origin, hostname: "127.0.0.1" }, options());
    expect(blocked.contacts).toEqual([]);
    expect(
      blocked.notes.some((n) => n.includes("robots.txt asks crawlers not to read the homepage")),
    ).toBe(true);
    expect(hits).not.toContain("/");

    const allowed = await discoverContacts(
      { origin, hostname: "127.0.0.1" },
      { ...options(), respectRobots: false },
    );
    expect(allowed.contacts.map((c) => c.value)).toEqual([`${origin}/contact-us`]);
  });

  it("refuses private addresses unless the policy allows them", async () => {
    handler = site({ "/": { body: html("hi") } });
    const result = await discoverContacts(
      { origin, hostname: "127.0.0.1" },
      { policy: { allowedPorts: [80, 443] }, respectRobots: true },
    );
    expect(result.contacts).toEqual([]);
    expect(result.notes.some((n) => /blocked|won't connect/i.test(n))).toBe(true);
  });
});
