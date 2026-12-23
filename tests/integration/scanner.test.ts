// Drives the real scan engine (Chromium + egress proxy) against the local
// fixture site. Run with: npm run test:integration
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_VIEWPORTS } from "@bugradar/shared";

import type { EngineSettings } from "../../packages/scanner/src/config";
import { loadAxeSource } from "../../packages/scanner/src/detectors/accessibility";
import { runScan } from "../../packages/scanner/src/engine/scan-engine";
import type { ScanOutput, ScanTarget } from "../../packages/scanner/src/engine/types";
// @ts-expect-error -- plain JavaScript fixture server
import { startFixtureServer } from "../fixtures/server.mjs";

interface FixtureServer {
  url: string;
  port: number;
  secretHits: string[];
  stateChangingHits: string[];
  close(): Promise<void>;
}

const axeAvailable = loadAxeSource() !== null;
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
    viewports: DEFAULT_VIEWPORTS,
    checkExternalLinks: true,
    maxLinkChecks: 50,
    maxRequestsPerPage: 300,
    policy: { allowedPorts: [fx.port], allowLoopback: true },
    chromium: {
      executablePath: process.env.SCANNER_CHROMIUM_EXECUTABLE_PATH || undefined,
      sandbox: typeof process.getuid === "function" ? process.getuid() !== 0 : true,
    },
    infoUrl: "http://127.0.0.1/docs#crawler",
    // The passive checks have their own tests (passive-checks.test.ts); keeping
    // them off here keeps these detector lists exact.
    checks: { security: false, performance: false, seo: false },
    repository: {
      archiveUrl: "http://127.0.0.1:9/{owner}/{repo}.tar.gz",
      rawUrl: "http://127.0.0.1:9/{owner}/{repo}/{path}",
      osvApiUrl: "http://127.0.0.1:9",
      maxArchiveBytes: 5 * 1_048_576,
      timeoutMs: 10_000,
    },
  };
});

afterAll(async () => {
  await fx?.close();
});

function scan(
  path: string,
  engine: Partial<EngineSettings> = {},
  target: Partial<ScanTarget> = {},
): Promise<ScanOutput> {
  return runScan(
    {
      scanId: "integration",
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

const detectorsOf = (out: ScanOutput) => out.findings.map((f) => f.detector).sort();

describe("scanner against fixtures", () => {
  it("reports nothing on healthy pages", async () => {
    const out = await scan("/healthy/index.html", {}, { maxPages: 5 });
    expect(out.status).toBe("completed");
    expect(out.summary.pagesTested).toBe(2);
    expect(out.findings.map((f) => `${f.detector}: ${f.title}`)).toEqual([]);
  });

  it("detects a broken internal link with its source page", async () => {
    const out = await scan("/broken-link.html");
    const finding = out.findings.find((f) => f.detector === "broken-internal-link");
    expect(finding).toBeDefined();
    expect(finding!.metadata?.targetUrl).toBe(`${fx.url}/does-not-exist.html`);
    expect(finding!.url).toBe(`${fx.url}/broken-link.html`);
    expect(finding!.confidence).toBe("confirmed");
    expect(detectorsOf(out)).toEqual(["broken-internal-link"]);
  });

  it("detects a broken image", async () => {
    const out = await scan("/broken-image.html");
    expect(detectorsOf(out)).toContain("image-load-failure");
  });

  it("captures an uncaught JavaScript exception with a stack", async () => {
    const out = await scan("/js-error.html");
    const finding = out.findings.find((f) => f.detector === "uncaught-exception");
    expect(finding).toBeDefined();
    expect(finding!.actual).toMatch(/fixtureException|undefined/);
    expect(JSON.stringify(finding!.evidence)).toContain("stack");
  });

  it("detects a failed API request", async () => {
    const out = await scan("/failed-request.html");
    const finding = out.findings.find((f) => f.detector === "failed-api-request");
    expect(finding).toBeDefined();
    expect(finding!.severity).toBe("medium");
    expect(finding!.actual).toContain("HTTP 500");
  });

  it("detects horizontal overflow on small viewports with a screenshot", async () => {
    const out = await scan("/overflow.html");
    const finding = out.findings.find((f) => f.detector === "horizontal-overflow");
    expect(finding).toBeDefined();
    expect(finding!.viewport).toContain("375x812");
    expect(finding!.viewport).not.toContain("1440x900");
    expect(finding!.attachments?.length).toBeGreaterThan(0);
    expect(out.screenshots.size).toBeGreaterThan(0);
  });

  it.skipIf(!axeAvailable)("flags missing alt text (axe-core)", async () => {
    const out = await scan("/missing-alt.html");
    expect(detectorsOf(out)).toContain("axe:image-alt");
  });

  it.skipIf(!axeAvailable)("flags a missing form label (axe-core) under forms", async () => {
    const out = await scan("/missing-label.html");
    const finding = out.findings.find((f) => f.detector === "axe:label");
    expect(finding?.category).toBe("forms_interactions");
  });

  it("reports interaction problems and never requests state-changing links", async () => {
    const out = await scan("/interactions.html");
    const detectors = detectorsOf(out);
    expect(detectors).toContain("broken-anchor");
    expect(detectors).toContain("required-not-enforced");
    expect(detectors).toContain("loading-stuck");
    const logout = out.pages.find((p) => p.url.endsWith("/logout"));
    expect(logout?.tested).toBe(false);
    expect(logout?.skipReason).toMatch(/changes state/);
    expect(fx.stateChangingHits).toEqual([]);
  });

  it("flags a mobile menu button that does nothing", async () => {
    const out = await scan("/menu.html");
    expect(detectorsOf(out)).toContain("menu-toggle-unresponsive");
  });

  it("flags a page that exceeds the navigation timeout, and only then", async () => {
    const slow = await scan("/slow.html", { navigationTimeoutMs: 2_000 });
    expect(detectorsOf(slow)).toContain("navigation-timeout");
    const normal = await scan("/slow.html");
    expect(detectorsOf(normal)).toEqual([]);
  });

  it("detects a redirect loop", async () => {
    const out = await scan("/redirect-loop");
    expect(detectorsOf(out)).toEqual(["redirect-loop"]);
    expect(out.status).toBe("partial");
  });

  it("respects robots.txt", async () => {
    const out = await scan("/robots.html", {}, { maxPages: 5 });
    const blocked = out.pages.find((p) => p.url.includes("/private-area/"));
    expect(blocked?.tested).toBe(false);
    expect(blocked?.skipReason).toBe("disallowed by robots.txt");
  });

  it("produces stable fingerprints across scans", async () => {
    const first = await scan("/broken-link.html");
    const second = await scan("/broken-link.html");
    expect(second.findings.map((f) => f.fingerprint).sort()).toEqual(
      first.findings.map((f) => f.fingerprint).sort(),
    );
  });
});

describe("scanner safety", () => {
  it("never connects to private or metadata addresses referenced by a page", async () => {
    const out = await scan("/ssrf.html");
    expect(fx.secretHits).toEqual([]);
    const privateRequests = out.findings.filter((f) => f.detector === "private-network-request");
    expect(privateRequests.length).toBeGreaterThanOrEqual(2);
    expect(privateRequests.map((f) => f.title).join(" ")).toContain("169.254.169.254");
    const metadataLink = out.findings.find((f) => f.detector === "broken-external-link");
    expect(metadataLink?.actual).toMatch(/private or local address/);
  });

  it("refuses a redirect to a disallowed destination before loading anything", async () => {
    const out = await scan("/redirect-private");
    expect(out.status).toBe("failed");
    expect(out.fatal?.code).toBe("BLOCKED_DESTINATION");
    expect(fx.secretHits).toEqual([]);
  });

  it("refuses to scan when the target port is not allowed", async () => {
    const out = await scan("/healthy/index.html", {
      policy: { allowedPorts: [80, 443], allowLoopback: true },
    });
    expect(out.fatal?.code).toBe("BLOCKED_DESTINATION");
  });

  it("refuses loopback targets under the production policy", async () => {
    const out = await scan("/healthy/index.html", { policy: { allowedPorts: [fx.port] } });
    expect(out.fatal?.code).toBe("BLOCKED_DESTINATION");
  });

  it("stops promptly when cancelled", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const pending = runScan(
      {
        scanId: "cancel",
        kind: "full",
        startUrl: `${fx.url}/`,
        verifiedHost: "127.0.0.1",
        maxPages: 15,
        respectRobots: true,
      },
      settings,
      { signal: controller.signal },
    );
    setTimeout(() => controller.abort("cancelled"), 1_500);
    const out = await pending;
    expect(out.status).toBe("cancelled");
    expect(Date.now() - started).toBeLessThan(30_000);
  });
});

describe("fix verification", () => {
  it("reproduces a finding that still exists and clears one that does not", async () => {
    const full = await scan("/broken-image.html");
    const finding = full.findings.find((f) => f.detector === "image-load-failure")!;
    const verify = (fingerprint: string) =>
      scan(
        "/",
        {},
        {
          kind: "verification",
          targetUrl: finding.url,
          targetFingerprint: fingerprint,
          targetDetector: finding.detector,
          targetMetadata: finding.metadata,
        },
      );
    expect((await verify(finding.fingerprint)).reproduced).toBe(true);
    expect((await verify("0".repeat(40))).reproduced).toBe(false);
  });

  it("reproduces a broken link by re-checking its target", async () => {
    const full = await scan("/broken-link.html");
    const finding = full.findings.find((f) => f.detector === "broken-internal-link")!;
    const out = await scan(
      "/",
      {},
      {
        kind: "verification",
        targetUrl: finding.url,
        targetFingerprint: finding.fingerprint,
        targetDetector: finding.detector,
        targetMetadata: finding.metadata,
      },
    );
    expect(out.reproduced).toBe(true);
  });
});
