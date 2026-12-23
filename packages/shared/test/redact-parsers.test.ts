import { describe, expect, it } from "vitest";

import { pickSafeHeaders, redactText, redactUrl, redactValue } from "../src/utils/redact";
import { isPathAllowed, parseRobotsTxt } from "../src/utils/robots";
import { classifyContactUri, parseSecurityTxt } from "../src/utils/security-txt";
import { normalizeMessage } from "../src/utils/text";

describe("redaction", () => {
  it("masks sensitive query parameters and credentials in URLs", () => {
    const out = redactUrl(
      "https://u:p@example.com/cb?code=abc&token=xyz&page=2#access_token=secret",
    );
    expect(out).not.toContain("abc");
    expect(out).not.toContain("xyz");
    expect(out).not.toContain("secret");
    expect(out).not.toContain("u:p@");
    expect(out).toContain("page=2");
  });
  it("masks opaque tokens in URL paths but keeps readable slugs", () => {
    expect(redactUrl("https://example.com/reset/aB3dE5fG7hJ9kL1mN3pQ5rS7tU9")).toContain(
      "REDACTED",
    );
    expect(redactUrl("https://example.com/blog/how-to-fix-layout-bugs-2026")).toContain(
      "how-to-fix-layout-bugs-2026",
    );
  });
  it("keeps commit SHAs in GitHub file links (public identifiers)", () => {
    const sha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
    expect(redactUrl(`https://github.com/acme/shop/blob/${sha}/src/app.js#L4`)).toBe(
      `https://github.com/acme/shop/blob/${sha}/src/app.js#L4`,
    );
    // Elsewhere a 40-character hex path segment may still be a token.
    expect(redactUrl(`https://example.com/blob/${sha}/x`)).toContain("REDACTED");
  });
  it("masks JWTs, API keys, bearer tokens, emails and card numbers in text", () => {
    const jwt =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const text = `fail ${jwt} key sk_live_abcdefghijklmnop Bearer abc.def.ghi123 mail jane@example.com card 4111 1111 1111 1111 order 123456789012`;
    const out = redactText(text);
    expect(out).not.toContain(jwt);
    expect(out).toContain("[jwt]");
    expect(out).toContain("[api key]");
    expect(out).toContain("Bearer [redacted]");
    expect(out).toContain("[email]");
    expect(out).toContain("[card number]");
    expect(out).toContain("123456789012"); // fails Luhn, not a card
  });
  it("drops sensitive keys when redacting objects", () => {
    expect(redactValue({ password: "x", nested: { authToken: "y", note: "ok" } })).toEqual({
      password: "[redacted]",
      nested: { authToken: "[redacted]", note: "ok" },
    });
  });
  it("keeps only allowlisted headers", () => {
    expect(
      pickSafeHeaders({
        "Set-Cookie": "a=b",
        Authorization: "x",
        "Content-Type": "text/html",
        Location: "https://e.com/?token=1",
      }),
    ).toEqual({ "content-type": "text/html", location: "https://e.com/?token=REDACTED" });
  });
  it("normalizes messages for grouping", () => {
    expect(normalizeMessage("Error 500 at https://x.com/a?id=9 for 3f2a9c1b0e7d44aa")).toBe(
      "Error <n> at <url> for <hex>",
    );
  });
});

describe("robots.txt", () => {
  const robots = parseRobotsTxt(`
# comment
User-agent: *
Disallow: /private
Allow: /private/public-page
Disallow: /*.json$

User-agent: BugRadarBot
User-agent: OtherBot
Disallow: /no-bugradar
`);
  it("uses the group for our token when present", () => {
    expect(isPathAllowed(robots, "BugRadarBot", "/no-bugradar/x")).toBe(false);
    expect(isPathAllowed(robots, "BugRadarBot", "/private")).toBe(true); // * group not merged
  });
  it("falls back to * with longest-match and Allow on ties", () => {
    expect(isPathAllowed(robots, "SomeBot", "/private/x")).toBe(false);
    expect(isPathAllowed(robots, "SomeBot", "/private/public-page")).toBe(true);
    expect(isPathAllowed(robots, "SomeBot", "/data/file.json")).toBe(false);
    expect(isPathAllowed(robots, "SomeBot", "/data/file.json?x=1")).toBe(true);
    expect(isPathAllowed(robots, "SomeBot", "/robots.txt")).toBe(true);
  });
  it("treats empty Disallow and empty files as allow-all", () => {
    expect(isPathAllowed(parseRobotsTxt("User-agent: *\nDisallow:"), "BugRadarBot", "/x")).toBe(
      true,
    );
    expect(isPathAllowed(parseRobotsTxt(""), "BugRadarBot", "/x")).toBe(true);
  });
});

describe("security.txt", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  it("parses a valid file", () => {
    const result = parseSecurityTxt(
      "Contact: mailto:security@example.com\nContact: https://example.com/report\nExpires: 2027-06-01T00:00:00Z\nPolicy: https://example.com/policy\nPreferred-Languages: en, fr",
      now,
    );
    expect(result.valid).toBe(true);
    expect(result.data.contacts).toHaveLength(2);
    expect(result.data.policies).toEqual(["https://example.com/policy"]);
    expect(result.data.preferredLanguages).toBe("en, fr");
  });
  it("flags expired files and missing fields", () => {
    const expired = parseSecurityTxt(
      "Contact: mailto:a@example.com\nExpires: 2025-01-01T00:00:00Z",
      now,
    );
    expect(expired.valid).toBe(false);
    expect(expired.expired).toBe(true);
    const missing = parseSecurityTxt("Policy: https://example.com/p", now);
    expect(missing.issues).toContain("No Contact field.");
  });
  it("reads PGP-signed files and ignores insecure contact URIs", () => {
    const signed = parseSecurityTxt(
      "-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA256\n\nContact: http://insecure.example.com\nContact: mailto:sec@example.com\nExpires: 2027-01-01T00:00:00Z\n-----BEGIN PGP SIGNATURE-----\nabc\n-----END PGP SIGNATURE-----",
      now,
    );
    expect(signed.data.signed).toBe(true);
    expect(signed.data.contacts).toEqual(["mailto:sec@example.com"]);
  });
  it("classifies contact URIs", () => {
    expect(classifyContactUri("mailto:security@example.com?subject=hi")).toEqual({
      kind: "email",
      value: "security@example.com",
    });
    expect(classifyContactUri("https://example.com/sec")).toEqual({
      kind: "url",
      value: "https://example.com/sec",
    });
    expect(classifyContactUri("ftp://x")).toBeNull();
  });
});

import {
  findVerificationMetaTokens,
  txtRecordsContainToken,
  verificationRecordName,
} from "../src/utils/verification";

describe("domain verification parsing", () => {
  const token = "a".repeat(64);
  it("finds the meta tag regardless of attribute order and quoting", () => {
    expect(
      findVerificationMetaTokens(
        `<head><meta content="${token}" name="bugradar-verification"></head>`,
      ),
    ).toEqual([token]);
    expect(
      findVerificationMetaTokens(`<META NAME='BugRadar-Verification' CONTENT='${token}' />`),
    ).toEqual([token]);
    expect(
      findVerificationMetaTokens(`<meta name=bugradar-verification content=${token}>`),
    ).toEqual([token]);
  });
  it("ignores other meta tags and look-alike attributes", () => {
    expect(findVerificationMetaTokens(`<meta name="description" content="${token}">`)).toEqual([]);
    expect(
      findVerificationMetaTokens(`<meta data-name="bugradar-verification" content="${token}">`),
    ).toEqual([]);
  });
  it("matches TXT records split into chunks", () => {
    expect(txtRecordsContainToken([["bugradar-verification=", token]], token)).toBe(true);
    expect(txtRecordsContainToken([["bugradar-verification=wrong"]], token)).toBe(false);
    expect(verificationRecordName("example.com")).toBe("_bugradar-challenge.example.com");
  });
});
