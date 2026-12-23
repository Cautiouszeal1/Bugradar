// Accessibility (E) via axe-core. One finding per rule per page.

import { createRequire } from "node:module";

import type { Page } from "playwright";

import { axeImpactToSeverity, plural } from "@bugradar/shared";

import { type AxeViolation, axeRunScript } from "../browser/probes";
import type { CollectedFinding } from "../engine/types";
import { makeFinding, openStep } from "../findings/make";
import type { PageContext } from "./page";

const require = createRequire(import.meta.url);

export const AXE_OPTIONS = {
  runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
  rules: {
    "heading-order": { enabled: true },
    "page-has-heading-one": { enabled: true },
    "landmark-one-main": { enabled: true },
    tabindex: { enabled: true },
  },
  resultTypes: ["violations"],
  iframes: false,
  selectors: true,
  ancestry: false,
  xpath: false,
  elementRef: false,
  performanceTimer: false,
};

/** Rules shown under "Forms & interactions" (taxonomy C). */
const FORM_RULES = new Set([
  "label",
  "select-name",
  "button-name",
  "input-button-name",
  "form-field-multiple-labels",
]);

let cachedSource: string | null | undefined;

/** axe-core's browser bundle, or null when the package is not installed. */
export function loadAxeSource(): string | null {
  if (cachedSource !== undefined) return cachedSource;
  try {
    const mod = require("axe-core") as { source?: unknown };
    cachedSource = typeof mod.source === "string" ? mod.source : null;
  } catch {
    cachedSource = null;
  }
  return cachedSource;
}

export async function runAxe(page: Page): Promise<AxeViolation[] | null> {
  const source = loadAxeSource();
  if (!source) return null;
  await page.evaluate(source);
  return (await page.evaluate(axeRunScript(AXE_OPTIONS))) as AxeViolation[];
}

export function axeFindings(
  ctx: PageContext,
  violations: readonly AxeViolation[],
): CollectedFinding[] {
  return violations.slice(0, 15).map((violation) => {
    const isForm = FORM_RULES.has(violation.id);
    const first = violation.nodes[0];
    const wcag = violation.tags.filter((t) => /^wcag\d/.test(t)).join(", ");
    return makeFinding({
      detector: `axe:${violation.id}`,
      category: isForm ? "forms_interactions" : "accessibility",
      title: violation.help,
      description: `${violation.description}. ${plural(violation.nodeCount, "element")} affected${wcag ? ` (${wcag})` : ""}. Automated checks cover only part of WCAG; a manual review is still needed for full conformance.`,
      severity: axeImpactToSeverity(violation.impact),
      confidence: "confirmed",
      url: ctx.url,
      steps: [
        openStep(ctx.url, ctx.viewport),
        first
          ? `Inspect the element ${first.target.join(" ")}.`
          : "Run an accessibility checker on the page.",
      ],
      expected: violation.help,
      actual:
        first?.failureSummary.split("\n").slice(0, 3).join(" ") ||
        `${violation.nodeCount} elements fail this rule.`,
      remediation: `${first?.failureSummary.split("\n").slice(1, 3).join(" ") || "Fix the affected elements."} Guidance: ${violation.helpUrl}`,
      evidence: [
        {
          kind: "accessibility",
          summary: `${violation.id}: ${plural(violation.nodeCount, "element")}${first ? `, e.g. ${first.target.join(" ")}` : ""}`,
          redactedDetails: {
            ruleId: violation.id,
            impact: violation.impact,
            helpUrl: violation.helpUrl,
            tags: violation.tags,
            nodes: violation.nodes,
          },
        },
      ],
      metadata: { ruleId: violation.id, impact: violation.impact, helpUrl: violation.helpUrl },
      browser: ctx.browser,
      viewport: ctx.viewport,
    });
  });
}
