import { describe, expect, it } from "vitest";

import { labScore, logNormalScore } from "../src/detectors/performance";
import { analyzeCsp, parseSetCookie, securityFindings } from "../src/detectors/security";
import { parseSitemap, seoFindings } from "../src/detectors/seo";

const NOW = new Date("2026-12-23T12:00:00Z");
const labels = { browser: "Chromium 140", viewport: "1440x900" };

const httpsSite = {
  startUrl: "https://shop.example/",
  isLoopback: false,
  certificate: { validTo: "2027-06-01T00:00:00.000Z", issuer: "Let's Encrypt" },
  httpVariant: { redirectsToHttps: true, status: 301 },
  securityTxt: { status: "valid" as const, url: "https://shop.example/.well-known/security.txt" },
  ...labels,
};
const hardened = [
  { name: "strict-transport-security", value: "max-age=31536000; includeSubDomains" },
  { name: "content-security-policy", value: "default-src 'self'; frame-ancestors 'none'" },
  { name: "x-content-type-options", value: "nosniff" },
  { name: "referrer-policy", value: "strict-origin-when-cross-origin" },
  { name: "permissions-policy", value: "camera=()" },
];
const page = (headerList = hardened, url = "https://shop.example/") => ({
  url,
  isHttps: true,
  headerList,
});

describe("security header analysis", () => {
  it("passes a hardened HTTPS site", () => {
    const { findings, summary } = securityFindings(httpsSite, [page()], [], NOW);
    expect(findings).toEqual([]);
    expect(summary.checks.every((c) => c.state === "pass" || c.state === "n/a")).toBe(true);
    expect(summary.certificate).toMatchObject({ daysLeft: 159, issuer: "Let's Encrypt" });
  });

  it("aggregates a missing header across pages into one site-wide finding", () => {
    const withoutHsts = hardened.filter((h) => h.name !== "strict-transport-security");
    const { findings } = securityFindings(
      httpsSite,
      [page(withoutHsts), page(withoutHsts, "https://shop.example/about")],
      [],
      NOW,
    );
    expect(findings.map((f) => f.detector)).toEqual(["security-header-hsts"]);
    expect(findings[0]!.description).toContain("all 2 pages tested");
    expect(findings[0]!.severity).toBe("low");
    // Site-wide: the fingerprint doesn't depend on which page showed it first.
    const again = securityFindings(
      httpsSite,
      [page(withoutHsts, "https://shop.example/about")],
      [],
      NOW,
    );
    expect(again.findings[0]!.fingerprint).toBe(findings[0]!.fingerprint);
  });

  it("rates transport problems by how much they expose", () => {
    const expiring = securityFindings(
      {
        ...httpsSite,
        certificate: { validTo: "2026-12-27T00:00:00.000Z" },
        httpVariant: { redirectsToHttps: false, status: 200 },
      },
      [page()],
      [],
      NOW,
    );
    const byDetector = Object.fromEntries(expiring.findings.map((f) => [f.detector, f.severity]));
    expect(byDetector["tls-certificate-expiring"]).toBe("high");
    expect(byDetector["http-not-redirected"]).toBe("low"); // HSTS already covers returning visitors

    const plain = securityFindings(
      { ...httpsSite, startUrl: "http://shop.example/" },
      [{ ...page(), isHttps: false }],
      [],
      NOW,
    );
    expect(plain.findings.find((f) => f.detector === "https-missing")?.severity).toBe("medium");
    expect(plain.summary.https).toBe(false);
  });

  it("checks cookie flags without recording values", () => {
    const cookies = [
      ...hardened,
      { name: "set-cookie", value: "sessionid=SECRET123; Path=/; HttpOnly; SameSite=Lax" },
      { name: "set-cookie", value: "csrftoken=TOKEN456; Path=/; Secure; SameSite=Strict" },
      { name: "set-cookie", value: "tracker=v1; Path=/; Secure; SameSite=None" },
    ];
    const { findings } = securityFindings(httpsSite, [page(cookies)], [], NOW);
    const secure = findings.find((f) => f.detector === "insecure-cookie-secure")!;
    expect(secure.severity).toBe("medium"); // a session cookie travels over http://
    expect(secure.description).toContain("sessionid");
    expect(findings.find((f) => f.detector === "insecure-cookie-httponly")).toBeUndefined(); // csrf cookies are meant to be readable
    expect(JSON.stringify(findings)).not.toMatch(/SECRET123|TOKEN456/);
  });

  it("reports active mixed content above passive", () => {
    const { findings } = securityFindings(
      httpsSite,
      [page()],
      [
        {
          url: "https://shop.example/a",
          active: [{ tag: "script", url: "http://cdn.example/x.js" }],
          passive: [],
        },
        {
          url: "https://shop.example/b",
          active: [],
          passive: [{ tag: "img", url: "http://cdn.example/x.png" }],
        },
      ],
      NOW,
    );
    expect(findings.filter((f) => f.detector === "mixed-content").map((f) => f.severity)).toEqual([
      "medium",
      "low",
    ]);
  });

  it("parses CSP weaknesses and cookies", () => {
    expect(analyzeCsp(["script-src 'self' 'unsafe-inline' https:"], []).weaknesses).toEqual([
      "allows inline scripts ('unsafe-inline')",
      "allows scripts from any source",
    ]);
    // A nonce makes 'unsafe-inline' a fallback for old browsers, not a weakness.
    expect(
      analyzeCsp(["script-src 'nonce-abc' 'unsafe-inline' 'strict-dynamic'"], []).weaknesses,
    ).toEqual([]);
    expect(analyzeCsp([], ["default-src 'self'"])).toMatchObject({
      present: false,
      reportOnly: true,
    });
    expect(parseSetCookie("a=b; Secure; HttpOnly; SameSite=None")).toEqual({
      name: "a",
      secure: true,
      httpOnly: true,
      sameSite: "none",
    });
  });
});

describe("lab performance score", () => {
  it("follows the log-normal curve: good threshold ≈ 0.9, poor threshold ≈ 0.5", () => {
    expect(logNormalScore(2500, { p10: 2500, median: 4000 })).toBeCloseTo(0.9, 2);
    expect(logNormalScore(4000, { p10: 2500, median: 4000 })).toBeCloseTo(0.5, 2);
    expect(logNormalScore(20_000, { p10: 2500, median: 4000 })).toBeLessThan(0.05);
  });

  it("weights the measured metrics and needs at least half of the weight", () => {
    expect(labScore({ fcpMs: 500, lcpMs: 800, tbtMs: 0, cls: 0 })).toBe(100);
    expect(labScore({ fcpMs: 3000, lcpMs: 4000, tbtMs: 600, cls: 0.25 })).toBe(50);
    expect(labScore({ fcpMs: 500, lcpMs: null, tbtMs: null, cls: null })).toBeNull();
  });
});

describe("sitemaps and SEO", () => {
  it("reads urlsets, indexes, CDATA and entities", () => {
    expect(
      parseSitemap(
        `<?xml version="1.0"?><urlset><url><loc> https://a.example/x?a=1&amp;b=2 </loc></url><url><loc><![CDATA[https://a.example/y]]></loc></url></urlset>`,
      ),
    ).toEqual({ kind: "urlset", locs: ["https://a.example/x?a=1&b=2", "https://a.example/y"] });
    expect(
      parseSitemap(
        "<sitemapindex><sitemap><loc>https://a.example/s1.xml</loc></sitemap></sitemapindex>",
      ).kind,
    ).toBe("index");
    expect(parseSitemap("<html><body>404</body></html>")).toEqual({ kind: "invalid", locs: [] });
  });

  it("keys duplicate titles by the title, so a fix verification can reproduce them", () => {
    const probe = (title: string) => ({
      title,
      description: "A description that is long enough to count as a real description for search.",
      canonicals: [],
      robots: null,
      viewport: "width=device-width",
      h1Count: 1,
      lang: "en",
      ogTitle: true,
      ogImage: true,
      jsonLd: 0,
      jsonLdErrors: [],
    });
    const ctx = {
      startUrl: "https://a.example/",
      verifiedHost: "a.example",
      robotsTxt: "ok" as const,
      sitemap: { status: "ok" as const },
      brokenCanonicals: new Map<string, string>(),
      ...labels,
    };
    const full = seoFindings(ctx, [
      { url: "https://a.example/", isStartPage: true, probe: probe("Same title for both pages") },
      { url: "https://a.example/b", isStartPage: false, probe: probe("Same title for both pages") },
      { url: "https://a.example/c", isStartPage: false, probe: probe("Same title for both pages") },
    ]);
    const partial = seoFindings(ctx, [
      { url: "https://a.example/", isStartPage: true, probe: probe("Same title for both pages") },
      { url: "https://a.example/c", isStartPage: false, probe: probe("Same title for both pages") },
    ]);
    const fp = (r: typeof full) =>
      r.findings.find((f) => f.detector === "seo-duplicate-title")!.fingerprint;
    expect(fp(partial)).toBe(fp(full));
  });
});
