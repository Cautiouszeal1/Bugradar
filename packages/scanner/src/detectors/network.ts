// Failed subresources, grouped across the whole scan by resource URL so one
// broken asset used on every page becomes one finding listing its pages.

import { normalizeUrl, pathOf } from "@bugradar/shared";

import type { FailedRequest } from "../browser/visit";
import type { CollectedFinding } from "../engine/types";
import { makeFinding } from "../findings/make";

const TRACKED = new Set([
  "document",
  "script",
  "stylesheet",
  "image",
  "font",
  "fetch",
  "xhr",
  "media",
]);

interface ResourceIssue {
  url: string;
  resourceType: string;
  status?: number;
  failure?: string;
  pages: string[];
}

export class ResourceFailures {
  private readonly issues = new Map<string, ResourceIssue>();

  add(pageUrl: string, failures: readonly FailedRequest[]) {
    for (const failure of failures) {
      if (failure.blocked || !TRACKED.has(failure.resourceType)) continue;
      const key = `${failure.resourceType}|${normalizeUrl(failure.url) ?? failure.url}`;
      const existing = this.issues.get(key);
      if (existing) {
        if (!existing.pages.includes(pageUrl) && existing.pages.length < 10)
          existing.pages.push(pageUrl);
      } else if (this.issues.size < 200) {
        this.issues.set(key, { ...failure, pages: [pageUrl] });
      }
    }
  }

  findings(browser: string, viewport: string): CollectedFinding[] {
    const out: CollectedFinding[] = [];
    for (const issue of [...this.issues.values()].slice(0, 40)) {
      const problem = issue.status ? `HTTP ${issue.status}` : (issue.failure ?? "failed");
      const firstPage = issue.pages[0]!;
      const pagesText = issue.pages.length > 1 ? ` on ${issue.pages.length} pages` : "";
      const base = {
        url: firstPage,
        key: [issue.resourceType, normalizeUrl(issue.url) ?? issue.url],
        siteWide: true,
        steps: [
          `Open ${firstPage} in Chromium.`,
          `In the network panel, find the request for ${issue.url}.`,
        ],
        actual: `${problem} for ${issue.url}`,
        evidence: [
          {
            kind: "network" as const,
            summary: `${issue.resourceType} ${pathOf(issue.url)}: ${problem}${pagesText}`,
            redactedDetails: {
              resourceUrl: issue.url,
              resourceType: issue.resourceType,
              status: issue.status,
              failure: issue.failure,
              pages: issue.pages,
            },
          },
        ],
        metadata: { resourceUrl: issue.url, resourceType: issue.resourceType, pages: issue.pages },
        browser,
        viewport,
      };
      if (issue.resourceType === "image") {
        out.push(
          makeFinding({
            ...base,
            detector: "image-load-failure",
            category: "availability",
            title: `Image failed to load: ${pathOf(issue.url).slice(0, 100)}`,
            description: `An image on this page could not be loaded (${problem})${pagesText}. Visitors see a broken image or empty space.`,
            severity: "low",
            confidence: "confirmed",
            expected: "The image loads with HTTP 200.",
            remediation: "Restore the image file or update the reference to its current URL.",
          }),
        );
      } else if (issue.resourceType === "fetch" || issue.resourceType === "xhr") {
        const serious = !issue.status || issue.status >= 500;
        out.push(
          makeFinding({
            ...base,
            detector: "failed-api-request",
            category: "network",
            title: `${serious ? "API request failed" : "API request returned an error"}: ${pathOf(issue.url).slice(0, 100)}`,
            description: `A background request made by the page's JavaScript failed (${problem})${pagesText}. Features that depend on it may show errors or no data.`,
            severity: serious ? "medium" : "low",
            confidence: "confirmed",
            expected: "Background requests succeed.",
            remediation:
              "Check the endpoint's server logs and the request the page sends; handle the error in the UI if it can legitimately fail.",
          }),
        );
      } else {
        const important =
          issue.resourceType === "script" ||
          issue.resourceType === "stylesheet" ||
          issue.resourceType === "document";
        const label =
          issue.resourceType === "stylesheet"
            ? "Stylesheet"
            : issue.resourceType === "document"
              ? "Embedded frame"
              : issue.resourceType === "font"
                ? "Font"
                : issue.resourceType === "media"
                  ? "Media file"
                  : "Script";
        out.push(
          makeFinding({
            ...base,
            detector: "failed-resource",
            category: "network",
            title: `${label} failed to load: ${pathOf(issue.url).slice(0, 100)}`,
            description: `${label} could not be loaded (${problem})${pagesText}. ${
              issue.resourceType === "script"
                ? "Functionality from this script will not work."
                : issue.resourceType === "stylesheet"
                  ? "The page may appear unstyled or broken."
                  : "Part of the page may be missing or look wrong."
            }`,
            severity: important ? "medium" : "low",
            confidence: "confirmed",
            expected: "The resource loads with HTTP 200.",
            remediation:
              "Restore the file, fix the URL, or remove the reference if the resource is no longer needed.",
          }),
        );
      }
    }
    return out;
  }
}
