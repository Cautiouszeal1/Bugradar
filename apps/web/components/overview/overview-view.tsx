import Link from "next/link";
import { LuGlobe, LuPlay, LuPlus } from "react-icons/lu";

import { SEVERITY_LABEL, type Severity } from "@bugradar/shared";

import { HealthChart, IssueTrendChart } from "@/components/charts/charts";
import { ScanStatusBadge } from "@/components/findings/badges";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import type { OverviewData } from "@/lib/data";
import { cn, formatDay, timeAgo } from "@/lib/utils";

const barColor: Record<Severity, string> = {
  critical: "bg-critical",
  high: "bg-high",
  medium: "bg-medium",
  low: "bg-low",
  info: "bg-info",
};

function Stat({
  label,
  value,
  hint,
  href,
  tone,
}: {
  label: string;
  value: number;
  hint?: string;
  href?: string;
  tone?: "alert" | "good";
}) {
  const content = (
    <>
      <p className="text-sm text-muted">{label}</p>
      <p
        className={cn(
          "mt-1 text-3xl font-bold tabular-nums",
          tone === "alert" && value > 0
            ? "text-critical"
            : tone === "good"
              ? "text-resolved"
              : "text-text",
        )}
      >
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-faint">{hint}</p> : null}
    </>
  );
  const classes = "block bg-ink-900 px-5 py-4";
  return href ? (
    <Link href={href} className={cn(classes, "hover:bg-ink-850")}>
      {content}
    </Link>
  ) : (
    <div className={classes}>{content}</div>
  );
}

/** Horizontal bars with the label and value printed: the text carries the meaning, colour only reinforces it. */
function SeverityBars({ data }: { data: OverviewData["severity"] }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <ul className="space-y-3 px-5 py-5">
      {data.map((row) => (
        <li
          key={row.severity}
          className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-3 text-sm"
        >
          <Link
            href={`/app/issues?severity=${row.severity}`}
            className="text-muted hover:text-text"
          >
            {SEVERITY_LABEL[row.severity]}
          </Link>
          <div className="h-2.5 rounded-full bg-ink-800">
            <div
              className={cn("h-full rounded-full", barColor[row.severity])}
              style={{ width: `${row.count === 0 ? 0 : Math.max(3, (row.count / max) * 100)}%` }}
            />
          </div>
          <span className="text-right font-semibold tabular-nums text-text">{row.count}</span>
        </li>
      ))}
    </ul>
  );
}

function DataTable({
  caption,
  head,
  rows,
}: {
  caption: string;
  head: string[];
  rows: Array<Array<string | number>>;
}) {
  return (
    <details className="border-t border-line px-5 py-3 text-sm">
      <summary className="cursor-pointer text-faint hover:text-text">View as table</summary>
      <table className="mt-3 w-full text-left">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-faint">
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="py-1 pr-4 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="text-muted">
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-line/60">
              {row.map((cell, j) => (
                <td key={j} className="py-1 pr-4 tabular-nums">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

export function OverviewView({ data }: { data: OverviewData }) {
  if (data.websites === 0) {
    return (
      <>
        <PageHeader title="Overview" />
        <Panel>
          <EmptyState
            icon={<LuGlobe />}
            title="Add your first website"
            action={
              <ButtonLink href="/app/websites/new">
                <LuPlus aria-hidden /> Add website
              </ButtonLink>
            }
          >
            Register a domain, prove you control it, and BugRadar will scan it in a real browser.
            Your metrics appear here after the first scan.
          </EmptyState>
        </Panel>
      </>
    );
  }

  const trendHasData = data.trend.some((d) => d.opened > 0 || d.resolved > 0);
  return (
    <>
      <PageHeader
        title="Overview"
        description="Live numbers from your websites, scans and findings."
        actions={
          <ButtonLink href="/app/scans/new">
            <LuPlay aria-hidden /> New scan
          </ButtonLink>
        }
      />

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-panel)] border border-line bg-line md:grid-cols-3 xl:grid-cols-6">
        <Stat
          label="Websites"
          value={data.websites}
          hint={`${data.verifiedWebsites} verified`}
          href="/app/websites"
        />
        <Stat label="Scans completed" value={data.scansCompleted} href="/app/scans" />
        <Stat
          label="Confirmed findings"
          value={data.confirmedFindings}
          hint="open"
          href="/app/issues?confidence=confirmed"
        />
        <Stat
          label="Potential findings"
          value={data.potentialFindings}
          hint="likely or informational"
          href="/app/issues?confidence=likely"
        />
        <Stat
          label="Critical & high"
          value={data.criticalHigh}
          hint="open"
          tone="alert"
          href="/app/issues"
        />
        <Stat
          label="Resolved"
          value={data.resolvedFindings}
          tone="good"
          href="/app/issues?status=resolved"
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.6fr_1fr] *:min-w-0">
        <Panel>
          <PanelHeader
            title="Issue trend"
            description="New and resolved findings per day, last 30 days"
          />
          <div className="px-3 pt-4 pb-2">
            {trendHasData ? (
              <IssueTrendChart data={data.trend} />
            ) : (
              <p className="px-2 py-16 text-center text-sm text-muted">
                No findings opened or resolved in the last 30 days.
              </p>
            )}
          </div>
          <DataTable
            caption="New and resolved findings per day"
            head={["Day", "New", "Resolved"]}
            rows={data.trend
              .filter((d) => d.opened || d.resolved)
              .map((d) => [formatDay(d.day), d.opened, d.resolved])}
          />
        </Panel>
        <Panel>
          <PanelHeader title="Open findings by severity" />
          <SeverityBars data={data.severity} />
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_1fr] *:min-w-0">
        <Panel>
          <PanelHeader title="Website health" description="Issues detected per completed scan" />
          <div className="px-3 pt-4 pb-2">
            {data.health.length > 0 ? (
              <HealthChart data={data.health} />
            ) : (
              <p className="px-2 py-14 text-center text-sm text-muted">
                Completed scans will appear here.
              </p>
            )}
          </div>
          <DataTable
            caption="Issues detected per scan"
            head={["Scan", "Issues", "Pages tested"]}
            rows={data.health.map((h) => [h.label, h.issues, h.pages])}
          />
        </Panel>
        <Panel>
          <PanelHeader
            title="Recent scan activity"
            action={
              <Link href="/app/scans" className="text-sm text-signal hover:underline">
                All scans
              </Link>
            }
          />
          {data.recentScans.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-muted">No scans yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {data.recentScans.map((scan) => (
                <li key={scan.id}>
                  <Link
                    href={`/app/websites/${scan.website_id}/scans/${scan.id}`}
                    className="flex items-center gap-3 px-5 py-3 hover:bg-ink-850"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-text">
                        {scan.websites?.name ?? "Website"}{" "}
                        <span className="font-normal text-faint">
                          {scan.kind === "verification"
                            ? "fix verification"
                            : scan.kind === "repository"
                              ? "code check"
                              : "full scan"}
                        </span>
                      </p>
                      <p className="text-xs text-faint">{timeAgo(scan.requested_at)}</p>
                    </div>
                    <ScanStatusBadge status={scan.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
