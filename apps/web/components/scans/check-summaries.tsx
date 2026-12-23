import Link from "next/link";
import { LuCircleAlert, LuCircleCheck, LuCircleMinus, LuCircleX } from "react-icons/lu";

import {
  type CheckItem,
  type PageMetrics,
  pathOf,
  type PerformanceSummary,
  type RepositorySummary,
  type SecuritySummary,
  type SeoSummary,
} from "@bugradar/shared";

import { DataList, Panel, PanelHeader } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

const STATE = {
  pass: { icon: LuCircleCheck, label: "Pass", tone: "text-resolved" },
  warn: { icon: LuCircleAlert, label: "Worth a look", tone: "text-medium" },
  fail: { icon: LuCircleX, label: "Needs attention", tone: "text-high" },
  "n/a": { icon: LuCircleMinus, label: "Not applicable", tone: "text-faint" },
} as const;

/** One row per check; state is shown as icon + words, never colour alone. */
export function Checklist({ items }: { items: CheckItem[] }) {
  return (
    <ul className="divide-y divide-line">
      {items.map((item) => {
        const state = STATE[item.state];
        const Icon = state.icon;
        return (
          <li key={item.id} className="flex items-start gap-3 px-5 py-2.5 text-sm">
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", state.tone)} />
            <span className="min-w-0 flex-1 text-text">
              {item.label}
              {item.detail ? <span className="block text-xs text-faint">{item.detail}</span> : null}
            </span>
            <span className={cn("shrink-0 text-xs font-semibold", state.tone)}>{state.label}</span>
          </li>
        );
      })}
    </ul>
  );
}

function tally(items: CheckItem[]) {
  const failing = items.filter((i) => i.state === "fail").length;
  const warning = items.filter((i) => i.state === "warn").length;
  const passing = items.filter((i) => i.state === "pass").length;
  return failing || warning
    ? `${failing ? `${failing} to fix` : ""}${failing && warning ? ", " : ""}${warning ? `${warning} to review` : ""}, ${passing} passing`
    : `All ${passing} applicable checks pass`;
}

export function SecurityPanel({ summary }: { summary: SecuritySummary }) {
  return (
    <Panel>
      <PanelHeader title="Security headers & TLS" description={tally(summary.checks)} />
      <Checklist items={summary.checks} />
      <p className="border-t border-line px-5 py-3 text-xs text-faint">
        Passive checks of what the site already sends. A missing header is a hardening gap, not
        proof of a vulnerability, and this isn&apos;t a penetration test.
      </p>
    </Panel>
  );
}

export function SeoPanel({ summary }: { summary: SeoSummary }) {
  return (
    <Panel>
      <PanelHeader
        title="Search & sharing"
        description={`${summary.pagesChecked} ${summary.pagesChecked === 1 ? "page" : "pages"} checked. ${tally(summary.checks)}`}
      />
      <Checklist items={summary.checks} />
    </Panel>
  );
}

// Core Web Vitals thresholds (good / poor).
const VITALS = {
  lcp: { good: 2500, poor: 4000 },
  cls: { good: 0.1, poor: 0.25 },
  tbt: { good: 200, poor: 600 },
  fcp: { good: 1800, poor: 3000 },
} as const;

type Rating = "good" | "needs-improvement" | "poor";
const rate = (value: number, t: { good: number; poor: number }): Rating =>
  value <= t.good ? "good" : value <= t.poor ? "needs-improvement" : "poor";
const RATING = {
  good: { label: "Good", tone: "text-resolved", icon: LuCircleCheck },
  "needs-improvement": { label: "Needs improvement", tone: "text-medium", icon: LuCircleAlert },
  poor: { label: "Poor", tone: "text-high", icon: LuCircleX },
} as const;

const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const mb = (bytes: number) =>
  bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;

function Vital({
  name,
  full,
  value,
  format,
  threshold,
}: {
  name: string;
  full: string;
  value: number | null;
  format: (v: number) => string;
  threshold: { good: number; poor: number };
}) {
  if (value === null)
    return (
      <div className="rounded-[var(--radius-control)] border border-line bg-ink-950 p-3">
        <p className="text-xs text-faint" title={full}>
          {name}
        </p>
        <p className="mt-1 text-lg font-semibold text-faint">—</p>
      </div>
    );
  const rating = RATING[rate(value, threshold)];
  const Icon = rating.icon;
  return (
    <div className="rounded-[var(--radius-control)] border border-line bg-ink-950 p-3">
      <p className="text-xs text-faint">
        <abbr title={full} className="no-underline">
          {name}
        </abbr>
      </p>
      <p className="mt-1 text-lg font-semibold tabular-nums text-text">{format(value)}</p>
      <p className={cn("mt-0.5 flex items-center gap-1 text-xs font-semibold", rating.tone)}>
        <Icon aria-hidden className="size-3.5" /> {rating.label}
      </p>
    </div>
  );
}

export function PerformancePanel({ summary }: { summary: PerformanceSummary }) {
  const score = summary.medianScore;
  const scoreTone =
    score === null
      ? "text-faint"
      : score >= 90
        ? "text-resolved"
        : score >= 50
          ? "text-medium"
          : "text-high";
  return (
    <Panel>
      <PanelHeader
        title="Performance"
        description={`Lab measurements, median of ${summary.pagesMeasured} ${summary.pagesMeasured === 1 ? "page" : "pages"}`}
      />
      <div className="space-y-4 p-5">
        <div className="flex items-baseline gap-3">
          <p className={cn("text-4xl font-semibold tabular-nums", scoreTone)}>{score ?? "—"}</p>
          <p className="text-sm text-muted">
            BugRadar lab score out of 100
            <span className="block text-xs text-faint">
              {score === null
                ? "Not enough data"
                : score >= 90
                  ? "Fast"
                  : score >= 50
                    ? "Could be faster"
                    : "Slow"}
            </span>
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Vital
            name="LCP"
            full="Largest Contentful Paint"
            value={summary.medianLcpMs}
            format={ms}
            threshold={VITALS.lcp}
          />
          <Vital
            name="CLS"
            full="Cumulative Layout Shift"
            value={summary.medianCls}
            format={(v) => v.toFixed(2)}
            threshold={VITALS.cls}
          />
          <Vital
            name="TBT"
            full="Total Blocking Time"
            value={summary.medianTbtMs}
            format={ms}
            threshold={VITALS.tbt}
          />
          <Vital
            name="FCP"
            full="First Contentful Paint"
            value={summary.medianFcpMs}
            format={ms}
            threshold={VITALS.fcp}
          />
        </div>
        <DataList
          items={[
            ["Page weight", summary.medianBytes ? mb(summary.medianBytes) : "—"],
            [
              "Slowest page",
              summary.slowestPage ? (
                <span className="font-mono text-xs" title={summary.slowestPage.url}>
                  {pathOf(summary.slowestPage.url)}
                  {summary.slowestPage.score !== null
                    ? ` (score ${summary.slowestPage.score})`
                    : ""}
                </span>
              ) : (
                "—"
              ),
            ],
          ]}
        />
        <p className="text-xs text-faint">
          Measured once at desktop size without throttling. Visitors on phones and slow connections
          usually see slower numbers.
        </p>
      </div>
    </Panel>
  );
}

/** Score, LCP and CLS cells for the pages table. */
export function MetricCells({ metrics }: { metrics: PageMetrics | null }) {
  const cell = "px-3 py-2.5 text-right tabular-nums text-muted";
  if (!metrics)
    return (
      <>
        <td className={cell}>—</td>
        <td className={cell}>—</td>
      </>
    );
  return (
    <>
      <td className={cell}>{metrics.score ?? "—"}</td>
      <td className={cell}>{metrics.lcpMs != null ? ms(metrics.lcpMs) : "—"}</td>
    </>
  );
}

const ECOSYSTEM_LABEL: Record<string, string> = {
  npm: "npm",
  PyPI: "PyPI",
  RubyGems: "RubyGems",
  "crates.io": "Cargo",
  Go: "Go",
  Packagist: "Composer",
  NuGet: "NuGet",
};

export function RepositorySummaryPanel({ summary }: { summary: RepositorySummary }) {
  const deps = Object.entries(summary.dependencies);
  const total = deps.reduce((sum, [, n]) => sum + n, 0);
  return (
    <Panel>
      <PanelHeader title="What was checked" />
      <div className="p-5">
        <DataList
          items={[
            [
              "Repository",
              <Link
                key="r"
                href={`https://github.com/${summary.fullName}`}
                className="font-mono text-xs text-signal hover:underline"
                rel="noreferrer"
                target="_blank"
              >
                {summary.fullName}
              </Link>,
            ],
            [
              "Commit",
              summary.commit ? (
                <code key="c" className="font-mono text-xs">
                  {summary.commit.slice(0, 12)}
                </code>
              ) : (
                "—"
              ),
            ],
            [
              "Files read",
              `${summary.filesScanned}${summary.truncated ? " (stopped at the size limit)" : ""}`,
            ],
            ["Lockfiles", summary.lockfiles.length ? summary.lockfiles.join(", ") : "None found"],
            [
              "Dependencies",
              total
                ? `${total} (${deps.map(([eco, n]) => `${ECOSYSTEM_LABEL[eco] ?? eco} ${n}`).join(", ")})`
                : "None with exact versions",
            ],
            [
              "Known vulnerabilities",
              summary.vulnerabilityDatabase === "unavailable"
                ? "Not checked: OSV.dev was unreachable"
                : summary.vulnerabilityDatabase === "no-dependencies"
                  ? "Nothing to look up"
                  : `${summary.vulnerablePackages} vulnerable ${summary.vulnerablePackages === 1 ? "package" : "packages"} (${summary.advisories} ${summary.advisories === 1 ? "advisory" : "advisories"})`,
            ],
            ["Possible secrets", summary.secrets],
            ["Code & config issues", summary.codeIssues],
            ["Workflow issues", summary.workflowIssues],
          ]}
        />
        <p className="mt-4 text-xs text-faint">
          The repository is read in memory and never run. Dependency data comes from OSV.dev; code
          findings are pattern matches to review, not proven vulnerabilities.
        </p>
      </div>
    </Panel>
  );
}
