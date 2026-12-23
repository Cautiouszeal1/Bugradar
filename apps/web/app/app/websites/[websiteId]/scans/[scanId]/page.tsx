import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { pathOf, SCAN_KIND_LABEL, uuidSchema } from "@bugradar/shared";

import { ScanStatusBadge } from "@/components/findings/badges";
import { FindingsTable } from "@/components/findings/findings-table";
import { CancelScanForm } from "@/components/forms/website-forms";
import {
  MetricCells,
  PerformancePanel,
  RepositorySummaryPanel,
  SecurityPanel,
  SeoPanel,
} from "@/components/scans/check-summaries";
import { ScanProgress } from "@/components/scans/scan-progress";
import { DataList, Notice, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { getScan, listScanFindings, listScanPages } from "@/lib/data";
import { formatDateTime, formatDuration } from "@/lib/utils";

export const metadata: Metadata = { title: "Scan" };
export const dynamic = "force-dynamic";

export default async function ScanPage({
  params,
}: {
  params: Promise<{ websiteId: string; scanId: string }>;
}) {
  const { websiteId, scanId } = await params;
  if (!uuidSchema.safeParse(scanId).success) notFound();
  const scan = await getScan(scanId);
  if (!scan || scan.website_id !== websiteId) notFound();
  const [pages, findings] = await Promise.all([listScanPages(scanId), listScanFindings(scanId)]);
  const active = ["queued", "running", "cancel_requested"].includes(scan.status);
  const tested = pages.filter((p) => p.tested);
  const skipped = pages.filter((p) => !p.tested);
  const repository = scan.kind === "repository";
  const verificationScan =
    scan.kind === "verification" || (repository && Boolean(scan.target_finding_id));
  const hasMetrics = pages.some((p) => p.metrics);
  const repoName = repository
    ? `${String(scan.config?.owner ?? "")}/${String(scan.config?.name ?? "")}`
    : "";

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href={`/app/websites/${websiteId}`} className="text-signal hover:underline">
          ← {scan.websites?.name ?? "Website"}
        </Link>
      </p>
      <PageHeader
        title={
          repository
            ? scan.target_finding_id
              ? "Fix verification (code check)"
              : "Code check"
            : scan.kind === "verification"
              ? "Fix verification scan"
              : SCAN_KIND_LABEL[scan.kind]
        }
        description={
          repository ? (
            <>
              <span className="font-mono">{repoName}</span>, requested{" "}
              {formatDateTime(scan.requested_at)}
            </>
          ) : (
            `Requested ${formatDateTime(scan.requested_at)}`
          )
        }
        actions={
          active && scan.status !== "cancel_requested" ? (
            <CancelScanForm scanId={scan.id} />
          ) : (
            <ScanStatusBadge status={scan.status} />
          )
        }
      />

      {active ? (
        <div className="mb-6">
          <ScanProgress
            scanId={scan.id}
            initial={{
              status: scan.status,
              kind: scan.kind,
              progress: scan.progress ?? {},
              maxPages: Number(scan.config?.maxPages ?? 25),
            }}
          />
        </div>
      ) : null}

      {scan.status === "failed" ? (
        <Notice
          tone="error"
          title={repository ? "The code check failed" : "The scan failed"}
          className="mb-6"
        >
          {scan.error_message ?? "No details were recorded."}
        </Notice>
      ) : null}
      {scan.summary?.notes?.length ? (
        <Notice tone="warning" title="Notes from this scan" className="mb-6">
          <ul className="list-disc space-y-1 pl-4">
            {scan.summary.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {verificationScan && scan.summary?.verification ? (
        <Notice
          tone={
            scan.summary.verification.reproduced
              ? "error"
              : scan.summary.verification.reproduced === false
                ? "success"
                : "warning"
          }
          className="mb-6"
          title={
            scan.summary.verification.reproduced
              ? "The issue is still present"
              : scan.summary.verification.reproduced === false
                ? "The issue is gone"
                : "Inconclusive"
          }
        >
          {scan.target_finding_id ? (
            <Link href={`/app/issues/${scan.target_finding_id}`} className="text-signal underline">
              Open the finding
            </Link>
          ) : null}
        </Notice>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[18rem_1fr] *:min-w-0">
        <div className="space-y-6">
          <Panel>
            <PanelHeader title="Summary" />
            <div className="p-5">
              <DataList
                items={[
                  ["Status", <ScanStatusBadge key="s" status={scan.status} />],
                  ["Started", formatDateTime(scan.started_at)],
                  ["Finished", formatDateTime(scan.completed_at)],
                  ["Duration", formatDuration(scan.summary?.durationMs)],
                  ...(repository
                    ? ([
                        [
                          "Files read",
                          scan.summary?.repository?.filesScanned ??
                            scan.progress?.filesScanned ??
                            "—",
                        ],
                        ["Resolved", scan.summary?.findingsResolved ?? "—"],
                      ] as Array<[string, string | number]>)
                    : ([
                        [
                          "Pages tested",
                          scan.summary?.pagesTested ?? scan.progress?.pagesTested ?? "—",
                        ],
                        [
                          "Pages found",
                          scan.summary?.pagesDiscovered ?? scan.progress?.pagesDiscovered ?? "—",
                        ],
                        ["Links checked", scan.summary?.linksChecked ?? "—"],
                      ] as Array<[string, string | number]>)),
                  ["New findings", scan.summary?.findingsCreated ?? "—"],
                  ["Seen again", scan.summary?.findingsUpdated ?? "—"],
                  ["Errors", scan.summary?.errors ?? "—"],
                ]}
              />
            </div>
          </Panel>
        </div>
        <div className="space-y-6">
          {scan.summary?.repository ? (
            <RepositorySummaryPanel summary={scan.summary.repository} />
          ) : null}
          <Panel>
            <PanelHeader
              title={active ? "New in this scan" : `New in this scan (${findings.created.length})`}
            />
            <FindingsTable
              rows={findings.created}
              empty={active ? "Findings appear when the scan finishes." : "No new findings."}
            />
          </Panel>
          {findings.seen.length > 0 ? (
            <Panel>
              <PanelHeader title={`Also seen in this scan (${findings.seen.length})`} />
              <FindingsTable rows={findings.seen} />
            </Panel>
          ) : null}
        </div>
      </div>

      {scan.summary?.performance || scan.summary?.security || scan.summary?.seo ? (
        <div className="mt-6 grid gap-6 lg:grid-cols-3 *:min-w-0">
          {scan.summary.performance ? (
            <PerformancePanel summary={scan.summary.performance} />
          ) : null}
          {scan.summary.security ? <SecurityPanel summary={scan.summary.security} /> : null}
          {scan.summary.seo ? <SeoPanel summary={scan.summary.seo} /> : null}
        </div>
      ) : null}

      {repository ? null : (
        <Panel className="mt-6">
          <PanelHeader
            title={active ? "Pages tested" : `Pages tested (${tested.length})`}
            description={
              skipped.length
                ? `${skipped.length} discovered ${skipped.length === 1 ? "page was" : "pages were"} not tested; reasons are listed below.`
                : undefined
            }
          />
          <div className="relative overflow-x-auto">
            <table
              className={`w-full ${hasMetrics ? "min-w-[44rem]" : "min-w-[36rem]"} table-fixed text-left text-sm`}
            >
              <thead className="border-b border-line text-faint">
                <tr>
                  <th scope="col" className="px-5 py-2.5 font-semibold">
                    Page
                  </th>
                  <th scope="col" className="w-48 px-3 py-2.5 font-semibold">
                    Status
                  </th>
                  <th scope="col" className="w-24 px-3 py-2.5 text-right font-semibold">
                    Load
                  </th>
                  {hasMetrics ? (
                    <>
                      <th scope="col" className="w-20 px-3 py-2.5 text-right font-semibold">
                        Score
                      </th>
                      <th scope="col" className="w-20 px-3 py-2.5 text-right font-semibold">
                        <abbr title="Largest Contentful Paint" className="no-underline">
                          LCP
                        </abbr>
                      </th>
                    </>
                  ) : null}
                  <th scope="col" className="w-28 px-5 py-2.5 text-right font-semibold">
                    Findings
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pages.map((page) => (
                  <tr key={page.id}>
                    <td className="px-5 py-2.5">
                      <p className="truncate font-mono text-xs text-text" title={page.url}>
                        {pathOf(page.url)}
                      </p>
                      {page.title ? (
                        <p className="truncate text-xs text-faint">{page.title}</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-muted">
                      {page.tested ? (
                        (page.status_code ?? "no response")
                      ) : (
                        <span className="text-faint">Skipped: {page.skip_reason}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted">
                      {page.load_ms ? `${(page.load_ms / 1000).toFixed(1)} s` : "—"}
                    </td>
                    {hasMetrics ? <MetricCells metrics={page.metrics} /> : null}
                    <td className="px-5 py-2.5 text-right tabular-nums text-muted">
                      {page.tested ? page.findings_count : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pages.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-muted">
                {active ? "Pages appear when the scan finishes." : "No pages were recorded."}
              </p>
            ) : null}
          </div>
        </Panel>
      )}
    </>
  );
}
