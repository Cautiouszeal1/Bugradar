// Search and sharing checks (category "seo"): titles, descriptions, canonical
// tags, indexing directives, the mobile viewport tag, structured data,
// robots.txt and the XML sitemap. Missing alt text, document language and
// heading-one checks come from axe-core and aren't repeated here.

import { type CheckItem, pathOf, plural, type SeoSummary } from "@bugradar/shared";

import type { SeoProbeResult } from "../browser/probes";
import type { CollectedFinding } from "../engine/types";
import { makeFinding, openStep } from "../findings/make";

export interface SeoPageSample {
  url: string;
  isStartPage: boolean;
  probe: SeoProbeResult;
  /** X-Robots-Tag response header, if any. */
  xRobotsTag?: string;
}

export interface SeoSiteContext {
  startUrl: string;
  verifiedHost: string;
  robotsTxt: "ok" | "missing" | "error" | "not-checked";
  sitemap: { status: "ok" | "missing" | "invalid" | "not-checked"; url?: string; urls?: number };
  /** Canonical targets that answered with an error (url → status or error). */
  brokenCanonicals: Map<string, string>;
  browser: string;
  viewport: string;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

export function seoFindings(
  ctx: SeoSiteContext,
  pages: readonly SeoPageSample[],
): { findings: CollectedFinding[]; summary: SeoSummary } {
  const findings: CollectedFinding[] = [];
  const checks: CheckItem[] = [];
  const labels = { browser: ctx.browser, viewport: ctx.viewport };
  const site = hostOf(ctx.startUrl);
  const missingTitle: string[] = [];
  const missingDescription: string[] = [];
  const noViewport: string[] = [];
  const badCanonical: string[] = [];
  const invalidData: string[] = [];
  const byTitle = new Map<string, string[]>();
  const byDescription = new Map<string, string[]>();
  let startNoindex = false;

  for (const page of pages) {
    const p = page.probe;
    const common = {
      category: "seo" as const,
      url: page.url,
      ...labels,
      steps: [openStep(page.url, ctx.viewport), "View the page source and look at the <head>."],
    };
    const title = (p.title ?? "").trim();
    if (!title) {
      missingTitle.push(page.url);
      findings.push(
        makeFinding({
          ...common,
          detector: "seo-title-missing",
          title: "Page has no title",
          description:
            "Search results, browser tabs and bookmarks show the <title>. Without one, search engines invent a title from the page content, or show the address.",
          severity: "medium",
          confidence: "confirmed",
          expected: "A unique, descriptive <title> of about 30–60 characters.",
          actual: "No <title>, or an empty one.",
          remediation:
            'Add a <title> that names the page and the site, for example "Pricing | Example".',
        }),
      );
    } else {
      const list = byTitle.get(title.toLowerCase()) ?? [];
      list.push(page.url);
      byTitle.set(title.toLowerCase(), list);
      if (title.length < 10 || title.length > 65)
        findings.push(
          makeFinding({
            ...common,
            detector: "seo-title-length",
            title:
              title.length < 10
                ? "Page title is very short"
                : "Page title is long and will be cut off",
            description: `The title "${title.slice(0, 90)}" is ${title.length} characters. Search engines show roughly the first 60.`,
            severity: "info",
            confidence: "confirmed",
            remediation: "Aim for 30–60 characters with the most important words first.",
            key: [title.length < 10 ? "short" : "long"],
          }),
        );
    }

    const description = (p.description ?? "").trim();
    if (!description) {
      missingDescription.push(page.url);
      findings.push(
        makeFinding({
          ...common,
          detector: "seo-description-missing",
          title: "Page has no meta description",
          description:
            "Search engines often use the meta description as the snippet under the title. Without one, they pick text from the page, which may not sell the page well.",
          severity: "low",
          confidence: "confirmed",
          expected: 'A <meta name="description"> of about 70–160 characters.',
          actual: "No meta description.",
          remediation:
            "Add a short summary of what the page offers, written for people scanning search results.",
        }),
      );
    } else {
      const list = byDescription.get(description.toLowerCase()) ?? [];
      list.push(page.url);
      byDescription.set(description.toLowerCase(), list);
      if (description.length < 50 || description.length > 165)
        findings.push(
          makeFinding({
            ...common,
            detector: "seo-description-length",
            title:
              description.length < 50
                ? "Meta description is very short"
                : "Meta description is long and will be cut off",
            description: `The description is ${description.length} characters. Search engines show roughly 120–160.`,
            severity: "info",
            confidence: "confirmed",
            remediation: "Aim for 70–160 characters.",
            key: [description.length < 50 ? "short" : "long"],
          }),
        );
    }

    if (p.viewport === null) {
      noViewport.push(page.url);
      findings.push(
        makeFinding({
          ...common,
          detector: "seo-viewport-missing",
          title: "No mobile viewport tag",
          description:
            "Without <meta name=\"viewport\">, phones render the page at desktop width and shrink it, so text is tiny and Google's mobile-first indexing sees a page that isn't mobile-friendly.",
          severity: "medium",
          confidence: "confirmed",
          expected: '<meta name="viewport" content="width=device-width, initial-scale=1">',
          actual: "No viewport meta tag.",
          remediation:
            'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the <head>.',
        }),
      );
    }

    if (p.canonicals.length > 1) {
      badCanonical.push(page.url);
      findings.push(
        makeFinding({
          ...common,
          detector: "seo-canonical-multiple",
          title: `Page declares ${p.canonicals.length} canonical URLs`,
          description: `Conflicting canonical tags (${p.canonicals.slice(0, 3).map(pathOf).join(", ")}) make search engines ignore all of them.`,
          severity: "low",
          confidence: "confirmed",
          remediation: 'Keep exactly one <link rel="canonical"> per page.',
        }),
      );
    } else if (
      p.canonicals.length === 1 &&
      hostOf(p.canonicals[0]!) &&
      hostOf(p.canonicals[0]!) !== site
    ) {
      findings.push(
        makeFinding({
          ...common,
          detector: "seo-canonical-offsite",
          title: "Canonical URL points to another domain",
          description: `The canonical tag points to ${p.canonicals[0]}, so search engines are asked to index that domain instead of this page. That is right for syndicated content and wrong for everything else.`,
          severity: "info",
          confidence: "likely",
          remediation:
            "Point the canonical tag at this page's own preferred URL unless the content really belongs to the other domain.",
        }),
      );
    }
    const broken = p.canonicals.find((c) => ctx.brokenCanonicals.has(c));
    if (broken) {
      badCanonical.push(page.url);
      findings.push(
        makeFinding({
          ...common,
          detector: "seo-canonical-broken",
          title: "Canonical URL doesn't load",
          description: `The canonical tag points to ${broken}, which returned ${ctx.brokenCanonicals.get(broken)}. Search engines may drop the page from results.`,
          severity: "low",
          confidence: "confirmed",
          remediation: "Point the canonical tag at a URL that returns HTTP 200.",
        }),
      );
    }

    const robots = `${p.robots ?? ""},${page.xRobotsTag ?? ""}`.toLowerCase();
    if (/\bnoindex\b/.test(robots)) {
      if (page.isStartPage) startNoindex = true;
      findings.push(
        makeFinding({
          ...common,
          detector: "seo-noindex",
          title: page.isStartPage
            ? "Homepage asks search engines not to index it"
            : "Page asks search engines not to index it",
          description: `The page sends noindex (${p.robots ? `meta robots "${p.robots}"` : `X-Robots-Tag "${page.xRobotsTag}"`}), so it won't appear in search results. That is often left over from a staging site.`,
          severity: page.isStartPage ? "medium" : "info",
          confidence: "likely",
          remediation: "Remove noindex from pages that should be found in search.",
        }),
      );
    }

    if (p.h1Count > 1)
      findings.push(
        makeFinding({
          ...common,
          detector: "seo-h1-multiple",
          title: `Page has ${p.h1Count} top-level headings (h1)`,
          description:
            "One clear <h1> per page helps search engines and screen-reader users understand what the page is about.",
          severity: "info",
          confidence: "confirmed",
          remediation: "Keep one <h1> for the page's main topic and use <h2>–<h6> below it.",
        }),
      );

    if (p.jsonLdErrors.length > 0) {
      invalidData.push(page.url);
      findings.push(
        makeFinding({
          ...common,
          detector: "seo-structured-data-invalid",
          title: "Structured data (JSON-LD) can't be parsed",
          description: `${plural(p.jsonLdErrors.length, "JSON-LD block")} on this page isn't valid JSON (${p.jsonLdErrors[0]}), so search engines ignore it and rich results won't show.`,
          severity: "low",
          confidence: "confirmed",
          remediation:
            "Fix the JSON syntax (trailing commas and unescaped quotes are common) and test it with Google's Rich Results Test.",
          evidence: [{ kind: "dom", summary: p.jsonLdErrors.join("; ").slice(0, 300) }],
        }),
      );
    }
  }

  // Duplicates are keyed by the shared text, not the page list, so a fix
  // verification that revisits only a few of the pages still recognises them.
  const duplicateGroups = [...byTitle.entries()].filter(([, g]) => g.length > 1);
  for (const [text, group] of duplicateGroups.slice(0, 10)) {
    findings.push(
      makeFinding({
        detector: "seo-duplicate-title",
        category: "seo",
        title: `${group.length} pages share the same title`,
        description: `These pages use an identical <title>, so search results can't tell them apart: ${group.slice(0, 5).map(pathOf).join(", ")}.`,
        severity: "low",
        confidence: "confirmed",
        url: group[0]!,
        siteWide: true,
        key: [text],
        ...labels,
        remediation: "Give each page a title that describes its own content.",
        metadata: { pages: group.slice(0, 20) },
      }),
    );
  }
  const duplicateDescriptions = [...byDescription.entries()].filter(([, g]) => g.length > 1);
  for (const [text, group] of duplicateDescriptions.slice(0, 10)) {
    findings.push(
      makeFinding({
        detector: "seo-duplicate-description",
        category: "seo",
        title: `${group.length} pages share the same meta description`,
        description: `Identical descriptions on ${group.slice(0, 5).map(pathOf).join(", ")} make the search snippets look the same.`,
        severity: "info",
        confidence: "confirmed",
        url: group[0]!,
        siteWide: true,
        key: [text],
        ...labels,
        remediation: "Write a description for each page.",
        metadata: { pages: group.slice(0, 20) },
      }),
    );
  }

  const start = pages.find((p) => p.isStartPage);
  if (start && (!start.probe.ogTitle || !start.probe.ogImage)) {
    findings.push(
      makeFinding({
        detector: "seo-open-graph-missing",
        category: "seo",
        title: "No social sharing preview tags on the homepage",
        description: `The homepage is missing ${[!start.probe.ogTitle && "og:title", !start.probe.ogImage && "og:image"].filter(Boolean).join(" and ")}, so links shared on social networks and chat apps show a plain or broken preview.`,
        severity: "info",
        confidence: "confirmed",
        url: start.url,
        siteWide: true,
        ...labels,
        remediation:
          'Add Open Graph tags, for example <meta property="og:title" content="…"> and <meta property="og:image" content="https://…/preview.png">.',
      }),
    );
  }
  if (ctx.robotsTxt === "missing") {
    findings.push(
      makeFinding({
        detector: "seo-robots-missing",
        category: "seo",
        title: "No robots.txt file",
        description:
          'Search engines treat a missing robots.txt as "crawl everything", which is fine, but the file is also where you point them to your sitemap.',
        severity: "info",
        confidence: "confirmed",
        url: new URL("/robots.txt", ctx.startUrl).toString(),
        siteWide: true,
        ...labels,
        remediation: "Publish /robots.txt with at least a Sitemap: line.",
      }),
    );
  }
  if (ctx.sitemap.status === "missing" || ctx.sitemap.status === "invalid") {
    findings.push(
      makeFinding({
        detector: `seo-sitemap-${ctx.sitemap.status}`,
        category: "seo",
        title:
          ctx.sitemap.status === "missing" ? "No XML sitemap found" : "XML sitemap can't be read",
        description:
          ctx.sitemap.status === "missing"
            ? "Neither robots.txt nor /sitemap.xml points to a sitemap. A sitemap helps search engines find every page, especially new or rarely linked ones."
            : `${ctx.sitemap.url ?? "The sitemap"} didn't return a valid <urlset> or <sitemapindex> document.`,
        severity: ctx.sitemap.status === "missing" ? "info" : "low",
        confidence: "confirmed",
        url: ctx.sitemap.url ?? new URL("/sitemap.xml", ctx.startUrl).toString(),
        siteWide: true,
        ...labels,
        remediation:
          "Generate /sitemap.xml (most frameworks and CMSs can) and add Sitemap: https://your-site/sitemap.xml to robots.txt.",
      }),
    );
  }

  const n = pages.length;
  const state = (failing: number, warnOnly = false): CheckItem["state"] =>
    n === 0 ? "n/a" : failing === 0 ? "pass" : warnOnly ? "warn" : "fail";
  checks.push({
    id: "titles",
    label: "Every page has a title",
    state: state(missingTitle.length),
    detail: missingTitle.length ? `${missingTitle.length} missing` : undefined,
  });
  checks.push({
    id: "unique-titles",
    label: "Titles are unique",
    state: state(duplicateGroups.length, true),
  });
  checks.push({
    id: "descriptions",
    label: "Meta descriptions",
    state: state(missingDescription.length, true),
    detail: missingDescription.length ? `${missingDescription.length} missing` : undefined,
  });
  checks.push({ id: "viewport", label: "Mobile viewport tag", state: state(noViewport.length) });
  checks.push({
    id: "canonical",
    label: "Canonical tags valid",
    state: state(badCanonical.length),
  });
  checks.push({
    id: "indexable",
    label: "Homepage can be indexed",
    state: n === 0 ? "n/a" : startNoindex ? "fail" : "pass",
  });
  checks.push({
    id: "structured-data",
    label: "Structured data parses",
    state: state(invalidData.length),
  });
  checks.push({
    id: "social",
    label: "Social preview tags",
    state: !start ? "n/a" : start.probe.ogTitle && start.probe.ogImage ? "pass" : "warn",
  });
  checks.push({
    id: "robots",
    label: "robots.txt",
    state: ctx.robotsTxt === "ok" ? "pass" : ctx.robotsTxt === "missing" ? "warn" : "n/a",
  });
  checks.push({
    id: "sitemap",
    label: "XML sitemap",
    state:
      ctx.sitemap.status === "ok"
        ? "pass"
        : ctx.sitemap.status === "missing"
          ? "warn"
          : ctx.sitemap.status === "invalid"
            ? "fail"
            : "n/a",
    detail:
      ctx.sitemap.status === "ok" && ctx.sitemap.urls ? `${ctx.sitemap.urls} URLs` : undefined,
  });

  return { findings, summary: { pagesChecked: n, checks } };
}

/** Extracts <loc> URLs from a sitemap or sitemap index (no XML parser needed for this). */
export function parseSitemap(xml: string): {
  kind: "urlset" | "index" | "invalid";
  locs: string[];
} {
  const head = xml.slice(0, 4096).toLowerCase();
  const kind = head.includes("<sitemapindex")
    ? "index"
    : head.includes("<urlset")
      ? "urlset"
      : "invalid";
  if (kind === "invalid") return { kind, locs: [] };
  const locs: string[] = [];
  for (const match of xml.matchAll(
    /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)\s*(?:\]\]>)?\s*<\/loc>/gi,
  )) {
    const value = match[1]!.replace(/&amp;/g, "&");
    if (/^https?:\/\//i.test(value)) locs.push(value);
    if (locs.length >= 5_000) break;
  }
  return { kind, locs };
}
