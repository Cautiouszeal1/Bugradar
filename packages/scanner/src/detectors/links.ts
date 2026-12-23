// Link checks: internal and external targets checked with the SSRF-safe
// fetcher (HEAD, falling back to GET), then turned into findings that list
// the pages linking to each broken target.

import { isDownloadUrl, pathOf, plural } from "@bugradar/shared";
import {
  EgressBlockedError,
  type NetworkPolicy,
  safeFetch,
  SafeFetchError,
} from "@bugradar/shared/server";

import type { CollectedFinding } from "../engine/types";
import { makeFinding } from "../findings/make";

export interface LinkCheckResult {
  url: string;
  status?: number;
  errorCode?: string;
  error?: string;
  blocked?: boolean;
}

export async function checkLink(
  url: string,
  options: { policy: NetworkPolicy; userAgent: string; signal?: AbortSignal; timeoutMs?: number },
): Promise<LinkCheckResult> {
  const common = {
    policy: options.policy,
    userAgent: options.userAgent,
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? 8_000,
    maxRedirects: 5,
  };
  try {
    let response = await safeFetch(url, { ...common, method: "HEAD" });
    if ([400, 403, 405, 501].includes(response.status)) {
      response = await safeFetch(url, { ...common, method: "GET", maxBytes: 16_384 });
    }
    return { url, status: response.status };
  } catch (error) {
    if (error instanceof EgressBlockedError)
      return { url, blocked: true, errorCode: "BLOCKED", error: error.reason };
    if (error instanceof SafeFetchError)
      return { url, errorCode: error.code, error: error.message };
    return {
      url,
      errorCode: "NETWORK_ERROR",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function checkLinks(
  urls: readonly string[],
  options: { policy: NetworkPolicy; userAgent: string; signal?: AbortSignal; concurrency?: number },
): Promise<Map<string, LinkCheckResult>> {
  const results = new Map<string, LinkCheckResult>();
  const queue = [...urls];
  const workers = Array.from(
    { length: Math.min(options.concurrency ?? 4, queue.length) },
    async () => {
      while (queue.length > 0 && !options.signal?.aborted) {
        const url = queue.shift()!;
        results.set(url, await checkLink(url, options));
      }
    },
  );
  await Promise.all(workers);
  return results;
}

export function isBrokenInternal(result: LinkCheckResult): boolean {
  if (result.blocked) return false;
  if (result.status !== undefined)
    return result.status === 404 || result.status === 410 || result.status >= 500;
  return result.errorCode !== "TIMEOUT" && result.errorCode !== undefined;
}

export function isBrokenExternal(result: LinkCheckResult): boolean {
  if (result.blocked) return true; // public page linking to a private/local address
  if (result.status !== undefined) return result.status === 404 || result.status === 410;
  return result.errorCode === "DNS_ERROR";
}

function describe(result: LinkCheckResult): string {
  if (result.blocked) return `points to a private or local address (${result.error ?? "blocked"})`;
  if (result.status !== undefined) return `HTTP ${result.status}`;
  return result.error ?? result.errorCode ?? "failed";
}

export function linkFindings(
  target: string,
  result: LinkCheckResult,
  sources: readonly { page: string; text: string; download: boolean }[],
  internal: boolean,
  viewport: string,
): CollectedFinding {
  const first = sources[0]!;
  const download = isDownloadUrl(target) || sources.some((s) => s.download);
  const problem = describe(result);
  const pages = sources.map((s) => s.page);
  const detector = download
    ? "broken-download-link"
    : internal
      ? "broken-internal-link"
      : "broken-external-link";
  return makeFinding({
    detector,
    category: "availability",
    title:
      `${download ? "Download link" : internal ? "Broken link" : "Broken external link"}: ${internal ? pathOf(target) : target}`.slice(
        0,
        200,
      ),
    description: `${plural(new Set(pages).size, "page")} link to ${target}, which ${problem.startsWith("HTTP") ? `returns ${problem}` : problem}.${
      internal
        ? ""
        : " External sites sometimes block automated checks, so confirm this in a browser."
    }`,
    severity: download || internal ? "medium" : "low",
    confidence: internal || result.blocked ? "confirmed" : "likely",
    url: first.page,
    key: [target],
    siteWide: true,
    steps: [
      `Open ${first.page}.`,
      `Click the link${first.text ? ` "${first.text}"` : ""} to ${target}.`,
    ],
    expected: "The linked page or file loads.",
    actual: problem,
    remediation: internal
      ? "Restore the target page, redirect the old URL to its replacement, or update the links."
      : "Update or remove the link; the external page has moved or no longer exists.",
    evidence: [
      {
        kind: "http",
        summary: `${target}: ${problem}. Linked from ${pages.slice(0, 3).map(pathOf).join(", ")}${pages.length > 3 ? "…" : ""}`,
        redactedDetails: {
          targetUrl: target,
          status: result.status,
          error: result.error,
          sourcePages: pages.slice(0, 10),
        },
      },
    ],
    metadata: { targetUrl: target, sourcePages: pages.slice(0, 10), internal },
    viewport,
  });
}
