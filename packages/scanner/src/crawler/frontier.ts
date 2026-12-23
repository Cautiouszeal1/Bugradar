import {
  isInScope,
  isPathAllowed,
  isProbablyHtmlUrl,
  isStateChangingUrl,
  normalizeUrl,
  type Robots,
  urlPathKey,
} from "@bugradar/shared";

import type { PageRecord } from "../engine/types";

export interface FrontierItem {
  url: string;
  normalizedUrl: string;
  depth: number;
}

export interface FrontierOptions {
  verifiedHost: string;
  maxPages: number;
  maxDepth: number;
  maxQueryVariants: number;
  robots: Robots;
  respectRobots: boolean;
  crawlerToken: string;
}

/**
 * Breadth-first, same-site URL frontier with deduplication, depth and page
 * limits, a cap on query-string variants of one path, robots.txt rules and a
 * guard against state-changing links.
 */
export class Frontier {
  private readonly queue: FrontierItem[] = [];
  private readonly seen = new Set<string>();
  private readonly variants = new Map<string, number>();
  private handedOut = 0;
  readonly skipped: PageRecord[] = [];

  constructor(private readonly options: FrontierOptions) {}

  /** Returns why a URL was not queued, or null if it was. */
  add(rawUrl: string, depth: number): string | null {
    const normalized = normalizeUrl(rawUrl);
    if (!normalized) return "unsupported URL";
    if (this.seen.has(normalized)) return "duplicate";
    if (!isInScope(normalized, this.options.verifiedHost)) return "out of scope";
    if (!isProbablyHtmlUrl(normalized)) return "not a page";
    this.seen.add(normalized);

    const skip = (reason: string) => {
      if (this.skipped.length < 200) {
        this.skipped.push({
          url: rawUrl,
          normalizedUrl: normalized,
          depth,
          tested: false,
          skipReason: reason,
          findingsCount: 0,
        });
      }
      return reason;
    };
    if (depth > this.options.maxDepth) return skip("deeper than the crawl depth limit");
    if (isStateChangingUrl(normalized))
      return skip("link looks like it changes state (logout, delete…)");
    const u = new URL(normalized);
    if (
      this.options.respectRobots &&
      !isPathAllowed(this.options.robots, this.options.crawlerToken, `${u.pathname}${u.search}`)
    ) {
      return skip("disallowed by robots.txt");
    }
    const pathKey = urlPathKey(normalized);
    const count = this.variants.get(pathKey) ?? 0;
    if (u.search && count >= this.options.maxQueryVariants)
      return skip("too many query-string variants of this path");
    this.variants.set(pathKey, count + 1);
    this.queue.push({ url: normalized, normalizedUrl: normalized, depth });
    return null;
  }

  next(): FrontierItem | undefined {
    if (this.handedOut >= this.options.maxPages) return undefined;
    const item = this.queue.shift();
    if (item) this.handedOut += 1;
    return item;
  }

  /** URLs queued but never visited because the page limit was reached. */
  leftovers(): PageRecord[] {
    return this.queue.slice(0, 200).map((item) => ({
      url: item.url,
      normalizedUrl: item.normalizedUrl,
      depth: item.depth,
      tested: false,
      skipReason: "page limit reached",
      findingsCount: 0,
    }));
  }

  get discovered(): number {
    return this.seen.size;
  }

  hasSeen(url: string): boolean {
    const normalized = normalizeUrl(url);
    return normalized !== null && this.seen.has(normalized);
  }
}
