// Page-level detectors: HTTP status, reachability, redirects, crashes,
// JavaScript errors and requests to private addresses (categories A and B).

import { normalizeMessage, pickSafeHeaders, plural } from "@bugradar/shared";

import type { PageVisit } from "../browser/visit";
import type { CollectedFinding } from "../engine/types";
import { makeFinding, openStep } from "../findings/make";

export interface PageContext {
  url: string;
  isStartPage: boolean;
  browser: string;
  viewport: string;
}

const HYDRATION =
  /hydrat|did not match|server[- ]rendered|Minified React error #(418|419|423|425)|Text content does not match|\[Vue warn\].*mismatch|svelte.*hydration/i;
const RESOURCE_LOAD_NOISE =
  /Failed to load resource|net::ERR_|the server responded with a status of/i;

export function statusFindings(ctx: PageContext, visit: PageVisit): CollectedFinding[] {
  const status = visit.status;
  if (status === null || status < 400) return [];
  const evidence = [
    {
      kind: "http" as const,
      summary: `HTTP ${status} for ${visit.finalUrl}`,
      redactedDetails: {
        status,
        finalUrl: visit.finalUrl,
        headers: pickSafeHeaders(visit.headers),
      },
    },
  ];
  if (status === 401 || status === 403 || status === 429) {
    return [
      makeFinding({
        detector: "access-restricted",
        category: "availability",
        title: `Page answered HTTP ${status}`,
        description:
          status === 429
            ? "The server rate-limited the scanner. Results for this page may be incomplete."
            : "The server refused access to this page. This is often intentional (a login or permission check), so it is recorded for information only.",
        severity: "info",
        confidence: "informational",
        url: ctx.url,
        key: [status],
        steps: [openStep(ctx.url, ctx.viewport)],
        actual: `HTTP ${status}`,
        evidence,
        browser: ctx.browser,
        viewport: ctx.viewport,
      }),
    ];
  }
  if (status >= 500 || ctx.isStartPage) {
    return [
      makeFinding({
        detector: "http-error",
        category: "availability",
        title: ctx.isStartPage
          ? `Start page returns HTTP ${status}`
          : `Page returns HTTP ${status}`,
        description: `Requesting this page returned HTTP ${status}${status >= 500 ? ", a server error" : ""}. Visitors see an error instead of the page.`,
        severity: ctx.isStartPage ? "critical" : "high",
        confidence: "confirmed",
        url: ctx.url,
        key: [status >= 500 ? "5xx" : status],
        steps: [
          openStep(ctx.url, ctx.viewport),
          "Check the response status in the browser's network panel.",
        ],
        expected: "The page loads with HTTP 200.",
        actual: `HTTP ${status}`,
        remediation:
          status >= 500
            ? "Check the server or application logs for this URL around the time of the scan and fix the failing handler."
            : "Restore the page or redirect this URL to its new location.",
        evidence,
        browser: ctx.browser,
        viewport: ctx.viewport,
      }),
    ];
  }
  return []; // 4xx on other pages are reported as broken links with their source pages
}

export function unreachableFinding(
  url: string,
  isStartPage: boolean,
  message: string,
  viewport: string,
  browser?: string,
): CollectedFinding {
  return makeFinding({
    detector: "page-unreachable",
    category: "availability",
    title: isStartPage ? "Website is unreachable" : "Page is unreachable",
    description: `The page could not be loaded: ${message}`,
    severity: isStartPage ? "critical" : "high",
    confidence: "confirmed",
    url,
    steps: [openStep(url, viewport)],
    expected: "The server accepts the connection and returns the page.",
    actual: message,
    remediation:
      "Check DNS records, that the server is running and reachable from the internet, and that the TLS certificate is valid for this hostname.",
    evidence: [{ kind: "network", summary: message.slice(0, 300) }],
    browser,
    viewport,
  });
}

export function redirectLoopFinding(
  url: string,
  isStartPage: boolean,
  chain: string[],
  viewport: string,
): CollectedFinding {
  return makeFinding({
    detector: "redirect-loop",
    category: "availability",
    title: "Redirect loop",
    description: `Following redirects from this URL never reaches a page (${plural(chain.length, "hop")} before giving up). Browsers show "too many redirects".`,
    severity: isStartPage ? "high" : "medium",
    confidence: "confirmed",
    url,
    steps: [openStep(url, viewport), "Follow the Location headers in the network panel."],
    expected: "Redirects end at a page that returns HTTP 200.",
    actual: chain.slice(0, 6).join(" → "),
    remediation:
      "Check redirect rules (server config, CDN, application middleware) for rules that send these URLs back to each other.",
    evidence: [
      {
        kind: "http",
        summary: `Redirect chain: ${chain.slice(0, 6).join(" → ")}`,
        redactedDetails: { chain: chain.slice(0, 12) },
      },
    ],
    viewport,
  });
}

export function redirectChainFinding(
  ctx: PageContext,
  chain: Array<{ url: string; status: number }>,
): CollectedFinding[] {
  if (chain.length <= 3) return [];
  return [
    makeFinding({
      detector: "redirect-chain",
      category: "availability",
      title: `Redirect chain with ${chain.length} hops`,
      description:
        "Visitors pass through several redirects before reaching this page, which slows loading and can lose tracking parameters.",
      severity: "low",
      confidence: "confirmed",
      url: ctx.url,
      steps: [openStep(chain[0]?.url ?? ctx.url, ctx.viewport)],
      expected: "At most one or two redirects.",
      actual: chain.map((h) => `${h.status} ${h.url}`).join(" → "),
      remediation: "Point links and redirect rules straight at the final URL.",
      evidence: [
        { kind: "http", summary: `${chain.length} redirects`, redactedDetails: { chain } },
      ],
      browser: ctx.browser,
      viewport: ctx.viewport,
    }),
  ];
}

export function timeoutFinding(ctx: PageContext, timeoutMs: number): CollectedFinding {
  return makeFinding({
    detector: "navigation-timeout",
    category: "javascript",
    title: "Page did not finish loading",
    description: `The page did not fire its load event within ${Math.round(timeoutMs / 1000)} seconds. A slow server, a hanging request or a script blocking the load can cause this.`,
    severity: "medium",
    confidence: "likely",
    url: ctx.url,
    steps: [
      openStep(ctx.url, ctx.viewport),
      "Watch the network panel for requests that never finish.",
    ],
    expected: "The page loads within a few seconds.",
    actual: `No load event after ${Math.round(timeoutMs / 1000)} s.`,
    remediation: "Find the slow or hanging request in the network waterfall and fix or defer it.",
    browser: ctx.browser,
    viewport: ctx.viewport,
  });
}

export function crashFinding(ctx: PageContext): CollectedFinding {
  return makeFinding({
    detector: "page-crash",
    category: "javascript",
    title: "Browser tab crashed",
    description:
      "Chromium's renderer crashed while loading this page, usually from running out of memory or an infinite loop.",
    severity: "high",
    confidence: "confirmed",
    url: ctx.url,
    steps: [openStep(ctx.url, ctx.viewport)],
    expected: "The page loads without crashing the tab.",
    actual: "The renderer process crashed.",
    remediation:
      "Profile memory and CPU usage while the page loads and look for runaway loops or very large allocations.",
    browser: ctx.browser,
    viewport: ctx.viewport,
  });
}

export function javascriptFindings(ctx: PageContext, visit: PageVisit): CollectedFinding[] {
  const findings: CollectedFinding[] = [];
  const pageErrorKeys = new Set<string>();
  const groupedErrors = new Map<string, { message: string; stack?: string; count: number }>();
  for (const error of visit.pageErrors) {
    const key = normalizeMessage(error.message);
    pageErrorKeys.add(key);
    const existing = groupedErrors.get(key);
    if (existing) existing.count += 1;
    else groupedErrors.set(key, { message: error.message, stack: error.stack, count: 1 });
  }
  for (const [key, error] of [...groupedErrors].slice(0, 10)) {
    const hydration = HYDRATION.test(error.message);
    findings.push(
      makeFinding({
        detector: hydration ? "hydration-error" : "uncaught-exception",
        category: "javascript",
        title: hydration
          ? "Hydration error"
          : `Uncaught error: ${error.message.split("\n")[0]?.slice(0, 120)}`,
        description: hydration
          ? "The page's server-rendered HTML did not match what the client rendered, so the framework re-rendered or broke part of the page."
          : "A JavaScript error was thrown and not caught. Code that runs after the error on this page may not work.",
        severity: "medium",
        confidence: hydration ? "likely" : "confirmed",
        url: ctx.url,
        key: [key],
        steps: [openStep(ctx.url, ctx.viewport), "Open the browser console and reload the page."],
        expected: "No uncaught JavaScript errors.",
        actual: error.message.split("\n")[0]?.slice(0, 500),
        remediation: hydration
          ? "Make server and client render the same markup: avoid reading window, dates, random values or locale-dependent formatting during the first render."
          : "Use the stack trace to find the failing code and handle the error or the missing data it depends on.",
        evidence: [
          {
            kind: "console",
            summary: `${error.count > 1 ? `${error.count}× ` : ""}${error.message.split("\n")[0]?.slice(0, 300)}`,
            redactedDetails: {
              message: error.message.slice(0, 1000),
              stack: error.stack?.slice(0, 3000),
              occurrences: error.count,
            },
          },
        ],
        browser: ctx.browser,
        viewport: ctx.viewport,
      }),
    );
  }

  const groupedConsole = new Map<string, { text: string; location?: string; count: number }>();
  for (const entry of visit.consoleErrors) {
    if (RESOURCE_LOAD_NOISE.test(entry.text)) continue;
    const key = normalizeMessage(entry.text);
    if (pageErrorKeys.has(key)) continue;
    const existing = groupedConsole.get(key);
    if (existing) existing.count += 1;
    else groupedConsole.set(key, { ...entry, count: 1 });
  }
  for (const [key, entry] of [...groupedConsole].slice(0, 10)) {
    const hydration = HYDRATION.test(entry.text);
    findings.push(
      makeFinding({
        detector: hydration ? "hydration-error" : "console-error",
        category: "javascript",
        title: hydration
          ? "Hydration warning in console"
          : `Console error: ${entry.text.split("\n")[0]?.slice(0, 120)}`,
        description: hydration
          ? "The framework reported that server-rendered HTML did not match the client render."
          : "The page logged an error to the browser console. It may point to a broken feature or a failed integration.",
        severity: hydration ? "medium" : "low",
        confidence: hydration ? "likely" : "confirmed",
        url: ctx.url,
        key: [key],
        steps: [openStep(ctx.url, ctx.viewport), "Open the browser console and reload the page."],
        expected: "No errors in the console.",
        actual: entry.text.split("\n")[0]?.slice(0, 500),
        remediation:
          "Find where the message is logged (see the source location) and fix the underlying problem.",
        evidence: [
          {
            kind: "console",
            summary: `${entry.count > 1 ? `${entry.count}× ` : ""}${entry.text.split("\n")[0]?.slice(0, 300)}`,
            redactedDetails: {
              text: entry.text.slice(0, 1000),
              location: entry.location,
              occurrences: entry.count,
            },
          },
        ],
        browser: ctx.browser,
        viewport: ctx.viewport,
      }),
    );
  }
  return findings;
}

export function privateRequestFindings(ctx: PageContext, visit: PageVisit): CollectedFinding[] {
  const byHost = new Map<string, string[]>();
  for (const request of visit.failedRequests) {
    if (!request.blocked) continue;
    let host = "";
    try {
      host = new URL(request.url).host;
    } catch {
      continue;
    }
    const urls = byHost.get(host) ?? [];
    if (urls.length < 5) urls.push(request.url);
    byHost.set(host, urls);
  }
  return [...byHost].slice(0, 5).map(([host, urls]) =>
    makeFinding({
      detector: "private-network-request",
      category: "network",
      title: `Page requests a private or local address (${host})`,
      description:
        "The page tries to load something from an address that is not reachable on the public internet, such as localhost or a private network. This is often a leftover development URL; visitors' browsers either fail the request or, worse, contact devices on their own network.",
      severity: "medium",
      confidence: "confirmed",
      url: ctx.url,
      key: [host],
      steps: [
        openStep(ctx.url, ctx.viewport),
        `Look for requests to ${host} in the network panel.`,
      ],
      expected: "All resources load from public addresses.",
      actual: `Requests to ${host}`,
      remediation:
        "Replace hard-coded development or internal URLs with the production URL or a relative path.",
      evidence: [
        {
          kind: "network",
          summary: `${urls.length} request(s) to ${host}`,
          redactedDetails: { urls },
        },
      ],
      browser: ctx.browser,
      viewport: ctx.viewport,
    }),
  );
}
