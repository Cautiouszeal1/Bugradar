import type { BrowserContext, Page, Request, Response } from "playwright";

import { LINK_PROBE, type LinkProbeResult } from "./probes";

export interface ConsoleError {
  text: string;
  location?: string;
}

export interface PageError {
  message: string;
  stack?: string;
}

export interface FailedRequest {
  url: string;
  resourceType: string;
  failure?: string;
  status?: number;
  blocked: boolean;
}

export interface PageVisit {
  page: Page;
  requestedUrl: string;
  finalUrl: string;
  status: number | null;
  headers: Record<string, string>;
  redirectChain: Array<{ url: string; status: number }>;
  title: string;
  loadMs: number;
  loadedAt: number;
  timedOut: boolean;
  crashed: boolean;
  navigationError?: string;
  isHtml: boolean;
  consoleErrors: ConsoleError[];
  pageErrors: PageError[];
  failedRequests: FailedRequest[];
  links: LinkProbeResult[];
  requestCount: number;
  requestBudgetExceeded: boolean;
}

export interface VisitOptions {
  navigationTimeoutMs: number;
  maxRequestsPerPage: number;
  /** Did the egress proxy refuse a connection to this host and port? */
  wasBlocked: (host: string, port: number) => boolean;
}

const IGNORED_FAILURES = /ERR_ABORTED|ERR_BLOCKED_BY_CLIENT|ERR_CACHE_MISS/;

function blockedBy(url: string, wasBlocked: VisitOptions["wasBlocked"]): boolean {
  try {
    const u = new URL(url);
    const port = u.port
      ? Number(u.port)
      : u.protocol === "https:" || u.protocol === "wss:"
        ? 443
        : 80;
    return wasBlocked(u.hostname.replace(/^\[|\]$/g, ""), port);
  } catch {
    return false;
  }
}

/**
 * Loads one page with all evidence listeners attached. The page stays open so
 * the caller can run DOM, accessibility and layout checks on the same load.
 */
export async function visitPage(
  context: BrowserContext,
  url: string,
  options: VisitOptions,
): Promise<PageVisit> {
  const page = await context.newPage();
  page.setDefaultTimeout(Math.min(options.navigationTimeoutMs, 15_000));
  page.setDefaultNavigationTimeout(options.navigationTimeoutMs);

  const visit: PageVisit = {
    page,
    requestedUrl: url,
    finalUrl: url,
    status: null,
    headers: {},
    redirectChain: [],
    title: "",
    loadMs: 0,
    loadedAt: Date.now(),
    timedOut: false,
    crashed: false,
    isHtml: false,
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    links: [],
    requestCount: 0,
    requestBudgetExceeded: false,
  };

  const isMainDocument = (request: Request) =>
    request.isNavigationRequest() && request.frame() === page.mainFrame();

  page.on("console", (message) => {
    if (message.type() !== "error" || visit.consoleErrors.length >= 50) return;
    // Errors caused by our own egress blocking (e.g. CORS failures on the 403) are
    // reported once as private-network-request, not as console errors.
    const mentioned = message.text().match(/https?:\/\/[^\s'"<>)]+/g) ?? [];
    if (mentioned.some((u) => blockedBy(u, options.wasBlocked))) return;
    const loc = message.location();
    visit.consoleErrors.push({
      text: message.text().slice(0, 2000),
      location: loc.url ? `${loc.url}:${loc.lineNumber}:${loc.columnNumber}` : undefined,
    });
  });
  page.on("pageerror", (error) => {
    if (visit.pageErrors.length >= 30) return;
    visit.pageErrors.push({
      message: error.message.slice(0, 2000),
      stack: error.stack?.slice(0, 4000),
    });
  });
  page.on("crash", () => {
    visit.crashed = true;
  });
  page.on("request", () => {
    visit.requestCount += 1;
    if (visit.requestCount > options.maxRequestsPerPage && !visit.requestBudgetExceeded) {
      visit.requestBudgetExceeded = true;
      void page.close().catch(() => undefined);
    }
  });
  page.on("requestfailed", (request) => {
    if (isMainDocument(request) || visit.failedRequests.length >= 100) return;
    const failure = request.failure()?.errorText ?? "failed";
    if (IGNORED_FAILURES.test(failure)) return;
    visit.failedRequests.push({
      url: request.url(),
      resourceType: request.resourceType(),
      failure,
      blocked: blockedBy(request.url(), options.wasBlocked),
    });
  });
  page.on("response", (response: Response) => {
    const status = response.status();
    if (status < 400 || isMainDocument(response.request()) || visit.failedRequests.length >= 100)
      return;
    visit.failedRequests.push({
      url: response.url(),
      resourceType: response.request().resourceType(),
      status,
      blocked: Boolean(response.headers()["x-bugradar-blocked"]),
    });
  });
  // Never let page dialogs or popups stall or widen the scan.
  page.on("dialog", (dialog) => void dialog.dismiss().catch(() => undefined));
  page.on("popup", (popup) => void popup.close().catch(() => undefined));

  const started = Date.now();
  let response: Response | null = null;
  try {
    response = await page.goto(url, { waitUntil: "load", timeout: options.navigationTimeoutMs });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/Timeout/i.test(message) || (error as Error)?.name === "TimeoutError")
      visit.timedOut = true;
    else visit.navigationError = message.split("\n")[0]?.slice(0, 300) ?? "Navigation failed";
  }
  visit.loadedAt = Date.now();
  if (!visit.navigationError && !page.isClosed()) {
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
  }
  visit.loadMs = visit.loadedAt - started;

  if (response) {
    visit.status = response.status();
    visit.headers = response.headers();
    const chain: Array<{ url: string; status: number }> = [];
    let previous = response.request().redirectedFrom();
    while (previous && chain.length < 20) {
      const redirectResponse = await previous.response().catch(() => null);
      chain.unshift({ url: previous.url(), status: redirectResponse?.status() ?? 0 });
      previous = previous.redirectedFrom();
    }
    visit.redirectChain = chain;
  }
  if (!page.isClosed()) {
    visit.finalUrl = page.url();
    visit.isHtml =
      /html/i.test(visit.headers["content-type"] ?? "") || (!response && !visit.navigationError);
    visit.title = (await page.title().catch(() => "")).slice(0, 300);
    if (visit.isHtml && !visit.crashed) {
      visit.links = ((await page.evaluate(LINK_PROBE).catch(() => [])) as LinkProbeResult[]) ?? [];
    }
  }
  return visit;
}
