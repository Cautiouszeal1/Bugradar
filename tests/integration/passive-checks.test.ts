// Drives the real scan engine against fixture pages built for the passive
// security-header, performance and SEO checks. Run with: npm run test:integration
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_VIEWPORTS } from "@bugradar/shared";

import type { EngineSettings } from "../../packages/scanner/src/config";
import { runScan } from "../../packages/scanner/src/engine/scan-engine";
import type { ScanOutput, ScanTarget } from "../../packages/scanner/src/engine/types";
// @ts-expect-error -- plain JavaScript fixture server
import { startFixtureServer } from "../fixtures/server.mjs";

interface FixtureServer {
  url: string;
  port: number;
  state: { securityTxt: string | null; sitemap: string | null; sitemapPaths?: string[] };
  close(): Promise<void>;
}

let fx: FixtureServer;
let settings: EngineSettings;

beforeAll(async () => {
  fx = (await startFixtureServer()) as FixtureServer;
  settings = {
    maxPages: 10,
    maxDepth: 3,
    concurrency: 2,
    navigationTimeoutMs: 15_000,
    scanTimeoutMs: 120_000,
    viewports: [DEFAULT_VIEWPORTS[0]!],
    checkExternalLinks: false,
    maxLinkChecks: 50,
    maxRequestsPerPage: 300,
    policy: { allowedPorts: [fx.port], allowLoopback: true },
    chromium: {
      executablePath: process.env.SCANNER_CHROMIUM_EXECUTABLE_PATH || undefined,
      sandbox: typeof process.getuid === "function" ? process.getuid() !== 0 : true,
    },
    infoUrl: "http://127.0.0.1/docs#crawler",
    checks: { security: true, performance: true, seo: true },
    repository: {
      archiveUrl: "http://127.0.0.1:9/{owner}/{repo}.tar.gz",
      rawUrl: "http://127.0.0.1:9/{owner}/{repo}/{path}",
      osvApiUrl: "http://127.0.0.1:9",
      maxArchiveBytes: 5 * 1_048_576,
      timeoutMs: 10_000,
    },
  };
});

beforeEach(() => {
  fx.state.securityTxt = "valid";
  fx.state.sitemap = null;
  delete fx.state.sitemapPaths;
});

afterAll(async () => {
  await fx?.close();
});

function scan(
  path: string,
  target: Partial<ScanTarget> = {},
  engine: Partial<EngineSettings> = {},
): Promise<ScanOutput> {
  return runScan(
    {
      scanId: "passive",
      kind: "full",
      startUrl: `${fx.url}${path}`,
      verifiedHost: "127.0.0.1",
      maxPages: 1,
      respectRobots: true,
      ...target,
    },
    { ...settings, ...engine },
  );
}

const ofCategory = (out: ScanOutput, category: string) =>
  out.findings
    .filter((f) => f.category === category)
    .map((f) => f.detector)
    .sort();
const check = (list: Array<{ id: string; state: string }> | undefined, id: string) =>
  list?.find((c) => c.id === id)?.state;

describe("passive security checks", () => {
  it("reports missing hardening headers, readable session cookies and version headers", async () => {
    const out = await scan("/passive/weak.html");
    expect(ofCategory(out, "security")).toEqual([
      "insecure-cookie-httponly",
      "insecure-cookie-samesite",
      "security-header-clickjacking",
      "security-header-csp",
      "security-header-disclosure",
      "security-header-nosniff",
      "security-header-permissions",
      "security-header-referrer",
    ]);
    const csp = out.findings.find((f) => f.detector === "security-header-csp")!;
    expect(csp.severity).toBe("low");
    expect(csp.description).toMatch(/not a vulnerability on its own/);
    const cookie = out.findings.find((f) => f.detector === "insecure-cookie-httponly")!;
    expect(cookie.description).toContain("session_id");
    expect(JSON.stringify(cookie)).not.toContain("fixture;"); // names only, never values
    expect(
      out.findings.find((f) => f.detector === "security-header-disclosure")!.description,
    ).toMatch(/Express\/4\.18\.2/);
    // Local development address: HTTPS, HSTS and certificate checks don't apply.
    const summary = out.summary.security!;
    expect(check(summary.checks, "https")).toBe("n/a");
    expect(check(summary.checks, "hsts")).toBe("n/a");
    expect(check(summary.checks, "security-txt")).toBe("pass");
    expect(check(summary.checks, "csp")).toBe("fail");
  });

  it("passes a page that sends the recommended headers", async () => {
    const out = await scan("/passive/strong.html");
    expect(ofCategory(out, "security")).toEqual([]);
    const states = Object.fromEntries(out.summary.security!.checks.map((c) => [c.id, c.state]));
    expect(states).toMatchObject({
      csp: "pass",
      clickjacking: "pass",
      nosniff: "pass",
      cookies: "pass",
      "security-txt": "pass",
    });
  });

  it("flags a missing or expired security.txt", async () => {
    fx.state.securityTxt = null;
    const missing = await scan("/passive/strong.html");
    expect(ofCategory(missing, "security")).toEqual(["security-txt-missing"]);
    fx.state.securityTxt = "expired";
    const expired = await scan("/passive/strong.html");
    const finding = expired.findings.find((f) => f.detector === "security-txt-expired");
    expect(finding?.severity).toBe("low");
  });
});

describe("lab performance checks", () => {
  it("measures the page and explains what slows it down", async () => {
    const out = await scan("/passive/heavy.html");
    const detectors = ofCategory(out, "performance");
    for (const detector of [
      "perf-cls",
      "perf-lcp",
      "perf-no-cache",
      "perf-oversized-images",
      "perf-page-weight",
      "perf-render-blocking",
      "perf-tbt",
      "perf-uncompressed-text",
    ])
      expect(detectors).toContain(detector);
    for (const finding of out.findings.filter((f) => f.category === "performance"))
      expect(["likely", "confirmed"]).toContain(finding.confidence);

    const page = out.pages.find((p) => p.url.endsWith("/passive/heavy.html"))!;
    expect(page.metrics).toBeDefined();
    expect(page.metrics!.lcpMs!).toBeGreaterThan(2_500);
    expect(page.metrics!.cls!).toBeGreaterThan(0.1);
    expect(page.metrics!.tbtMs!).toBeGreaterThan(200);
    expect(page.metrics!.bytes!).toBeGreaterThan(2_500_000);
    expect(page.metrics!.score!).toBeLessThan(90);
    const summary = out.summary.performance!;
    expect(summary.pagesMeasured).toBe(1);
    expect(summary.medianLcpMs).toBe(page.metrics!.lcpMs);
    expect(summary.slowestPage?.url).toBe(page.url);
  });

  it("finds no performance problems on a small, fast page", async () => {
    const out = await scan("/passive/strong.html");
    expect(ofCategory(out, "performance")).toEqual([]);
    expect(out.summary.performance!.medianScore!).toBeGreaterThanOrEqual(90);
  });
});

describe("SEO checks", () => {
  it("reports missing and conflicting search tags", async () => {
    const out = await scan("/passive/weak.html");
    expect(ofCategory(out, "seo")).toEqual([
      "seo-canonical-broken",
      "seo-canonical-multiple",
      "seo-description-missing",
      "seo-h1-multiple",
      "seo-noindex",
      "seo-open-graph-missing",
      "seo-sitemap-missing",
      "seo-structured-data-invalid",
      "seo-title-missing",
      "seo-viewport-missing",
    ]);
    expect(out.findings.find((f) => f.detector === "seo-noindex")!.severity).toBe("medium");
    expect(out.findings.find((f) => f.detector === "seo-canonical-broken")!.description).toContain(
      "HTTP 404",
    );
    expect(check(out.summary.seo!.checks, "robots")).toBe("pass");
    expect(check(out.summary.seo!.checks, "sitemap")).toBe("warn");
  });

  it("queues sitemap pages after the homepage's links and finds duplicate titles", async () => {
    fx.state.sitemap = "valid";
    const out = await scan("/passive/dup-a.html", { maxPages: 3 });
    expect(
      out.pages
        .filter((p) => p.tested)
        .map((p) => new URL(p.url).pathname)
        .sort(),
    ).toEqual(["/passive/dup-a.html", "/passive/dup-b.html", "/passive/strong.html"]);
    expect(ofCategory(out, "seo")).toEqual(["seo-duplicate-description", "seo-duplicate-title"]);
    const sitemap = out.summary.seo!.checks.find((c) => c.id === "sitemap")!;
    expect(sitemap).toMatchObject({ state: "pass", detail: "2 URLs" });
  });

  it("reports a sitemap that isn't XML", async () => {
    fx.state.sitemap = "invalid";
    const out = await scan("/passive/strong.html");
    // An undeclared /sitemap.xml that serves an HTML page just means "no sitemap".
    expect(ofCategory(out, "seo")).toEqual(["seo-sitemap-missing"]);
    expect(check(out.summary.seo!.checks, "sitemap")).toBe("warn");
  });
});

describe("fix verification for passive checks", () => {
  it("runs only the check that produced the finding", async () => {
    const stillBroken = await scan("/passive/weak.html", {
      kind: "verification",
      targetUrl: `${fx.url}/passive/weak.html`,
      targetDetector: "seo-title-missing",
      targetFingerprint: (await scan("/passive/weak.html")).findings.find(
        (f) => f.detector === "seo-title-missing",
      )!.fingerprint,
    });
    expect(stillBroken.reproduced).toBe(true);
    expect(ofCategory(stillBroken, "security")).toEqual([]);
    expect(ofCategory(stillBroken, "performance")).toEqual([]);
    expect(stillBroken.summary.seo).toBeUndefined(); // summaries come from full scans only

    const headers = (await scan("/passive/weak.html")).findings.find(
      (f) => f.detector === "security-header-csp",
    )!;
    const fixed = await scan("/passive/strong.html", {
      kind: "verification",
      targetUrl: `${fx.url}/passive/strong.html`,
      targetDetector: "security-header-csp",
      targetFingerprint: headers.fingerprint,
    });
    expect(fixed.reproduced).toBe(false);
  });
});
