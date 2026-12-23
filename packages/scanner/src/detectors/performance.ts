// Lab performance checks (category "performance"). Measured in BugRadar's own
// Chromium at desktop size on whatever network the worker has, without
// throttling, so real visitors (especially on phones) usually see slower
// numbers. Thresholds follow Google's Core Web Vitals; the score uses the
// same log-normal curve shape Lighthouse uses, but it is BugRadar's own score.

import { type PageMetrics, pathOf, plural, type PerformanceSummary } from "@bugradar/shared";

import type { PerfProbeResult } from "../browser/probes";
import type { ResourceRecord } from "../browser/visit";
import type { CollectedFinding } from "../engine/types";
import { makeFinding, openStep } from "../findings/make";

export interface PerfPageSample {
  url: string;
  probe: PerfProbeResult;
  resources: ResourceRecord[];
}

interface Curve {
  p10: number;
  median: number;
  weight: number;
}

// Good threshold scores 0.9, poor threshold scores 0.5 (Core Web Vitals).
const CURVES: Record<"fcpMs" | "lcpMs" | "tbtMs" | "cls", Curve> = {
  fcpMs: { p10: 1800, median: 3000, weight: 0.1 },
  lcpMs: { p10: 2500, median: 4000, weight: 0.25 },
  tbtMs: { p10: 200, median: 600, weight: 0.3 },
  cls: { p10: 0.1, median: 0.25, weight: 0.25 },
};

function erf(x: number): number {
  // Abramowitz and Stegun 7.1.26 (max error 1.5e-7).
  const sign = Math.sign(x);
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return sign * y;
}

/** Log-normal score in [0, 1] for one metric. */
export function logNormalScore(value: number, curve: { p10: number; median: number }): number {
  if (value <= 0) return 1;
  const INVERSE_ERFC_ONE_FIFTH = 0.9061938024368232;
  const xLogRatio = Math.log(value / curve.median);
  const p10LogRatio = -Math.log(curve.p10 / curve.median);
  const standardized = (xLogRatio * INVERSE_ERFC_ONE_FIFTH) / p10LogRatio;
  const complementary = (1 - erf(standardized)) / 2;
  if (value <= curve.p10) return Math.max(0.9, Math.min(1, complementary));
  if (value <= curve.median) return Math.max(0.5, Math.min(0.8999, complementary));
  return Math.max(0, Math.min(0.4999, complementary));
}

/** Weighted 0–100 score over the metrics that were measured. */
export function labScore(
  metrics: Pick<PageMetrics, "fcpMs" | "lcpMs" | "tbtMs" | "cls">,
): number | null {
  let total = 0;
  let weights = 0;
  for (const key of Object.keys(CURVES) as Array<keyof typeof CURVES>) {
    const value = metrics[key];
    if (value === null || value === undefined) continue;
    total += logNormalScore(value, CURVES[key]) * CURVES[key].weight;
    weights += CURVES[key].weight;
  }
  return weights >= 0.5 ? Math.round((total / weights) * 100) : null;
}

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]!
    : Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2) * 1000) / 1000;
};

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;
const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

const TEXT_TYPES = new Set(["document", "script", "stylesheet", "xhr", "fetch"]);
const STATIC_TYPES = new Set(["script", "stylesheet", "image", "font"]);

export function pageMetrics(sample: PerfPageSample): PageMetrics {
  const p = sample.probe;
  const bytes = sample.resources.reduce((sum, r) => sum + r.bytes, 0);
  const metrics: PageMetrics = {
    fcpMs: p.fcpMs,
    lcpMs: p.lcpMs,
    cls: p.cls,
    tbtMs: p.tbtMs,
    ttfbMs: p.ttfbMs,
    loadMs: p.loadEventMs,
    bytes: sample.resources.length > 0 ? bytes : null,
    requests: sample.resources.length || null,
  };
  metrics.score = labScore(metrics);
  return metrics;
}

function describeElement(tag: string | null): string {
  if (!tag) return "";
  if (tag === "img" || tag === "image" || tag === "picture") return "an image";
  if (tag === "video") return "a video";
  if (/^h[1-6]$/.test(tag)) return "a heading";
  if (tag === "p") return "a paragraph";
  return `a <${tag}> element`;
}

const dims = (value: string) => value.replace("x", " × ");

const LAB_NOTE =
  "Measured once by BugRadar's Chromium at 1440 × 900 without network or CPU throttling; visitors on phones or slow connections usually see slower numbers.";

export function performanceFindings(
  samples: readonly PerfPageSample[],
  labels: { browser: string; viewport: string },
): {
  findings: CollectedFinding[];
  summary: PerformanceSummary;
  metrics: Map<string, PageMetrics>;
} {
  const findings: CollectedFinding[] = [];
  const metrics = new Map<string, PageMetrics>();
  const uncompressed = new Map<string, ResourceRecord & { page: string }>();
  const uncached = new Map<string, ResourceRecord & { page: string }>();

  for (const sample of samples) {
    if (!sample.probe.supported) continue;
    const m = pageMetrics(sample);
    metrics.set(sample.url, m);
    const common = {
      category: "performance" as const,
      confidence: "likely" as const,
      url: sample.url,
      browser: labels.browser,
      viewport: labels.viewport,
      steps: [
        openStep(sample.url, labels.viewport),
        "Measure the page load (for example with the Performance panel in Chrome DevTools).",
      ],
      evidence: [
        {
          kind: "performance" as const,
          summary: `Score ${m.score ?? "n/a"}, LCP ${m.lcpMs ?? "n/a"} ms, CLS ${m.cls ?? "n/a"}, TBT ${m.tbtMs ?? "n/a"} ms, ${m.bytes ? kb(m.bytes) : "size unknown"}`,
          redactedDetails: {
            ...m,
            lcpElement: sample.probe.lcpTag,
            lcpResource: sample.probe.lcpUrl,
          },
        },
      ],
    };

    if (m.lcpMs !== null && m.lcpMs !== undefined && m.lcpMs > 2500) {
      findings.push(
        makeFinding({
          ...common,
          detector: "perf-lcp",
          title: `Main content takes ${seconds(m.lcpMs)} to appear (LCP)`,
          description: `Largest Contentful Paint was ${m.lcpMs} ms${sample.probe.lcpTag ? `; the largest element is ${describeElement(sample.probe.lcpTag)}` : ""}${sample.probe.lcpUrl ? ` (${pathOf(sample.probe.lcpUrl)})` : ""}. Google treats more than 2.5 s as needing improvement and more than 4 s as poor. ${LAB_NOTE}`,
          severity: m.lcpMs > 4000 ? "medium" : "low",
          expected: "Largest Contentful Paint under 2.5 s.",
          actual: `${m.lcpMs} ms.`,
          remediation:
            "Serve the largest image in a modern format at the displayed size, preload it, avoid lazy-loading it, and cut render-blocking scripts and slow server responses.",
          metadata: { lcpMs: m.lcpMs },
        }),
      );
    }
    if (m.cls !== null && m.cls !== undefined && m.cls > 0.1) {
      findings.push(
        makeFinding({
          ...common,
          detector: "perf-cls",
          title: `Content shifts while the page loads (CLS ${m.cls})`,
          description: `Cumulative Layout Shift was ${m.cls}. Moving content makes people lose their place or tap the wrong thing. Google treats more than 0.1 as needing improvement and more than 0.25 as poor. ${LAB_NOTE}`,
          severity: m.cls > 0.25 ? "medium" : "low",
          expected: "CLS under 0.1.",
          actual: String(m.cls),
          remediation:
            "Give images, videos, ads and embeds explicit width and height (or aspect-ratio), and don't insert banners above existing content after load.",
          metadata: { cls: m.cls },
        }),
      );
    }
    if (m.tbtMs !== null && m.tbtMs !== undefined && m.tbtMs > 200) {
      findings.push(
        makeFinding({
          ...common,
          detector: "perf-tbt",
          title: `JavaScript blocks the page for ${m.tbtMs} ms (TBT)`,
          description: `Long JavaScript tasks after the first paint blocked the main thread for ${m.tbtMs} ms in total, so taps and clicks feel slow during load. More than 200 ms needs improvement and more than 600 ms is poor. ${LAB_NOTE}`,
          severity: m.tbtMs > 600 ? "medium" : "low",
          expected: "Total Blocking Time under 200 ms.",
          actual: `${m.tbtMs} ms.`,
          remediation:
            "Split large bundles, defer non-critical scripts, remove unused JavaScript and move heavy work off the main thread.",
          metadata: { tbtMs: m.tbtMs },
        }),
      );
    }
    if (m.ttfbMs !== null && m.ttfbMs !== undefined && m.ttfbMs > 800) {
      findings.push(
        makeFinding({
          ...common,
          detector: "perf-ttfb",
          title: `Server takes ${m.ttfbMs} ms to start responding`,
          description: `Time to first byte was ${m.ttfbMs} ms. Everything else waits for it. ${LAB_NOTE}`,
          severity: m.ttfbMs > 1800 ? "medium" : "low",
          expected: "Time to first byte under 800 ms.",
          actual: `${m.ttfbMs} ms.`,
          remediation:
            "Cache rendered pages or use a CDN, and look for slow database queries or cold starts on the server.",
          metadata: { ttfbMs: m.ttfbMs },
        }),
      );
    }
    if (m.bytes && m.bytes > 2.5 * 1_048_576) {
      const byType = new Map<string, number>();
      for (const r of sample.resources) byType.set(r.type, (byType.get(r.type) ?? 0) + r.bytes);
      const biggest = [...sample.resources].sort((a, b) => b.bytes - a.bytes).slice(0, 5);
      findings.push(
        makeFinding({
          ...common,
          detector: "perf-page-weight",
          title: `Page downloads ${mb(m.bytes)}`,
          description: `Loading this page transferred ${mb(m.bytes)} in ${plural(sample.resources.length, "request")}: ${[
            ...byType.entries(),
          ]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([t, b]) => `${t} ${kb(b)}`)
            .join(", ")}. Heavy pages are slow on mobile data and cost visitors money.`,
          severity: m.bytes > 5 * 1_048_576 ? "medium" : "low",
          expected: "Under about 2.5 MB per page.",
          actual: mb(m.bytes),
          remediation:
            "Compress and resize images (WebP or AVIF), lazy-load images below the fold, and remove unused scripts and fonts.",
          evidence: [
            ...common.evidence,
            {
              kind: "network" as const,
              summary: `Largest: ${biggest.map((r) => `${pathOf(r.url)} (${kb(r.bytes)})`).join(", ")}`,
              redactedDetails: {
                largest: biggest.map((r) => ({ url: r.url, type: r.type, bytes: r.bytes })),
              },
            },
          ],
          metadata: { bytes: m.bytes },
        }),
      );
    }
    if (sample.probe.oversizedImages.length > 0) {
      const list = sample.probe.oversizedImages;
      findings.push(
        makeFinding({
          ...common,
          detector: "perf-oversized-images",
          title: `${plural(list.length, "image")} much larger than displayed`,
          description: `These images are at least twice the displayed size in both directions, so visitors download pixels they never see: ${list
            .slice(0, 3)
            .map((i) => `${pathOf(i.src)} (${dims(i.natural)} px shown at ${dims(i.displayed)})`)
            .join("; ")}.`,
          severity: "low",
          expected:
            "Images served close to the size they are displayed at (with srcset for high-density screens).",
          actual: `${plural(list.length, "oversized image")}.`,
          remediation:
            "Resize images to their displayed size and use srcset/sizes so each screen gets an appropriate file.",
          evidence: [
            ...common.evidence,
            {
              kind: "dom" as const,
              summary: `${list.length} oversized image(s)`,
              redactedDetails: { images: list },
            },
          ],
        }),
      );
    }
    if (sample.probe.renderBlocking.length >= 3) {
      const list = sample.probe.renderBlocking;
      findings.push(
        makeFinding({
          ...common,
          detector: "perf-render-blocking",
          title: `${plural(list.length, "script")} block rendering`,
          description: `These scripts load in <head> without async or defer, so the browser stops building the page until each one downloads and runs: ${list
            .slice(0, 4)
            .map(pathOf)
            .join(", ")}.`,
          severity: "info",
          remediation: "Add defer (or async for independent scripts), or load them as type=module.",
          evidence: [
            ...common.evidence,
            {
              kind: "dom" as const,
              summary: `${list.length} render-blocking script(s)`,
              redactedDetails: { scripts: list },
            },
          ],
        }),
      );
    }
    if (sample.probe.domNodes > 1500) {
      findings.push(
        makeFinding({
          ...common,
          detector: "perf-dom-size",
          title: `Very large page structure (${sample.probe.domNodes} elements)`,
          description: `The page has ${sample.probe.domNodes} DOM elements. Large documents use more memory and make every style change and interaction slower.`,
          severity: "info",
          remediation:
            "Render long lists on demand (virtualization or pagination) and remove hidden markup that isn't needed.",
        }),
      );
    }
    for (const r of sample.resources) {
      if (r.status >= 400) continue;
      if (
        TEXT_TYPES.has(r.type) &&
        r.bytes > 20_480 &&
        !r.contentEncoding &&
        !uncompressed.has(r.url)
      )
        uncompressed.set(r.url, { ...r, page: sample.url });
      if (STATIC_TYPES.has(r.type) && !uncached.has(r.url)) {
        const cc = (r.cacheControl ?? "").toLowerCase();
        const maxAge = Number(/max-age=(\d+)/.exec(cc)?.[1] ?? "0");
        if (cc.includes("no-store") || (!r.expires && maxAge < 600 && !cc.includes("immutable")))
          uncached.set(r.url, { ...r, page: sample.url });
      }
    }
  }

  const firstPage = samples[0]?.url ?? "";
  if (uncompressed.size > 0) {
    const list = [...uncompressed.values()].sort((a, b) => b.bytes - a.bytes);
    const total = list.reduce((s, r) => s + r.bytes, 0);
    findings.push(
      makeFinding({
        detector: "perf-uncompressed-text",
        category: "performance",
        title: `${plural(list.length, "text file")} served without compression`,
        description: `These HTML, CSS, JavaScript or JSON responses (${kb(total)} in total) came back without gzip, Brotli or zstd, which usually shrinks text by 60–80%: ${list
          .slice(0, 4)
          .map((r) => `${pathOf(r.url)} (${kb(r.bytes)})`)
          .join(", ")}.`,
        severity: "low",
        confidence: "confirmed",
        url: list[0]?.page ?? firstPage,
        siteWide: true,
        browser: labels.browser,
        viewport: labels.viewport,
        remediation:
          "Turn on Brotli or gzip compression for text responses at the web server or CDN.",
        evidence: [
          {
            kind: "network",
            summary: `${list.length} uncompressed text response(s)`,
            redactedDetails: {
              files: list.slice(0, 10).map((r) => ({ url: r.url, type: r.type, bytes: r.bytes })),
            },
          },
        ],
      }),
    );
  }
  if (uncached.size >= 3) {
    const list = [...uncached.values()];
    findings.push(
      makeFinding({
        detector: "perf-no-cache",
        category: "performance",
        title: `${plural(list.length, "static file")} without long-term caching`,
        description: `Scripts, styles, images or fonts were served with no-store or a cache lifetime under 10 minutes, so returning visitors download them again: ${list
          .slice(0, 4)
          .map((r) => pathOf(r.url))
          .join(", ")}.`,
        severity: "info",
        confidence: "confirmed",
        url: list[0]?.page ?? firstPage,
        siteWide: true,
        browser: labels.browser,
        viewport: labels.viewport,
        remediation:
          "Give fingerprinted static files Cache-Control: public, max-age=31536000, immutable, and a shorter lifetime to files whose names don't change.",
        evidence: [
          {
            kind: "network",
            summary: `${list.length} poorly cached file(s)`,
            redactedDetails: {
              files: list
                .slice(0, 10)
                .map((r) => ({ url: r.url, type: r.type, cacheControl: r.cacheControl ?? null })),
            },
          },
        ],
      }),
    );
  }

  const all = [...metrics.entries()];
  const numbers = (key: keyof PageMetrics) =>
    all.map(([, m]) => m[key]).filter((v): v is number => typeof v === "number");
  const slowest = all
    .filter(([, m]) => typeof m.score === "number")
    .sort((a, b) => (a[1].score ?? 100) - (b[1].score ?? 100))[0];
  return {
    findings,
    metrics,
    summary: {
      pagesMeasured: all.length,
      medianScore: median(numbers("score")),
      medianFcpMs: median(numbers("fcpMs")),
      medianLcpMs: median(numbers("lcpMs")),
      medianCls: median(numbers("cls")),
      medianTbtMs: median(numbers("tbtMs")),
      medianBytes: median(numbers("bytes")),
      slowestPage: slowest
        ? { url: slowest[0], score: slowest[1].score ?? null, lcpMs: slowest[1].lcpMs ?? null }
        : undefined,
    },
  };
}
