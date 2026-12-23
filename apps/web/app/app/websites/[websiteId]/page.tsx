import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { SEVERITIES, SEVERITY_LABEL, uuidSchema } from "@bugradar/shared";

import { SeverityBadge, VerificationBadge } from "@/components/findings/badges";
import { FindingsTable } from "@/components/findings/findings-table";
import {
  DeleteWebsiteForm,
  StartScanForm,
  WebsiteSettingsForm,
} from "@/components/forms/website-forms";
import { ScanProgress } from "@/components/scans/scan-progress";
import { ScanTable } from "@/components/scans/scan-table";
import { DataList, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { VerificationPanel } from "@/components/websites/verification-panel";
import {
  ACTIVE_STATUSES,
  getLatestVerification,
  getWebsite,
  listFindings,
  listScans,
} from "@/lib/data";
import { formatDateTime, timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Website" };

const METHOD_LABEL: Record<string, string> = {
  dns_txt: "a DNS TXT record",
  html_file: "an HTML file",
  meta_tag: "a meta tag",
};
export const dynamic = "force-dynamic";

export default async function WebsitePage({ params }: { params: Promise<{ websiteId: string }> }) {
  const { websiteId } = await params;
  if (!uuidSchema.safeParse(websiteId).success) notFound();
  const website = await getWebsite(websiteId);
  if (!website) notFound();
  const [verification, scans, findings] = await Promise.all([
    getLatestVerification(websiteId),
    listScans({ websiteId, limit: 20 }),
    listFindings({ website: websiteId, status: "active" }),
  ]);
  const verified = website.verification_status === "verified";
  const active = scans.find((s) => ["queued", "running", "cancel_requested"].includes(s.status));
  const latestDone = scans.find(
    (s) => s.kind === "full" && (s.status === "completed" || s.status === "partial"),
  );
  const counts = SEVERITIES.map((severity) => ({
    severity,
    count: findings.rows.filter(
      (f) => f.severity === severity && ACTIVE_STATUSES.includes(f.status),
    ).length,
  }));

  return (
    <>
      <PageHeader
        title={website.name}
        description={<span className="font-mono">{website.origin}</span>}
        actions={verified && !active ? <StartScanForm websiteId={website.id} /> : undefined}
      />
      <div className="mb-6 flex flex-wrap items-center gap-3 text-sm text-muted">
        <VerificationBadge status={website.verification_status} />
        {verified ? (
          <span>
            Verified {timeAgo(website.verified_at)}
            {website.verification_method
              ? ` with ${METHOD_LABEL[website.verification_method] ?? "a check"}`
              : ""}
          </span>
        ) : null}
      </div>

      {!verified ? <VerificationPanel website={website} verification={verification} /> : null}

      {active ? (
        <div className="mb-6">
          <ScanProgress
            scanId={active.id}
            initial={{
              status: active.status,
              progress: active.progress ?? {},
              maxPages: Number(active.config?.maxPages ?? 25),
            }}
          />
          <p className="mt-2 text-sm">
            <Link
              href={`/app/websites/${website.id}/scans/${active.id}`}
              className="text-signal hover:underline"
            >
              Open scan details
            </Link>
          </p>
        </div>
      ) : null}

      {verified ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_20rem] *:min-w-0">
          <Panel>
            <PanelHeader
              title="Open findings"
              action={
                <Link
                  href={`/app/issues?website=${website.id}`}
                  className="text-sm text-signal hover:underline"
                >
                  Filter in Bugs &amp; Issues
                </Link>
              }
            />
            <FindingsTable
              rows={findings.rows.slice(0, 25)}
              empty={latestDone ? "No open findings. Nice." : "Run a scan to see findings here."}
            />
          </Panel>
          <Panel>
            <PanelHeader title="Latest scan" />
            <div className="space-y-5 p-5">
              <DataList
                items={[
                  [
                    "Finished",
                    latestDone ? formatDateTime(latestDone.completed_at) : "No completed scan",
                  ],
                  ["Pages tested", latestDone?.summary?.pagesTested ?? "—"],
                  ["Links checked", latestDone?.summary?.linksChecked ?? "—"],
                ]}
              />
              <p className="text-sm font-semibold text-text">Open findings by severity</p>
              <ul className="space-y-2">
                {counts.map((c) => (
                  <li key={c.severity} className="flex items-center justify-between text-sm">
                    <SeverityBadge severity={c.severity} />
                    <span
                      className="tabular-nums text-text"
                      aria-label={`${c.count} ${SEVERITY_LABEL[c.severity]}`}
                    >
                      {c.count}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-faint">
                Monitoring schedules are coming later; scans run when you start them.
              </p>
            </div>
          </Panel>
        </div>
      ) : null}

      <Panel className="mt-6">
        <PanelHeader title="Scan history" />
        <ScanTable scans={scans} />
      </Panel>

      <div className="mt-6 grid gap-6 lg:grid-cols-2 *:min-w-0">
        <Panel>
          <PanelHeader title="Website settings" />
          <div className="p-5">
            <WebsiteSettingsForm website={website} />
          </div>
        </Panel>
        <Panel className="border-critical/30">
          <PanelHeader
            title="Delete website"
            description="Removes the website with all its scans, findings, evidence and reports."
          />
          <div className="p-5">
            <DeleteWebsiteForm websiteId={website.id} name={website.name} />
          </div>
        </Panel>
      </div>
    </>
  );
}
