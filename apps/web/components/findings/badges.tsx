import {
  CONFIDENCE_LABEL,
  type Confidence,
  DELIVERY_STATUS_LABEL,
  type DeliveryStatus,
  type FindingStatus,
  SCAN_STATUS_LABEL,
  type ScanStatus,
  SEVERITY_LABEL,
  SEVERITY_RANK,
  type Severity,
  STATUS_LABEL,
} from "@bugradar/shared";

import { cn } from "@/lib/utils";

const base =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold";

const severityTone: Record<Severity, string> = {
  critical: "bg-critical/12 text-critical",
  high: "bg-high/12 text-high",
  medium: "bg-medium/12 text-medium",
  low: "bg-low/12 text-low",
  info: "bg-info/12 text-info",
};

/** Severity as text plus a 4-bar signal meter, so it never relies on colour alone. */
export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  const filled = 4 - SEVERITY_RANK[severity];
  return (
    <span className={cn(base, severityTone[severity], className)}>
      <span aria-hidden className="flex h-2.5 items-end gap-[2px]">
        {[0, 1, 2, 3].map((bar) => (
          <span
            key={bar}
            className={cn(
              "w-[3px] rounded-[1px] bg-current",
              bar < filled ? "opacity-100" : "opacity-25",
            )}
            style={{ height: `${4 + bar * 2}px` }}
          />
        ))}
      </span>
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

const confidenceStyle: Record<Confidence, string> = {
  confirmed: "border-solid border-text/45 text-text",
  likely: "border-dashed border-muted/70 text-muted",
  informational: "border-dotted border-faint text-faint",
};

/** Outline style encodes confidence: solid = confirmed, dashed = likely, dotted = informational. */
export function ConfidenceBadge({
  confidence,
  className,
}: {
  confidence: Confidence;
  className?: string;
}) {
  return (
    <span className={cn(base, "border bg-transparent", confidenceStyle[confidence], className)}>
      {CONFIDENCE_LABEL[confidence]}
    </span>
  );
}

const statusTone: Record<FindingStatus, string> = {
  open: "bg-signal/12 text-signal",
  acknowledged: "bg-ink-700 text-muted",
  in_progress: "bg-low/12 text-low",
  fixed_pending_verification: "bg-medium/12 text-medium",
  resolved: "bg-resolved/12 text-resolved",
  reopened: "bg-high/12 text-high",
  ignored: "bg-ink-800 text-muted",
};

export function StatusBadge({ status, className }: { status: FindingStatus; className?: string }) {
  return <span className={cn(base, statusTone[status], className)}>{STATUS_LABEL[status]}</span>;
}

const scanTone: Record<ScanStatus, string> = {
  queued: "bg-signal/12 text-signal",
  running: "bg-signal/12 text-signal",
  cancel_requested: "bg-medium/12 text-medium",
  cancelled: "bg-ink-800 text-muted",
  completed: "bg-resolved/12 text-resolved",
  partial: "bg-medium/12 text-medium",
  failed: "bg-critical/12 text-critical",
};

export function ScanStatusBadge({ status, className }: { status: ScanStatus; className?: string }) {
  const live = status === "running" || status === "queued";
  return (
    <span className={cn(base, scanTone[status], className)}>
      {live ? (
        <span aria-hidden className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60 motion-reduce:hidden" />
          <span className="relative inline-flex size-2 rounded-full bg-current" />
        </span>
      ) : null}
      {SCAN_STATUS_LABEL[status]}
    </span>
  );
}

const deliveryTone: Record<DeliveryStatus, string> = {
  draft: "bg-ink-700 text-muted",
  approved: "bg-signal/12 text-signal",
  sent: "bg-low/12 text-low",
  delivery_failed: "bg-critical/12 text-critical",
  acknowledged: "bg-resolved/12 text-resolved",
};

export function DeliveryBadge({ status }: { status: DeliveryStatus }) {
  return <span className={cn(base, deliveryTone[status])}>{DELIVERY_STATUS_LABEL[status]}</span>;
}

export function VerificationBadge({ status }: { status: string }) {
  const tone =
    status === "verified"
      ? "bg-resolved/12 text-resolved"
      : status === "pending"
        ? "bg-medium/12 text-medium"
        : status === "expired" || status === "failed"
          ? "bg-critical/12 text-critical"
          : "bg-ink-700 text-muted";
  const label =
    status === "verified"
      ? "Verified"
      : status === "pending"
        ? "Verification pending"
        : status === "expired"
          ? "Verification expired"
          : status === "failed"
            ? "Verification failed"
            : "Not verified";
  return <span className={cn(base, tone)}>{label}</span>;
}

const contactStateTone: Record<string, string> = {
  valid: "bg-resolved/12 text-resolved",
  expired: "bg-critical/12 text-critical",
  invalid: "bg-critical/12 text-critical",
  unverified: "bg-ink-700 text-muted",
};
const contactStateLabel: Record<string, string> = {
  valid: "Valid",
  expired: "Expired",
  invalid: "Invalid",
  unverified: "Unverified",
};

export function ContactStateBadge({ state }: { state: string }) {
  return (
    <span className={cn(base, contactStateTone[state] ?? contactStateTone.unverified)}>
      {contactStateLabel[state] ?? state}
    </span>
  );
}
