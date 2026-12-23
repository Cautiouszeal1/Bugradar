import { setTimeout as sleep } from "node:timers/promises";

import {
  ALLOW_ALL_ROBOTS,
  CRAWLER_TOKEN,
  CRAWLER_VERSION,
  DISALLOW_ALL_ROBOTS,
  isInScope,
  isStateChangingUrl,
  normalizeUrl,
  parseRobotsTxt,
  pathOf,
  type Robots,
  type ScanSummary,
  type Viewport,
} from "@bugradar/shared";
import { EgressBlockedError, safeFetch, SafeFetchError, sha1Hex } from "@bugradar/shared/server";
import type { Page } from "playwright";

import {
  INTERACTION_PROBE,
  type InteractionProbeResult,
  LOADING_PROBE,
  type LoadingProbeResult,
  MENU_CHECK_PROBE,
  MENU_CLEANUP_PROBE,
  MENU_FIND_PROBE,
  RESPONSIVE_PROBE,
  type ResponsiveProbeResult,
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

    // 2. robots.txt
    let robots: Robots = ALLOW_ALL_ROBOTS;
    if (target.respectRobots) {
      try {
        const response = await safeFetch(new URL("/robots.txt", start).toString(), {
          policy: options.policy,
          userAgent,
          signal,
          maxBytes: 512_000,
          timeoutMs: 8_000,
        });
        if (response.status >= 200 && response.status < 300)
          robots = parseRobotsTxt(response.body.toString("utf8"));
        else if (response.status >= 500) {
          robots = DISALLOW_ALL_ROBOTS;
          note(
            `robots.txt returned HTTP ${response.status}. Following RFC 9309, nothing was crawled. If you own the site, turn off "Respect robots.txt" in the website settings to scan anyway.`,
          );
        }
      } catch (error) {
        if (signal.aborted) return finish("cancelled");
        robots = DISALLOW_ALL_ROBOTS;
        note(
          `robots.txt could not be fetched (${messageOf(error)}). Following RFC 9309, nothing was crawled. Turn off "Respect robots.txt" in the website settings to scan anyway.`,
        );
      }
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
