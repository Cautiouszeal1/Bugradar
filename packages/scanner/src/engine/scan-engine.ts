import { setTimeout as sleep } from "node:timers/promises";
import { gunzipSync } from "node:zlib";

import {
  ALLOW_ALL_ROBOTS,
  CRAWLER_TOKEN,
  CRAWLER_VERSION,
  DISALLOW_ALL_ROBOTS,
  isInScope,
  isStateChangingUrl,
  normalizeUrl,
  parseRobotsTxt,
  parseSecurityTxt,
  pathOf,
  type PerformanceSummary,
  type Robots,
  type ScanSummary,
  type SecuritySummary,
  type SeoSummary,
  type Viewport,
} from "@bugradar/shared";
import {
  EgressBlockedError,
  safeFetch,
  SafeFetchError,
  type SafeResponse,
  sha1Hex,
} from "@bugradar/shared/server";
import type { Page } from "playwright";

import {
  INTERACTION_PROBE,
  type InteractionProbeResult,
  LOADING_PROBE,
  type LoadingProbeResult,
  MENU_CHECK_PROBE,
  MENU_CLEANUP_PROBE,
  MENU_FIND_PROBE,
  MIXED_CONTENT_PROBE,
  type MixedContentProbeResult,
  PERF_READ_PROBE,
  type PerfProbeResult,
  RESPONSIVE_PROBE,
  type ResponsiveProbeResult,
  SEO_PROBE,
  type SeoProbeResult,
} from "../browser/probes";
import { type BrowserSession, closeBrowserSession, openBrowserSession } from "../browser/session";
import { type PageVisit, visitPage } from "../browser/visit";
import { Frontier, type FrontierItem } from "../crawler/frontier";
import { axeFindings, runAxe } from "../detectors/accessibility";
import {
  interactionFindings,
  loadingFindings,
  type MenuToggleResult,
  responsiveFindings,
  type ViewportMeasurement,
} from "../detectors/dom";
import {
  checkLinks,
  isBrokenExternal,
  isBrokenInternal,
  type LinkCheckResult,
  linkFindings,
} from "../detectors/links";
import { ResourceFailures } from "../detectors/network";
import { type PerfPageSample, performanceFindings } from "../detectors/performance";
import {
  type MixedContentSample,
  type SecurityPageSample,
  securityFindings,
  type SiteSecurityContext,
} from "../detectors/security";
import {
  parseSitemap,
  type SeoPageSample,
  seoFindings,
  type SeoSiteContext,
} from "../detectors/seo";
import {
  crashFinding,
  javascriptFindings,
  type PageContext,
  privateRequestFindings,
  redirectChainFinding,
  redirectLoopFinding,
  statusFindings,
  timeoutFinding,
  unreachableFinding,
} from "../detectors/page";
import { EgressProxy } from "../safety/egress-proxy";
import type {
  CollectedFinding,
  EngineOptions,
  PageRecord,
  RunScanHooks,
  ScanErrorRecord,
  ScanOutcome,
  ScanOutput,
  ScanProgress,
  ScanTarget,
} from "./types";

const MAX_SCREENSHOTS = 40;
const LOADING_CHECK_DELAY_MS = 4_000;

const vpLabel = (v: Viewport) => `${v.width}x${v.height}`;

const SECURITY_DETECTOR =
  /^(security-header-|insecure-cookie-|security-txt-|https-missing$|http-not-redirected$|tls-certificate-expiring$|mixed-content$|cors-wildcard-credentials$)/;

/**
 * Which passive checks run. Full scans follow the worker settings; a fix
 * verification turns on exactly the check that produced its finding, so the
 * verdict never comes from a check that didn't run.
 */
export function enabledChecks(
  target: Pick<ScanTarget, "kind" | "targetDetector">,
  options: Pick<EngineOptions, "checks">,
): EngineOptions["checks"] {
  if (target.kind !== "verification") return options.checks;
  const detector = target.targetDetector ?? "";
  return {
    security: SECURITY_DETECTOR.test(detector),
    performance: detector.startsWith("perf-"),
    seo: detector.startsWith("seo-"),
  };
}

const isLoopbackHost = (hostname: string) =>
  /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|\[::1\]|::1)$/i.test(hostname);

const isPlainText = (response: SafeResponse) =>
  /^text\/plain\b/i.test(String(response.headers["content-type"] ?? "text/plain"));

function messageOf(error: unknown): string {
  return (
    (error instanceof Error ? error.message : String(error)).split("\n")[0]?.slice(0, 300) ??
    "Unknown error"
  );
}

/** Merge duplicate fingerprints produced within one scan. */
function dedupe(findings: CollectedFinding[]): CollectedFinding[] {
  const byFingerprint = new Map<string, CollectedFinding>();
  for (const finding of findings) {
    const existing = byFingerprint.get(finding.fingerprint);
    if (!existing) {
      byFingerprint.set(finding.fingerprint, finding);
      continue;
    }
    const room = 10 - existing.evidence.length;
    if (room > 0) {
      const offset = existing.evidence.length;
      existing.evidence.push(...finding.evidence.slice(0, room));
      for (const a of finding.attachments ?? []) {
        if (a.evidenceIndex < room)
          (existing.attachments ??= []).push({
            evidenceIndex: offset + a.evidenceIndex,
            key: a.key,
          });
      }
    }
  }
  return [...byFingerprint.values()];
}

export async function runScan(
  target: ScanTarget,
  options: EngineOptions,
  hooks: RunScanHooks = {},
): Promise<ScanOutput> {
  const startedAt = new Date();
  const log = hooks.log ?? (() => undefined);
  const deadline = AbortSignal.timeout(options.scanTimeoutMs);
  const signal = hooks.signal ? AbortSignal.any([hooks.signal, deadline]) : deadline;
  const verification = target.kind === "verification";
  const checks = enabledChecks(target, options);

  const desktop = options.viewports[0]!;
  const desktopLabel = vpLabel(desktop);
  const smallestWidth = Math.min(...options.viewports.map((v) => v.width));
  const userAgent = `Mozilla/5.0 (compatible; ${CRAWLER_TOKEN}/${CRAWLER_VERSION}; +${options.infoUrl})`;

  let findings: CollectedFinding[] = [];
  const pages: PageRecord[] = [];
  const errors: ScanErrorRecord[] = [];
  const notes: string[] = [];
  const screenshots = new Map<string, Buffer>();
  const proxy = new EgressProxy(options.policy);
  let session: BrowserSession | null = null;
  let frontier: Frontier | null = null;
  let fatal: ScanOutput["fatal"];
  let linksChecked = 0;
  let anyPageLoaded = false;
  let axeUnavailable = false;
  let partialReason = false;
  let securitySummary: SecuritySummary | undefined;
  let performanceSummary: PerformanceSummary | undefined;
  let seoSummary: SeoSummary | undefined;

  const progress: ScanProgress = {
    phase: "preflight",
    pagesDiscovered: 0,
    pagesTested: 0,
    findings: 0,
  };
  const report = (patch: Partial<ScanProgress>) => {
    Object.assign(progress, patch, { findings: findings.length });
    hooks.onProgress?.({ ...progress });
  };
  const note = (text: string) => {
    if (!notes.includes(text) && notes.length < 20) notes.push(text);
  };

  const finish = (status: ScanOutcome): ScanOutput => {
    const hookAborted = hooks.signal?.aborted ?? false;
    let outcome: ScanOutcome = status;
    if (hookAborted) outcome = "cancelled";
    else if (deadline.aborted && status !== "failed") {
      outcome = "partial";
      note(
        `Stopped at the ${Math.round(options.scanTimeoutMs / 60_000)}-minute time limit; later pages were not tested.`,
      );
    }
    const unique = dedupe(findings);
    // Keep only screenshots that a finding references.
    const used = new Set(unique.flatMap((f) => (f.attachments ?? []).map((a) => a.key)));
    for (const key of [...screenshots.keys()]) if (!used.has(key)) screenshots.delete(key);

    const allPages = [...pages, ...(frontier?.skipped ?? []), ...(frontier?.leftovers() ?? [])];
    const completedAt = new Date();
    const summary: ScanSummary = {
      pagesDiscovered: Math.max(frontier?.discovered ?? 0, pages.length),
      pagesTested: pages.filter((p) => p.tested).length,
      findingsCreated: 0,
      findingsUpdated: 0,
      errors: errors.length,
      startedAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      linksChecked,
      durationMs: completedAt.getTime() - startedAt.getTime(),
      notes,
      ...(!verification && securitySummary ? { security: securitySummary } : {}),
      ...(!verification && performanceSummary ? { performance: performanceSummary } : {}),
      ...(!verification && seoSummary ? { seo: seoSummary } : {}),
    };
    let reproduced: boolean | null | undefined;
    if (verification && target.targetFingerprint) {
      if (unique.some((f) => f.fingerprint === target.targetFingerprint)) reproduced = true;
      else reproduced = anyPageLoaded ? false : null;
      summary.verification = { findingId: "", reproduced };
    }
    return {
      status: outcome,
      summary,
      findings: unique,
      pages: allPages,
      screenshots,
      errors,
      fatal,
      reproduced,
    };
  };

  const ctxFor = (url: string, isStartPage: boolean): PageContext => ({
    url,
    isStartPage,
    browser: session?.label ?? "Chromium",
    viewport: desktopLabel,
  });

  const capture = async (page: Page): Promise<string | undefined> => {
    if (screenshots.size >= MAX_SCREENSHOTS || page.isClosed()) return undefined;
    try {
      const data = await page.screenshot({
        type: "jpeg",
        quality: 60,
        timeout: 10_000,
        animations: "disabled",
        caret: "hide",
      });
      const key = sha1Hex(data);
      screenshots.set(key, data);
      return key;
    } catch {
      return undefined;
    }
  };

  const inScope = (_from: URL, to: URL) => isInScope(to.toString(), target.verifiedHost);

  /** Requests http://<host>/ and follows only plain-HTTP, same-site redirects. */
  const checkHttpVariant = async (
    hostname: string,
  ): Promise<SiteSecurityContext["httpVariant"]> => {
    try {
      const response = await safeFetch(`http://${hostname}/`, {
        policy: options.policy,
        userAgent,
        signal,
        maxBytes: 16_384,
        maxRedirects: 5,
        timeoutMs: 8_000,
        allowRedirect: (from, to) => to.protocol === "http:" && inScope(from, to),
      });
      return { redirectsToHttps: false, status: response.status };
    } catch (error) {
      if (
        error instanceof SafeFetchError &&
        (error.code === "REDIRECT_OUT_OF_SCOPE" || error.code === "TOO_MANY_REDIRECTS")
      ) {
        const last = error.redirects.at(-1);
        return {
          redirectsToHttps: Boolean(last?.location.startsWith("https://")),
          status: last?.status,
        };
      }
      return null; // port 80 closed, blocked by policy or too slow: not applicable
    }
  };

  const checkSecurityTxt = async (): Promise<SiteSecurityContext["securityTxt"]> => {
    const url = new URL("/.well-known/security.txt", target.startUrl).toString();
    try {
      const response = await safeFetch(url, {
        policy: options.policy,
        userAgent,
        signal,
        maxBytes: 65_536,
        maxRedirects: 3,
        timeoutMs: 8_000,
        allowRedirect: inScope,
      });
      if (response.status >= 500) return { status: "unreachable", url };
      // A 200 HTML page here is usually a "soft 404", not a security.txt file.
      if (response.status !== 200 || !isPlainText(response)) return { status: "missing", url };
      const parsed = parseSecurityTxt(response.body.toString("utf8"));
      if (parsed.data.contacts.length === 0)
        return { status: "invalid", url, issues: ["It has no Contact field.", ...parsed.issues] };
      if (parsed.expired) return { status: "expired", url };
      if (!parsed.valid) return { status: "invalid", url, issues: parsed.issues };
      return { status: "valid", url };
    } catch {
      return { status: "unreachable", url };
    }
  };

  /** Reads robots.txt-declared sitemaps (or /sitemap.xml) and returns same-site page URLs. */
  const readSitemaps = async (
    declared: string[],
  ): Promise<{ sitemap: SeoSiteContext["sitemap"]; urls: string[] }> => {
    const fetchXml = async (url: string): Promise<{ status: number; text: string } | null> => {
      try {
        const response = await safeFetch(url, {
          policy: options.policy,
          userAgent,
          signal,
          maxBytes: 10 * 1_048_576,
          maxRedirects: 3,
          timeoutMs: 15_000,
          allowRedirect: inScope,
        });
        let body = response.body;
        if (body[0] === 0x1f && body[1] === 0x8b) {
          try {
            body = gunzipSync(body, { maxOutputLength: 50 * 1_048_576 });
          } catch {
            return { status: response.status, text: "" };
          }
        }
        return { status: response.status, text: body.toString("utf8") };
      } catch {
        return null;
      }
    };
    const onSite = declared.filter((u) => isInScope(u, target.verifiedHost));
    if (declared.length > 0 && onSite.length === 0)
      return { sitemap: { status: "ok", url: declared[0] }, urls: [] }; // hosted elsewhere; not fetched
    const candidates =
      onSite.length > 0
        ? onSite.slice(0, 3)
        : [
            new URL("/sitemap.xml", target.startUrl).toString(),
            new URL("/sitemap_index.xml", target.startUrl).toString(),
          ];
    const urls: string[] = [];
    let found: SeoSiteContext["sitemap"] | null = null;
    for (const candidate of candidates) {
      if (signal.aborted) break;
      const response = await fetchXml(candidate);
      if (!response) continue;
      const parsed =
        response.status === 200
          ? parseSitemap(response.text)
          : { kind: "invalid" as const, locs: [] };
      if (parsed.kind === "invalid") {
        // Undeclared fallbacks that 404 (or serve an HTML page) simply mean "no sitemap".
        if (onSite.length > 0 && !found) found = { status: "invalid", url: candidate };
        continue;
      }
      let total = 0;
      if (parsed.kind === "index") {
        for (const child of parsed.locs
          .filter((u) => isInScope(u, target.verifiedHost))
          .slice(0, 2)) {
          const childResponse = await fetchXml(child);
          const childParsed =
            childResponse?.status === 200 ? parseSitemap(childResponse.text) : null;
          if (childParsed?.kind === "urlset") {
            total += childParsed.locs.length;
            urls.push(...childParsed.locs);
          }
        }
      } else {
        total = parsed.locs.length;
        urls.push(...parsed.locs);
      }
      found = { status: "ok", url: candidate, urls: total };
      break;
    }
    const pagesOnSite = [...new Set(urls.filter((u) => isInScope(u, target.verifiedHost)))].slice(
      0,
      200,
    );
    return { sitemap: found ?? { status: "missing" }, urls: pagesOnSite };
  };

  /** Canonical URLs on this site that answer with 404, 410, 5xx or a network error. */
  const checkCanonicals = async (
    samples: readonly SeoPageSample[],
    visited: Map<string, { status: number | null; error?: string }>,
    checked: Map<string, LinkCheckResult>,
  ): Promise<Map<string, string>> => {
    const broken = new Map<string, string>();
    const pending = new Map<string, string[]>();
    for (const sample of samples) {
      for (const raw of sample.probe.canonicals.slice(0, 3)) {
        const normalized = normalizeUrl(raw);
        if (
          !normalized ||
          !isInScope(normalized, target.verifiedHost) ||
          isStateChangingUrl(normalized)
        )
          continue;
        const seen = visited.get(normalized);
        const result: LinkCheckResult | undefined = seen
          ? seen.status !== null
            ? { url: normalized, status: seen.status }
            : seen.error
              ? { url: normalized, errorCode: "NETWORK_ERROR", error: seen.error }
              : undefined
          : checked.get(normalized);
        if (result) {
          if (isBrokenInternal(result))
            broken.set(
              raw,
              result.status !== undefined ? `HTTP ${result.status}` : (result.error ?? "an error"),
            );
        } else if (!seen) {
          const list = pending.get(normalized) ?? [];
          list.push(raw);
          pending.set(normalized, list);
        }
      }
    }
    const toCheck = [...pending.keys()].slice(0, 50);
    if (toCheck.length > 0 && !signal.aborted) {
      const results = await checkLinks(toCheck, {
        policy: options.policy,
        userAgent,
        signal,
        concurrency: 4,
      });
      for (const [url, result] of results) {
        if (!isBrokenInternal(result)) continue;
        for (const raw of pending.get(url) ?? [])
          broken.set(
            raw,
            result.status !== undefined ? `HTTP ${result.status}` : (result.error ?? "an error"),
          );
      }
    }
    return broken;
  };

  try {
    // 1. Preflight: revalidate the destination (DNS + IP policy) and follow redirects safely.
    const requestedStart = normalizeUrl(
      verification && target.targetUrl ? target.targetUrl : target.startUrl,
    );
    if (!requestedStart || !isInScope(requestedStart, target.verifiedHost)) {
      fatal = {
        code: "INVALID_TARGET",
        message: "The scan target is not a valid URL on the verified domain.",
      };
      return finish("failed");
    }
    let start = requestedStart;
    let certificate: SiteSecurityContext["certificate"] = null;
    try {
      const response = await safeFetch(requestedStart, {
        policy: options.policy,
        userAgent,
        signal,
        maxBytes: 65_536,
        maxRedirects: 10,
        timeoutMs: options.navigationTimeoutMs,
        allowRedirect: (_from, to) => isInScope(to.toString(), target.verifiedHost),
      });
      start = normalizeUrl(response.url) ?? requestedStart;
      if (response.tls?.validTo)
        certificate = { validTo: response.tls.validTo, issuer: response.tls.issuer };
      if (response.redirects.length > 3) {
        findings.push(
          ...redirectChainFinding(
            ctxFor(requestedStart, true),
            response.redirects.map((r) => ({ url: r.url, status: r.status })),
          ),
        );
      }
    } catch (error) {
      if (error instanceof EgressBlockedError) {
        fatal = {
          code: "BLOCKED_DESTINATION",
          message: `BugRadar won't connect to this website: ${error.reason}. Scans only reach public addresses on allowed ports.`,
        };
        return finish("failed");
      }
      if (error instanceof SafeFetchError && error.code === "REDIRECT_OUT_OF_SCOPE") {
        const to = error.redirects.at(-1)?.location ?? "another domain";
        fatal = {
          code: "OUT_OF_SCOPE_REDIRECT",
          message: `The site redirects to ${to}, which isn't the verified domain. Add and verify that domain to scan it.`,
        };
        return finish("failed");
      }
      if (signal.aborted) return finish("cancelled");
      if (
        error instanceof SafeFetchError &&
        (error.code === "REDIRECT_LOOP" || error.code === "TOO_MANY_REDIRECTS")
      ) {
        findings.push(
          redirectLoopFinding(
            requestedStart,
            !verification,
            error.redirects.map((r) => r.url),
            desktopLabel,
          ),
        );
        note("The start page redirects in a loop, so no pages could be tested.");
        anyPageLoaded = true;
        return finish("partial");
      }
      findings.push(
        unreachableFinding(requestedStart, !verification, messageOf(error), desktopLabel),
      );
      note("The start page could not be reached, so no pages were tested.");
      if (verification && target.targetDetector === "page-unreachable") anyPageLoaded = true;
      return finish("partial");
    }

    // 2. robots.txt (also read for the SEO checks when robots.txt isn't enforced).
    let robots: Robots = ALLOW_ALL_ROBOTS;
    let robotsStatus: SeoSiteContext["robotsTxt"] = "not-checked";
    let declaredSitemaps: string[] = [];
    if (target.respectRobots || checks.seo) {
      try {
        const response = await safeFetch(new URL("/robots.txt", start).toString(), {
          policy: options.policy,
          userAgent,
          signal,
          maxBytes: 512_000,
          timeoutMs: 8_000,
        });
        if (response.status >= 200 && response.status < 300) {
          const parsed = parseRobotsTxt(response.body.toString("utf8"));
          robotsStatus = "ok";
          declaredSitemaps = parsed.sitemaps;
          if (target.respectRobots) robots = parsed;
        } else if (response.status >= 500) {
          robotsStatus = "error";
          if (target.respectRobots) {
            robots = DISALLOW_ALL_ROBOTS;
            note(
              `robots.txt returned HTTP ${response.status}. Following RFC 9309, nothing was crawled. If you own the site, turn off "Respect robots.txt" in the website settings to scan anyway.`,
            );
          }
        } else robotsStatus = "missing";
      } catch (error) {
        if (signal.aborted) return finish("cancelled");
        robotsStatus = "error";
        if (target.respectRobots) {
          robots = DISALLOW_ALL_ROBOTS;
          note(
            `robots.txt could not be fetched (${messageOf(error)}). Following RFC 9309, nothing was crawled. Turn off "Respect robots.txt" in the website settings to scan anyway.`,
          );
        }
      }
    }

    // Site-level passive checks: one request each, never more.
    const startParsed = new URL(start);
    const isLoopback = isLoopbackHost(startParsed.hostname);
    let httpVariant: SiteSecurityContext["httpVariant"] = null;
    let securityTxt: SiteSecurityContext["securityTxt"];
    if (checks.security) {
      if (startParsed.protocol === "https:" && !isLoopback)
        httpVariant = await checkHttpVariant(startParsed.hostname);
      securityTxt = await checkSecurityTxt();
      if (signal.aborted) return finish("cancelled");
    }
    let sitemap: SeoSiteContext["sitemap"] = { status: "not-checked" };
    let sitemapSeeds: string[] = [];
    if (checks.seo) {
      const result = await readSitemaps(declaredSitemaps);
      sitemap = result.sitemap;
      sitemapSeeds = verification ? [] : result.urls;
      if (signal.aborted) return finish("cancelled");
    }

    // 3. Browser behind the egress proxy.
    const proxyUrl = await proxy.start();
    session = await openBrowserSession({
      proxyServer: proxyUrl,
      executablePath: options.chromium.executablePath,
      sandbox: options.chromium.sandbox,
      viewport: desktop,
      infoUrl: options.infoUrl,
    });
    const activeSession = session;
    signal.addEventListener(
      "abort",
      () => void activeSession.context.close().catch(() => undefined),
      { once: true },
    );
    log("browser ready", { browser: session.label });

    const extraPages: string[] = [];
    if (verification) {
      const meta = target.targetMetadata ?? {};
      for (const key of ["sourcePages", "pages"]) {
        const list = meta[key];
        if (Array.isArray(list))
          for (const u of list) if (typeof u === "string") extraPages.push(u);
      }
    }
    frontier = new Frontier({
      verifiedHost: target.verifiedHost,
      maxPages: verification ? 4 : Math.min(target.maxPages, options.maxPages),
      maxDepth: verification ? 0 : options.maxDepth,
      maxQueryVariants: 3,
      robots,
      respectRobots: target.respectRobots,
      crawlerToken: CRAWLER_TOKEN,
    });
    frontier.add(start, 0);
    for (const url of extraPages.slice(0, 3)) frontier.add(url, 0);
    if (frontier.skipped.some((p) => p.normalizedUrl === start))
      note("robots.txt disallows the start page.");

    const resourceFailures = new ResourceFailures();
    const perfSamples: PerfPageSample[] = [];
    const seoSamples: SeoPageSample[] = [];
    const headerSamples: SecurityPageSample[] = [];
    const mixedSamples: MixedContentSample[] = [];
    const linkSources = new Map<string, Array<{ page: string; text: string; download: boolean }>>();
    const visited = new Map<string, { status: number | null; error?: string }>();
    report({ phase: "crawling", pagesDiscovered: frontier.discovered });

    const processPage = async (item: FrontierItem) => {
      const isStart = item.normalizedUrl === start;
      const ctx = ctxFor(item.url, isStart && !verification);
      const record: PageRecord = {
        url: item.url,
        normalizedUrl: item.normalizedUrl,
        depth: item.depth,
        tested: false,
        findingsCount: 0,
      };
      pages.push(record);
      const before = findings.length;
      let visit: PageVisit | null = null;
      report({ currentUrl: item.url });
      try {
        visit = await visitPage(activeSession.context, item.url, {
          navigationTimeoutMs: options.navigationTimeoutMs,
          maxRequestsPerPage: options.maxRequestsPerPage,
          collectPerformance: checks.performance,
          skipMixedContentConsole: checks.security,
          wasBlocked: (host, port) => proxy.wasBlocked(host, port),
        });
        record.statusCode = visit.status ?? undefined;
        record.finalUrl = visit.finalUrl;
        record.title = visit.title || undefined;
        record.loadMs = visit.loadMs;
        visited.set(item.normalizedUrl, { status: visit.status, error: visit.navigationError });

        if (visit.navigationError) {
          if (signal.aborted) return;
          if (isStart || verification)
            findings.push(
              unreachableFinding(
                item.url,
                isStart && !verification,
                visit.navigationError,
                desktopLabel,
                activeSession.label,
              ),
            );
          errors.push({ url: item.url, code: "NAVIGATION_FAILED", message: visit.navigationError });
          return;
        }
        record.tested = true;
        if (visit.status !== null || visit.timedOut) anyPageLoaded = true;
        if (visit.crashed) {
          findings.push(crashFinding(ctx));
          return;
        }
        if (visit.timedOut) findings.push(timeoutFinding(ctx, options.navigationTimeoutMs));
        findings.push(...statusFindings(ctx, visit));
        if (!isStart) findings.push(...redirectChainFinding(ctx, visit.redirectChain));
        findings.push(...javascriptFindings(ctx, visit));
        findings.push(...privateRequestFindings(ctx, visit));
        resourceFailures.add(item.url, visit.failedRequests);
        if (visit.requestBudgetExceeded)
          note("Some pages made more requests than the per-page limit and were cut short.");

        for (const link of visit.links) {
          const normalized = normalizeUrl(link.href);
          if (!normalized) continue;
          const sources = linkSources.get(normalized) ?? [];
          if (sources.length < 10 && !sources.some((s) => s.page === item.url))
            sources.push({ page: item.url, text: link.text, download: link.download });
          linkSources.set(normalized, sources);
          if (!verification) frontier!.add(normalized, item.depth + 1);
        }
        report({ pagesDiscovered: frontier!.discovered });

        const page = visit.page;
        if (!visit.isHtml || page.isClosed() || (visit.status ?? 0) >= 400 || signal.aborted)
          return;

        // Passive checks read the page right after load, before axe and resizing disturb it.
        if (checks.performance) {
          const probe = (await page
            .evaluate(PERF_READ_PROBE)
            .catch(() => null)) as PerfProbeResult | null;
          if (probe) perfSamples.push({ url: item.url, probe, resources: visit.resources });
        }
        if (checks.seo) {
          const probe = (await page.evaluate(SEO_PROBE).catch(() => null)) as SeoProbeResult | null;
          if (probe)
            seoSamples.push({
              url: item.url,
              isStartPage: isStart,
              probe,
              xRobotsTag: visit.headers["x-robots-tag"],
            });
        }
        if (checks.security) {
          headerSamples.push({
            url: item.url,
            isHttps: visit.finalUrl.startsWith("https:"),
            headerList: visit.headerList,
          });
          const mixed = (await page
            .evaluate(MIXED_CONTENT_PROBE)
            .catch(() => null)) as MixedContentProbeResult | null;
          if (mixed && (mixed.active.length > 0 || mixed.passive.length > 0))
            mixedSamples.push({ url: item.url, ...mixed });
        }

        try {
          const violations = await runAxe(page);
          if (violations === null) axeUnavailable = true;
          else findings.push(...axeFindings(ctx, violations));
        } catch (error) {
          errors.push({ url: item.url, code: "AXE_FAILED", message: messageOf(error) });
        }
        try {
          const probe = (await page.evaluate(INTERACTION_PROBE)) as InteractionProbeResult;
          findings.push(...interactionFindings(ctx, probe));
        } catch (error) {
          errors.push({
            url: item.url,
            code: "INTERACTION_CHECK_FAILED",
            message: messageOf(error),
          });
        }

        // Attach a desktop screenshot to this page's findings so far.
        const pageFindings = findings.slice(before);
        if (pageFindings.length > 0) {
          const key = await capture(page);
          if (key) {
            for (const finding of pageFindings) {
              if (finding.evidence.length >= 10) continue;
              finding.evidence.push({
                kind: "screenshot",
                summary: `Screenshot of ${pathOf(item.url)} at ${desktopLabel}`,
              });
              (finding.attachments ??= []).push({
                evidenceIndex: finding.evidence.length - 1,
                key,
              });
            }
          }
        }

        // Responsive checks: resize the already-loaded page (lighter than reloading).
        const measurements: ViewportMeasurement[] = [];
        let menu: MenuToggleResult | null = null;
        for (const viewport of options.viewports) {
          if (page.isClosed() || signal.aborted) break;
          if (viewport !== desktop) {
            await page.setViewportSize({ width: viewport.width, height: viewport.height });
            await page.evaluate(
              "new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(r); }); })",
            );
            await sleep(250);
          }
          const result = (await page.evaluate(
            `${RESPONSIVE_PROBE}(${viewport.width <= 480})`,
          )) as ResponsiveProbeResult;
          const measurement: ViewportMeasurement = { viewport, result };
          if (result.scrollWidth > result.viewportWidth + 1 && viewport.width < desktop.width) {
            measurement.screenshotKey = await capture(page);
          }
          measurements.push(measurement);
          if (viewport.width === smallestWidth && viewport.width <= 480)
            menu = await checkMenuToggle(page);
        }
        findings.push(...responsiveFindings(ctx, measurements, menu));

        // Loading indicators: judged at least a few seconds after load.
        if (!page.isClosed() && !signal.aborted) {
          const elapsed = Date.now() - visit.loadedAt;
          if (elapsed < LOADING_CHECK_DELAY_MS) await sleep(LOADING_CHECK_DELAY_MS - elapsed);
          const loading = (await page.evaluate(LOADING_PROBE)) as LoadingProbeResult[];
          findings.push(...loadingFindings(ctx, loading, Date.now() - visit.loadedAt));
        }
      } catch (error) {
        if (!signal.aborted)
          errors.push({ url: item.url, code: "PAGE_CHECK_FAILED", message: messageOf(error) });
      } finally {
        record.findingsCount = findings.length - before;
        if (visit && !visit.page.isClosed()) await visit.page.close().catch(() => undefined);
        // Sitemap pages queue after the homepage's own links, so navigation comes first.
        if (isStart && sitemapSeeds.length > 0) {
          for (const url of sitemapSeeds) frontier!.add(url, 1);
          sitemapSeeds = [];
        }
        report({ pagesTested: pages.filter((p) => p.tested).length });
      }
    };

    // Bounded concurrency over the frontier.
    const active = new Set<Promise<void>>();
    while (!signal.aborted) {
      const item = frontier.next();
      if (!item) {
        if (active.size === 0) break;
        await Promise.race(active);
        continue;
      }
      const task: Promise<void> = processPage(item).finally(() => active.delete(task));
      active.add(task);
      if (active.size >= options.concurrency) await Promise.race(active);
    }
    await Promise.allSettled(active);
    if (signal.aborted) return finish("cancelled");

    // 4. Link checks.
    report({ phase: "link_checks", currentUrl: undefined });
    const verificationTarget =
      typeof target.targetMetadata?.targetUrl === "string"
        ? normalizeUrl(target.targetMetadata.targetUrl)
        : null;
    const internal: string[] = [];
    const external: string[] = [];
    for (const url of linkSources.keys()) {
      if (verification && url !== verificationTarget) continue;
      if (isStateChangingUrl(url)) continue; // never request logout/delete-style links, not even with HEAD
      if (isInScope(url, target.verifiedHost)) {
        if (!visited.has(url)) internal.push(url);
      } else external.push(url);
    }
    const budget = options.maxLinkChecks;
    const toCheck = [...internal.slice(0, budget)];
    if (options.checkExternalLinks || verification)
      toCheck.push(...external.slice(0, Math.max(0, budget - toCheck.length)));
    if (internal.length + external.length > toCheck.length && !verification) {
      note(
        `Checked ${toCheck.length} of ${internal.length + (options.checkExternalLinks ? external.length : 0)} links (limit ${budget}).`,
      );
    }
    const results =
      toCheck.length > 0
        ? await checkLinks(toCheck, { policy: options.policy, userAgent, signal, concurrency: 4 })
        : new Map<string, LinkCheckResult>();
    linksChecked = results.size;

    for (const [url, sources] of linkSources) {
      const isInternal = isInScope(url, target.verifiedHost);
      let result: LinkCheckResult | undefined;
      const visitedPage = visited.get(url);
      if (visitedPage) {
        if (visitedPage.status === 404 || visitedPage.status === 410)
          result = { url, status: visitedPage.status };
        else if (visitedPage.status === null && visitedPage.error)
          result = { url, errorCode: "NETWORK_ERROR", error: visitedPage.error };
      } else {
        result = results.get(url);
      }
      if (!result) continue;
      if (isInternal ? isBrokenInternal(result) : isBrokenExternal(result)) {
        findings.push(linkFindings(url, result, sources, isInternal, desktopLabel));
      }
    }

    findings.push(...resourceFailures.findings(activeSession.label, desktopLabel));

    // 5. Passive security, performance and SEO analysis of what the crawl collected.
    const labels = { browser: activeSession.label, viewport: desktopLabel };
    if (checks.security) {
      const result = securityFindings(
        { startUrl: start, isLoopback, certificate, httpVariant, securityTxt, ...labels },
        headerSamples,
        mixedSamples,
      );
      findings.push(...result.findings);
      securitySummary = result.summary;
    }
    if (checks.performance) {
      const result = performanceFindings(perfSamples, labels);
      findings.push(...result.findings);
      performanceSummary = result.summary;
      for (const record of pages) {
        const metrics = result.metrics.get(record.url);
        if (metrics) record.metrics = metrics;
      }
    }
    if (checks.seo) {
      const brokenCanonicals = await checkCanonicals(seoSamples, visited, results);
      const result = seoFindings(
        {
          startUrl: start,
          verifiedHost: target.verifiedHost,
          robotsTxt: robotsStatus,
          sitemap,
          brokenCanonicals,
          ...labels,
        },
        seoSamples,
      );
      findings.push(...result.findings);
      seoSummary = result.summary;
    }
    if (signal.aborted) return finish("cancelled");

    if (axeUnavailable) {
      note("Accessibility checks were skipped because axe-core is not installed in this worker.");
      errors.push({ code: "AXE_UNAVAILABLE", message: "axe-core is not installed" });
    }
    if (pages.some((p) => !p.tested)) partialReason = true;
    findings = findings.slice(0, 1_500);
    report({ phase: "saving" });
    return finish(partialReason ? "partial" : "completed");
  } catch (error) {
    if (signal.aborted) return finish("cancelled");
    log("scan failed", { error: messageOf(error) });
    fatal = { code: "SCAN_ERROR", message: `The scan stopped unexpectedly: ${messageOf(error)}` };
    return finish("failed");
  } finally {
    await closeBrowserSession(session);
    await proxy.stop();
  }
}

/**
 * Presses a mobile menu button that declares aria-expanded + aria-controls
 * (and is not a submit button or link), checks that something opened, then
 * presses it again to restore the page.
 */
async function checkMenuToggle(page: Page): Promise<MenuToggleResult | null> {
  const found = (await page.evaluate(MENU_FIND_PROBE).catch(() => null)) as {
    label: string;
    selector: string;
  } | null;
  if (!found) return null;
  const before = page.url();
  const locator = page.locator('[data-bugradar-menu-probe="1"]').first();
  try {
    await locator.click({ timeout: 3_000 });
    await sleep(600);
    if (page.url() !== before) return null;
    const after = (await page.evaluate(MENU_CHECK_PROBE)) as {
      expanded: string | null;
      targetVisible: boolean;
    } | null;
    const opened = Boolean(after && (after.expanded === "true" || after.targetVisible));
    if (opened) await locator.click({ timeout: 3_000 }).catch(() => undefined);
    return { label: found.label, selector: found.selector, opened };
  } catch {
    return null;
  } finally {
    if (!page.isClosed()) await page.evaluate(MENU_CLEANUP_PROBE).catch(() => undefined);
  }
}
