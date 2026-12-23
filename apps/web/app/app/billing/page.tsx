import type { Metadata } from "next";

import { plural } from "@bugradar/shared";

import { Notice, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { getUsage } from "@/lib/data";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Billing" };
export const dynamic = "force-dynamic";

function Meter({
  label,
  used,
  limit,
  hint,
}: {
  label: string;
  used: number;
  limit: number;
  hint?: string;
}) {
  const ratio = limit > 0 ? Math.min(1, used / limit) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-text">{label}</span>
        <span className="tabular-nums text-muted">
          {used} of {limit}
        </span>
      </div>
      <div
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-ink-800"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={used}
      >
        <div
          className={cn("h-full rounded-full", ratio >= 1 ? "bg-high" : "bg-signal-strong")}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
      {hint ? <p className="mt-1 text-xs text-faint">{hint}</p> : null}
    </div>
  );
}

export default async function BillingPage() {
  const usage = await getUsage();
  return (
    <>
      <PageHeader
        title="Billing"
        description="BugRadar is in a free private beta. There's nothing to pay."
      />
      {!usage ? (
        <Notice tone="error">Usage couldn&apos;t be loaded. Refresh to try again.</Notice>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2 *:min-w-0">
          <Panel>
            <PanelHeader
              title={`${usage.planLabel} plan`}
              description="Limits reset on a rolling 24-hour window."
            />
            <div className="space-y-5 p-5">
              <Meter label="Websites" used={usage.websites} limit={usage.limits.max_websites} />
              <Meter
                label="Verified websites"
                used={usage.verifiedWebsites}
                limit={usage.limits.max_verified_websites}
              />
              <Meter
                label="Scans in the last 24 hours"
                used={usage.scansToday}
                limit={usage.limits.max_scans_per_day}
              />
              <Meter
                label="Fix verifications in the last 24 hours"
                used={usage.verificationScansToday}
                limit={usage.limits.max_verification_scans_per_day}
              />
              {usage.limits.max_repositories !== undefined ? (
                <Meter
                  label="Connected repositories"
                  used={usage.repositories ?? 0}
                  limit={usage.limits.max_repositories}
                />
              ) : null}
              {usage.limits.max_repository_scans_per_day !== undefined ? (
                <Meter
                  label="Code checks in the last 24 hours"
                  used={usage.repositoryScansToday ?? 0}
                  limit={usage.limits.max_repository_scans_per_day}
                />
              ) : null}
            </div>
          </Panel>
          <Panel>
            <PanelHeader title="Scan limits" />
            <ul className="space-y-2 p-5 text-sm text-muted">
              <li>Up to {usage.limits.max_pages_per_scan} pages per scan</li>
              <li>{plural(usage.limits.max_concurrent_scans, "scan")} running at a time</li>
              <li>
                At least {plural(usage.limits.min_minutes_between_scans, "minute")} between scans of
                the same website
              </li>
            </ul>
            <p className="border-t border-line px-5 py-4 text-sm text-faint">
              Paid plans will come once real usage and running costs are understood. Nothing is
              charged today.
            </p>
          </Panel>
        </div>
      )}
    </>
  );
}
