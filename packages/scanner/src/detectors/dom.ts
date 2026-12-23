// DOM-based detectors: forms and interactions (C) and responsive layout (D).

import { type FindingEvidence, plural, type Viewport } from "@bugradar/shared";

import type {
  InteractionProbeResult,
  LoadingProbeResult,
  ResponsiveProbeResult,
} from "../browser/probes";
import type { CollectedFinding } from "../engine/types";
import { makeFinding, openStep } from "../findings/make";
import type { PageContext } from "./page";

export function interactionFindings(
  ctx: PageContext,
  probe: InteractionProbeResult,
): CollectedFinding[] {
  const out: CollectedFinding[] = [];
  if (probe.brokenAnchors.length > 0) {
    const list = probe.brokenAnchors.map((a) => `${a.href}${a.text ? ` ("${a.text}")` : ""}`);
    out.push(
      makeFinding({
        detector: "broken-anchor",
        category: "forms_interactions",
        title: `${plural(probe.brokenAnchors.length, "in-page link")} point to missing sections`,
        description:
          "These links jump to an element ID that does not exist on the page, so clicking them does nothing.",
        severity: "low",
        confidence: "confirmed",
        url: ctx.url,
        steps: [openStep(ctx.url, ctx.viewport), `Click the link ${probe.brokenAnchors[0]!.href}.`],
        expected: "The page scrolls to the linked section.",
        actual: `No element with the ID ${probe.brokenAnchors[0]!.href.slice(1)} exists.`,
        remediation: "Add the missing id attributes or update the links.",
        evidence: [
          {
            kind: "dom",
            summary: list.slice(0, 5).join(", "),
            redactedDetails: { anchors: probe.brokenAnchors },
          },
        ],
        browser: ctx.browser,
        viewport: ctx.viewport,
      }),
    );
  }
  if (probe.requiredMissing.length > 0) {
    out.push(
      makeFinding({
        detector: "required-not-enforced",
        category: "forms_interactions",
        title: `${plural(probe.requiredMissing.length, "field")} look required but are not marked required`,
        description:
          "The label says these fields are required (an asterisk or the word \"required\"), but the controls have neither the required attribute nor aria-required. Browsers won't stop empty submissions and screen readers won't announce them as required.",
        severity: "low",
        confidence: "likely",
        url: ctx.url,
        steps: [
          openStep(ctx.url, ctx.viewport),
          `Inspect the field labelled "${probe.requiredMissing[0]!.label}".`,
        ],
        expected: 'Required fields have the required (or aria-required="true") attribute.',
        actual: "The attribute is missing.",
        remediation:
          'Add required (native validation) or aria-required="true" with your own validation.',
        evidence: [
          {
            kind: "dom",
            summary: probe.requiredMissing
              .map((f) => f.label)
              .slice(0, 5)
              .join(", "),
            redactedDetails: { fields: probe.requiredMissing },
          },
        ],
        browser: ctx.browser,
        viewport: ctx.viewport,
      }),
    );
  }
  if (probe.insecureForms.length > 0) {
    out.push(
      makeFinding({
        detector: "insecure-form-action",
        category: "forms_interactions",
        title: "Form submits over unencrypted HTTP",
        description:
          "This HTTPS page contains a form whose action is an http:// URL. Data entered in it would be sent unencrypted, and browsers warn users before submitting.",
        severity: "medium",
        confidence: "confirmed",
        url: ctx.url,
        steps: [
          openStep(ctx.url, ctx.viewport),
          `Inspect the form ${probe.insecureForms[0]!.selector}.`,
        ],
        expected: "Form actions use https:// or a relative URL.",
        actual: probe.insecureForms[0]!.action,
        remediation: "Change the form action to https:// or a relative path.",
        evidence: [
          {
            kind: "dom",
            summary: probe.insecureForms.map((f) => f.action).join(", "),
            redactedDetails: { forms: probe.insecureForms },
          },
        ],
        browser: ctx.browser,
        viewport: ctx.viewport,
      }),
    );
  }
  return out;
}

export function loadingFindings(
  ctx: PageContext,
  items: readonly LoadingProbeResult[],
  waitedMs: number,
): CollectedFinding[] {
  if (items.length === 0) return [];
  return [
    makeFinding({
      detector: "loading-stuck",
      category: "forms_interactions",
      title: "Loading indicator still visible after the page settled",
      description: `About ${Math.round(waitedMs / 1000)} seconds after the page loaded, a loading state was still showing. Content may never appear for visitors.`,
      severity: "medium",
      confidence: "likely",
      url: ctx.url,
      steps: [openStep(ctx.url, ctx.viewport), "Wait a few seconds after the page loads."],
      expected: "Loading indicators disappear once content is ready.",
      actual: items
        .map((i) => (i.text ? `"${i.text}"` : i.selector))
        .slice(0, 3)
        .join(", "),
      remediation:
        "Check the request that feeds this section and make sure errors and empty results end the loading state.",
      evidence: [
        {
          kind: "dom",
          summary: items
            .map((i) => `${i.kind}: ${i.selector}`)
            .slice(0, 5)
            .join("; "),
          redactedDetails: { indicators: items },
        },
      ],
      browser: ctx.browser,
      viewport: ctx.viewport,
    }),
  ];
}

export interface ViewportMeasurement {
  viewport: Viewport;
  result: ResponsiveProbeResult;
  screenshotKey?: string;
}

export interface MenuToggleResult {
  label: string;
  selector: string;
  opened: boolean;
}

const vp = (v: Viewport) => `${v.width}x${v.height}`;

export function responsiveFindings(
  ctx: PageContext,
  measurements: readonly ViewportMeasurement[],
  menu: MenuToggleResult | null,
): CollectedFinding[] {
  const out: CollectedFinding[] = [];
  const overflowing = measurements.filter((m) => m.result.scrollWidth > m.result.viewportWidth + 1);
  if (overflowing.length > 0) {
    const smallest = [...overflowing].sort((a, b) => a.viewport.width - b.viewport.width)[0]!;
    const widths = overflowing.map((m) => `${m.viewport.width}px`).join(", ");
    const evidence: FindingEvidence[] = overflowing.map((m) => ({
      kind: "dom" as const,
      summary: `At ${vp(m.viewport)}: page is ${m.result.scrollWidth}px wide, ${m.result.scrollWidth - m.result.viewportWidth}px wider than the viewport. Widest element: ${m.result.offenders[0]?.selector ?? "unknown"}`,
      redactedDetails: {
        viewport: vp(m.viewport),
        scrollWidth: m.result.scrollWidth,
        viewportWidth: m.result.viewportWidth,
        offenders: m.result.offenders,
      },
    }));
    const attachments: Array<{ evidenceIndex: number; key: string }> = [];
    if (smallest.screenshotKey) {
      evidence.push({ kind: "screenshot", summary: `Screenshot at ${vp(smallest.viewport)}` });
      attachments.push({ evidenceIndex: evidence.length - 1, key: smallest.screenshotKey });
    }
    out.push(
      makeFinding({
        detector: "horizontal-overflow",
        category: "responsive",
        title: `Page scrolls sideways at ${widths}`,
        description: `The page is wider than the screen at ${widths}, so visitors can scroll horizontally and content may be cut off.`,
        severity: "medium",
        confidence: "confirmed",
        url: ctx.url,
        steps: [openStep(ctx.url, vp(smallest.viewport)), "Scroll horizontally."],
        expected: "The page fits the viewport width.",
        actual: `Page width ${smallest.result.scrollWidth}px in a ${smallest.result.viewportWidth}px viewport.`,
        remediation: `Constrain the widest elements (${
          smallest.result.offenders
            .slice(0, 2)
            .map((o) => o.selector)
            .join(", ") || "see evidence"
        }) with max-width: 100%, flexible layouts or overflow handling.`,
        evidence,
        attachments,
        browser: ctx.browser,
        viewport: overflowing.map((m) => vp(m.viewport)).join(", "),
      }),
    );
  }

  const unique = <T extends { selector?: string; covered?: string }>(items: T[]) => {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = item.selector ?? item.covered ?? JSON.stringify(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const images = unique(
    measurements.flatMap((m) => m.result.wideImages.map((i) => ({ ...i, at: vp(m.viewport) }))),
  );
  if (images.length > 0) {
    out.push(
      makeFinding({
        detector: "image-overflow",
        category: "responsive",
        title: `${plural(images.length, "image")} wider than their container`,
        description:
          "These images are rendered wider than the element that contains them, which breaks the layout or causes overflow.",
        severity: "low",
        confidence: "likely",
        url: ctx.url,
        steps: [openStep(ctx.url, images[0]!.at)],
        expected: "Images scale to fit their container.",
        actual: `${images[0]!.width}px image in a ${images[0]!.container}px container.`,
        remediation: "Add max-width: 100%; height: auto; to content images or fix the fixed width.",
        evidence: [
          {
            kind: "dom",
            summary: images
              .map((i) => `${i.selector} (${i.width}px > ${i.container}px at ${i.at})`)
              .slice(0, 3)
              .join("; "),
            redactedDetails: { images: images.slice(0, 5) },
          },
        ],
        browser: ctx.browser,
        viewport: images[0]!.at,
      }),
    );
  }

  const clipped = unique(
    measurements.flatMap((m) => m.result.clipped.map((c) => ({ ...c, at: vp(m.viewport) }))),
  );
  if (clipped.length > 0) {
    out.push(
      makeFinding({
        detector: "text-clipping",
        category: "responsive",
        title: `Text cut off in ${plural(clipped.length, "element")}`,
        description:
          "Text in these elements is larger than the box that hides overflow, so part of it is not visible.",
        severity: "low",
        confidence: "likely",
        url: ctx.url,
        steps: [openStep(ctx.url, clipped[0]!.at)],
        expected: "All text is visible or deliberately truncated with an ellipsis.",
        actual: `"${clipped[0]!.text}" is clipped.`,
        remediation:
          "Let the box grow with its content, allow wrapping, or truncate intentionally with text-overflow: ellipsis.",
        evidence: [
          {
            kind: "dom",
            summary: clipped
              .map((c) => `${c.selector} at ${c.at}`)
              .slice(0, 3)
              .join("; "),
            redactedDetails: { elements: clipped.slice(0, 5) },
          },
        ],
        browser: ctx.browser,
        viewport: clipped[0]!.at,
      }),
    );
  }

  const overlaps = unique(
    measurements.flatMap((m) => m.result.overlaps.map((o) => ({ ...o, at: vp(m.viewport) }))),
  );
  if (overlaps.length > 0) {
    out.push(
      makeFinding({
        detector: "overlapping-controls",
        category: "responsive",
        title: `${plural(overlaps.length, "control")} covered by another control`,
        description:
          "These buttons or links are mostly covered by another interactive element, so taps and clicks hit the wrong target.",
        severity: "medium",
        confidence: "likely",
        url: ctx.url,
        steps: [
          openStep(ctx.url, overlaps[0]!.at),
          `Try to click ${overlaps[0]!.coveredText ? `"${overlaps[0]!.coveredText}"` : overlaps[0]!.covered}.`,
        ],
        expected: "Each control can be clicked on its own.",
        actual: `${overlaps[0]!.covered} is covered by ${overlaps[0]!.coveredBy}.`,
        remediation:
          "Fix positioning (absolute/fixed elements, negative margins, z-index) so controls don't overlap at this width.",
        evidence: [
          {
            kind: "dom",
            summary: overlaps
              .map((o) => `${o.covered} under ${o.coveredBy} at ${o.at}`)
              .slice(0, 3)
              .join("; "),
            redactedDetails: { overlaps: overlaps.slice(0, 5) },
          },
        ],
        browser: ctx.browser,
        viewport: overlaps[0]!.at,
      }),
    );
  }

  const targets = unique(
    measurements
      .filter((m) => m.viewport.width <= 480)
      .flatMap((m) => m.result.smallTargets.map((t) => ({ ...t, at: vp(m.viewport) }))),
  );
  if (targets.length > 0) {
    out.push(
      makeFinding({
        detector: "small-touch-target",
        category: "responsive",
        title: `${plural(targets.length, "touch target")} smaller than 24 × 24 px`,
        description:
          "On phones these controls are hard to tap accurately. WCAG 2.2 (2.5.8) asks for at least 24 × 24 CSS pixels or enough spacing. This is advisory.",
        severity: "info",
        confidence: "informational",
        url: ctx.url,
        steps: [openStep(ctx.url, targets[0]!.at)],
        expected: "Controls are at least 24 × 24 CSS pixels.",
        actual: `${targets[0]!.selector} is ${targets[0]!.width} × ${targets[0]!.height} px.`,
        remediation:
          "Increase padding or the hit area (for example with a larger ::before) on small icons and links.",
        evidence: [
          {
            kind: "dom",
            summary: targets
              .map((t) => `${t.selector} ${t.width}×${t.height}`)
              .slice(0, 5)
              .join("; "),
            redactedDetails: { targets: targets.slice(0, 10) },
          },
        ],
        browser: ctx.browser,
        viewport: targets[0]!.at,
      }),
    );
  }

  if (menu && !menu.opened) {
    out.push(
      makeFinding({
        detector: "menu-toggle-unresponsive",
        category: "responsive",
        title: "Mobile menu button doesn't open the menu",
        description: `Pressing the menu button (${menu.label || menu.selector}) at 375 px did not expand it: aria-expanded stayed false and the menu it controls stayed hidden.`,
        severity: "medium",
        confidence: "likely",
        url: ctx.url,
        steps: [openStep(ctx.url, "375x812"), `Tap the menu button ${menu.selector}.`],
        expected: "The navigation menu opens.",
        actual: "Nothing visible happens.",
        remediation:
          "Check the click handler on the menu button (it may not be attached at this breakpoint) and update aria-expanded when the menu opens.",
        evidence: [
          {
            kind: "dom",
            summary: `Menu button ${menu.selector} did not open its menu`,
            redactedDetails: { ...menu },
          },
        ],
        browser: ctx.browser,
        viewport: "375x812",
      }),
    );
  }
  return out;
}
