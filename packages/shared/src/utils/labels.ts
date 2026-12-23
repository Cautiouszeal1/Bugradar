import type {
  Category,
  Confidence,
  DeliveryStatus,
  FindingStatus,
  ScanStatus,
  Severity,
} from "../types/domain";

export const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  confirmed: "Confirmed",
  likely: "Likely",
  informational: "Informational",
};

export const STATUS_LABEL: Record<FindingStatus, string> = {
  open: "Open",
  acknowledged: "Acknowledged",
  in_progress: "In progress",
  fixed_pending_verification: "Fix pending verification",
  resolved: "Resolved",
  reopened: "Reopened",
  ignored: "Ignored",
};

export const CATEGORY_LABEL: Record<Category, string> = {
  availability: "Availability & navigation",
  javascript: "Browser & JavaScript",
  network: "Network requests",
  forms_interactions: "Forms & interactions",
  responsive: "Responsive layout",
  accessibility: "Accessibility",
  performance: "Performance",
  seo: "SEO",
  security: "Security posture",
  repository: "Repository",
};

export const SCAN_STATUS_LABEL: Record<ScanStatus, string> = {
  queued: "Queued",
  running: "Running",
  cancel_requested: "Cancelling",
  cancelled: "Cancelled",
  completed: "Completed",
  partial: "Partially completed",
  failed: "Failed",
};

export const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = {
  draft: "Draft",
  approved: "Approved",
  sent: "Marked as sent",
  delivery_failed: "Delivery failed",
  acknowledged: "Acknowledged",
};

export function compareSeverity(a: Severity, b: Severity): number {
  return SEVERITY_RANK[a] - SEVERITY_RANK[b];
}

export function highestSeverity(list: readonly Severity[]): Severity | null {
  let best: Severity | null = null;
  for (const s of list) if (best === null || SEVERITY_RANK[s] < SEVERITY_RANK[best]) best = s;
  return best;
}

/** axe-core impact → BugRadar severity. "critical" is reserved for outages. */
export function axeImpactToSeverity(impact: string | null | undefined): Severity {
  switch (impact) {
    case "critical":
      return "high";
    case "serious":
      return "medium";
    case "moderate":
      return "low";
    default:
      return "info";
  }
}

export function verificationStateLabel(status: FindingStatus): string {
  switch (status) {
    case "fixed_pending_verification":
      return "Awaiting verification scan";
    case "resolved":
      return "Resolved";
    case "reopened":
      return "Reopened: detected again after a fix";
    case "ignored":
      return "Ignored";
    default:
      return "Not verified";
  }
}

/** How each detector works, in plain words, for the finding page's "Detection method". */
const DETECTOR_METHOD: Record<string, string> = {
  "page-unreachable": "Page load in Chromium failed before any response",
  "http-error": "HTTP status of the page response",
  "access-restricted": "HTTP 401/403 page response (may be intentional)",
  "redirect-loop": "Redirect chain revisited a URL",
  "redirect-chain": "Redirect chain longer than the limit",
  "navigation-timeout": "Page did not finish loading within the timeout",
  "page-crash": "Chromium reported the page crashed",
  "uncaught-exception": "Playwright pageerror event",
  "console-error": "Playwright console event at error level",
  "hydration-error": "Console or page error matching a hydration message",
  "failed-resource": "Failed or 4xx/5xx script, style, font or media request",
  "image-load-failure": "Image request failed or returned an HTTP error",
  "failed-api-request": "Failed or 4xx/5xx fetch/XHR request",
  "private-network-request":
    "Page tried to reach a private or reserved address (blocked by BugRadar)",
  "broken-internal-link": "Same-site link checked with a safe GET/HEAD request",
  "broken-external-link": "External link checked with a safe GET/HEAD request",
  "broken-download-link": "Download link checked with a HEAD request (file not downloaded)",
  "broken-anchor": "In-page link points to an id that doesn't exist",
  "required-not-enforced":
    "Label says required, but the field has no required or aria-required attribute",
  "insecure-form-action": "Form on an HTTPS page posts to HTTP",
  "loading-stuck": "Loading indicator still visible several seconds after load",
  "menu-toggle-unresponsive": "Menu button clicked at the smallest viewport; nothing changed",
  "horizontal-overflow": "Document wider than the viewport",
  "image-overflow": "Image wider than the viewport",
  "text-clipping": "Text cut off by its container",
  "overlapping-controls": "Interactive elements overlap each other",
  "small-touch-target": "Control smaller than 24 × 24 px (WCAG 2.5.8)",
};

export function detectorMethod(detector: string): string {
  if (detector.startsWith("axe:")) return `axe-core accessibility rule "${detector.slice(4)}"`;
  return DETECTOR_METHOD[detector] ?? detector;
}
