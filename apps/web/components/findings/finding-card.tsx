import Link from "next/link";
import type { ReactNode } from "react";

import {
  CATEGORY_LABEL,
  type Category,
  type Confidence,
  displayUrl,
  type FindingStatus,
  type Severity,
} from "@bugradar/shared";

import { cn } from "@/lib/utils";

import { ConfidenceBadge, SeverityBadge, StatusBadge } from "./badges";

export interface FindingCardData {
  id?: string;
  title: string;
  category: Category;
  severity: Severity;
  confidence: Confidence;
  status: FindingStatus;
  url: string;
  detector: string;
  lastSeen?: string;
  viewport?: string | null;
}

const rule: Record<Severity, string> = {
  critical: "before:bg-critical",
  high: "before:bg-high",
  medium: "before:bg-medium",
  low: "before:bg-low",
  info: "before:bg-info",
};

/**
 * Compact finding summary. The left rule repeats the severity colour; the
 * badges carry the same information as text for colour-blind readers.
 */
export function FindingCard({
  finding,
  href,
  children,
  className,
}: {
  finding: FindingCardData;
  href?: string;
  children?: ReactNode;
  className?: string;
}) {
  const body = (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} />
        <ConfidenceBadge confidence={finding.confidence} />
        <StatusBadge status={finding.status} />
      </div>
      <h3 className="mt-2.5 text-[0.95rem] font-semibold leading-snug text-text">
        {finding.title}
      </h3>
      <p className="mt-1 truncate font-mono text-xs text-muted">{displayUrl(finding.url, 64)}</p>
      <p className="mt-2 text-xs text-faint">
        {CATEGORY_LABEL[finding.category]}
        {finding.viewport ? <span>, at {finding.viewport.replace(/x/g, " × ")}</span> : null}
        {finding.lastSeen ? <span>, last seen {finding.lastSeen}</span> : null}
      </p>
      {children}
    </>
  );
  const classes = cn(
    "relative block overflow-hidden rounded-[var(--radius-control)] border border-line bg-ink-900 py-3.5 pr-4 pl-5",
    "before:absolute before:inset-y-0 before:left-0 before:w-1",
    rule[finding.severity],
    href && "transition-colors hover:border-line-strong hover:bg-ink-850",
    className,
  );
  return href ? (
    <Link href={href} className={classes}>
      {body}
    </Link>
  ) : (
    <article className={classes}>{body}</article>
  );
}
