import { describe, expect, it } from "vitest";

import { checkPublicHostname, isLoopbackHostname } from "../src/net/hostname";
import {
  displayUrl,
  isDownloadUrl,
  isInScope,
  isProbablyHtmlUrl,
  isStateChangingUrl,
  normalizeUrl,
  parseWebsiteInput,
  urlPathKey,
} from "../src/utils/url";

describe("normalizeUrl", () => {
  it("strips fragments, credentials and tracking parameters, and sorts the rest", () => {
    expect(normalizeUrl("https://User:pw@Example.COM:443/a?b=2&utm_source=x&a=1#top")).toBe(
      "https://example.com/a?a=1&b=2",
    );
  });
  it("resolves relative links against a base", () => {
    expect(normalizeUrl("../x?gclid=1", "https://example.com/a/b/c")).toBe(
      "https://example.com/a/x",
    );
  });
  it("rejects non-http schemes", () => {
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("mailto:a@example.com")).toBeNull();
    expect(normalizeUrl("file:///etc/passwd")).toBeNull();
  });
  it("normalizes numeric host tricks to the canonical IP", () => {
    expect(normalizeUrl("http://2130706433/")).toBe("http://127.0.0.1/");
    expect(normalizeUrl("http://0x7f.1/")).toBe("http://127.0.0.1/");
  });
});

describe("crawl helpers", () => {
  it("keys query variants by path", () => {
    expect(urlPathKey("https://example.com/p?a=1")).toBe("https://example.com/p");
  });
  it("classifies non-HTML and download URLs", () => {
    expect(isProbablyHtmlUrl("https://example.com/report.pdf")).toBe(false);
    expect(isProbablyHtmlUrl("https://example.com/about")).toBe(true);
    expect(isDownloadUrl("https://example.com/files/guide.PDF")).toBe(true);
    expect(isDownloadUrl("https://example.com/logo.png")).toBe(false);
  });
  it("flags state-changing links", () => {
    expect(isStateChangingUrl("https://example.com/logout")).toBe(true);
    expect(isStateChangingUrl("https://example.com/account/delete")).toBe(true);
    expect(isStateChangingUrl("https://example.com/?action=delete&id=4")).toBe(true);
    expect(isStateChangingUrl("https://example.com/unsubscribe?u=1")).toBe(true);
    expect(isStateChangingUrl("https://example.com/logout.php")).toBe(true);
    expect(isStateChangingUrl("https://example.com/settings/delete-account")).toBe(true);
    expect(isStateChangingUrl("https://example.com/blog/how-to-remove-stains")).toBe(false);
    expect(isStateChangingUrl("https://example.com/docs/deleting-records")).toBe(false);
    expect(isStateChangingUrl("https://example.com/pricing")).toBe(false);
  });
  it("treats www and apex as the same site, nothing else", () => {
    expect(isInScope("https://www.example.com/a", "example.com")).toBe(true);
    expect(isInScope("https://example.com/a", "www.example.com")).toBe(true);
    expect(isInScope("https://api.example.com/a", "example.com")).toBe(false);
    expect(isInScope("https://example.com.evil.net/", "example.com")).toBe(false);
  });
  it("shortens long URLs for display", () => {
    expect(displayUrl("https://example.com/")).toBe("example.com");
    expect(displayUrl(`https://example.com/${"a".repeat(200)}`, 20)).toHaveLength(19);
  });
});

describe("parseWebsiteInput", () => {
  it("adds https and keeps only the origin", () => {
    expect(parseWebsiteInput("Example.com/pricing?x=1")).toMatchObject({
      ok: true,
      origin: "https://example.com",
      hostname: "example.com",
      scheme: "https",
      port: null,
    });
  });
  it("keeps explicit http and ports", () => {
    expect(parseWebsiteInput("http://example.com:8080")).toMatchObject({
      ok: true,
      port: 8080,
      scheme: "http",
    });
  });
  it("rejects other protocols and credentials", () => {
    expect(parseWebsiteInput("ftp://example.com")).toMatchObject({
      ok: false,
      code: "UNSUPPORTED_PROTOCOL",
    });
    expect(parseWebsiteInput("https://user:pass@example.com")).toMatchObject({
      ok: false,
      code: "CREDENTIALS_NOT_ALLOWED",
    });
    expect(parseWebsiteInput("   ")).toMatchObject({ ok: false, code: "INVALID_URL" });
  });
});

describe("checkPublicHostname", () => {
  it("accepts ordinary public domains", () => {
    expect(checkPublicHostname("example.com").ok).toBe(true);
    expect(checkPublicHostname("shop.example.co.uk").ok).toBe(true);
    expect(checkPublicHostname("my-site.dev").ok).toBe(true);
    expect(checkPublicHostname("xn--bcher-kva.example").ok).toBe(false); // .example is reserved
    expect(checkPublicHostname("xn--bcher-kva.com").ok).toBe(true);
  });
  it("rejects IP literals, single labels and internal suffixes", () => {
    expect(checkPublicHostname("127.0.0.1")).toMatchObject({
      ok: false,
      code: "IP_LITERAL_NOT_ALLOWED",
    });
    expect(checkPublicHostname("[::1]")).toMatchObject({
      ok: false,
      code: "IP_LITERAL_NOT_ALLOWED",
    });
    expect(checkPublicHostname("intranet")).toMatchObject({ ok: false, code: "INTERNAL_HOSTNAME" });
    expect(checkPublicHostname("localhost")).toMatchObject({ ok: false });
    expect(checkPublicHostname("printer.local")).toMatchObject({
      ok: false,
      code: "INTERNAL_HOSTNAME",
    });
    expect(checkPublicHostname("metadata.google.internal")).toMatchObject({ ok: false });
    expect(checkPublicHostname("router.home.arpa")).toMatchObject({ ok: false });
    expect(checkPublicHostname("example.com.")).toMatchObject({ ok: false });
    expect(checkPublicHostname("bad_label.com")).toMatchObject({
      ok: false,
      code: "INVALID_HOSTNAME",
    });
    expect(checkPublicHostname("example.123")).toMatchObject({ ok: false });
  });
  it("recognizes loopback names", () => {
    expect(isLoopbackHostname("localhost")).toBe(true);
    expect(isLoopbackHostname("app.localhost")).toBe(true);
    expect(isLoopbackHostname("127.0.0.2")).toBe(true);
    expect(isLoopbackHostname("[::1]")).toBe(true);
    expect(isLoopbackHostname("example.com")).toBe(false);
  });
});
