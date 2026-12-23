import {
  type Category,
  type Confidence,
  type FindingEvidence,
  normalizeUrl,
  redactText,
  redactUrl,
  redactValue,
  type Severity,
} from "@bugradar/shared";
import { fingerprint } from "@bugradar/shared/server";

import type { CollectedFinding } from "../engine/types";

export interface FindingDraft {
  detector: string;
  category: Category;
  title: string;
  description: string;
  severity: Severity;
  confidence: Confidence;
  url: string;
  /** Detector-specific parts of the fingerprint (beyond detector + page URL). */
  key?: Array<string | number | null | undefined>;
  /** Site-wide issues (a broken asset used on many pages) are keyed without the page URL. */
  siteWide?: boolean;
  steps?: string[];
  expected?: string;
  actual?: string;
  remediation?: string;
  evidence?: FindingEvidence[];
  attachments?: Array<{ evidenceIndex: number; key: string }>;
  browser?: string;
  viewport?: string;
  metadata?: Record<string, unknown>;
}

const clip = (value: string | undefined, max: number) =>
  value === undefined || value.trim() === "" ? undefined : redactText(value, max);

/** Builds a redacted, fingerprinted finding. Every detector goes through here. */
export function makeFinding(draft: FindingDraft): CollectedFinding {
  const url = redactUrl(draft.url);
  const normalizedUrl = normalizeUrl(url) ?? url;
  return {
    detector: draft.detector,
    category: draft.category,
    title: redactText(draft.title, 200) || draft.detector,
    description: redactText(draft.description, 4000) || draft.title,
    severity: draft.severity,
    confidence: draft.confidence,
    url,
    normalizedUrl,
    fingerprint: fingerprint(
      draft.detector,
      draft.siteWide ? "" : normalizedUrl,
      ...(draft.key ?? []),
    ),
    reproductionSteps: (draft.steps ?? []).slice(0, 12).map((s) => redactText(s, 500)),
    expected: clip(draft.expected, 1000),
    actual: clip(draft.actual, 1000),
    remediation: clip(draft.remediation, 2000),
    evidence: (draft.evidence ?? []).slice(0, 10).map((e) => ({
      kind: e.kind,
      summary: redactText(e.summary, 1000) || e.kind,
      ...(e.storagePath ? { storagePath: e.storagePath } : {}),
      ...(e.redactedDetails
        ? { redactedDetails: redactValue(e.redactedDetails) as Record<string, unknown> }
        : {}),
    })),
    attachments: draft.attachments,
    browser: draft.browser,
    viewport: draft.viewport,
    metadata: draft.metadata ? (redactValue(draft.metadata) as Record<string, unknown>) : undefined,
  };
}

export function openStep(url: string, viewport: string): string {
  return `Open ${url} in Chromium at ${viewport.replace("x", " × ")} px.`;
}
