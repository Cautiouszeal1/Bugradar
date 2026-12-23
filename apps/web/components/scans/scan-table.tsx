import Link from "next/link";

import { SCAN_KIND_LABEL } from "@bugradar/shared";

import { ScanStatusBadge } from "@/components/findings/badges";
import type { ScanRow } from "@/lib/data";
import { formatDuration, timeAgo } from "@/lib/utils";

export function ScanTable({
  scans,
  showWebsite = false,
}: {
  scans: ScanRow[];
  showWebsite?: boolean;
}) {
  if (scans.length === 0)
    return <p className="px-5 py-10 text-center text-sm text-muted">No scans yet.</p>;
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="border-b border-line text-faint">
          <tr>
            {showWebsite ? (
              <th scope="col" className="px-5 py-2.5 font-semibold">
                Website
              </th>
            ) : null}
            <th
              scope="col"
              className={showWebsite ? "px-3 py-2.5 font-semibold" : "px-5 py-2.5 font-semibold"}
            >
              Type
            </th>
            <th scope="col" className="px-3 py-2.5 font-semibold">
              Status
            </th>
            <th scope="col" className="px-3 py-2.5 text-right font-semibold">
              Pages / files
            </th>
            <th scope="col" className="px-3 py-2.5 text-right font-semibold">
              New / seen
            </th>
            <th scope="col" className="hidden px-3 py-2.5 font-semibold md:table-cell">
              Duration
            </th>
            <th scope="col" className="px-5 py-2.5 text-right font-semibold">
              Requested
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {scans.map((scan) => {
            const href = `/app/websites/${scan.website_id}/scans/${scan.id}`;
            return (
              <tr key={scan.id} className="hover:bg-ink-850">
                {showWebsite ? (
                  <td className="px-5 py-3 font-semibold text-text">
                    <Link href={href} className="hover:text-signal">
                      {scan.websites?.name ?? "Website"}
                    </Link>
                  </td>
                ) : null}
                <td className={showWebsite ? "px-3 py-3" : "px-5 py-3"}>
                  <Link href={href} className="text-text hover:text-signal">
                    {scan.kind === "repository" && scan.target_finding_id
                      ? "Fix verification (code)"
                      : SCAN_KIND_LABEL[scan.kind]}
                    {scan.kind === "repository" && scan.config?.owner ? (
                      <span className="block truncate font-mono text-xs text-faint">
                        {String(scan.config.owner)}/{String(scan.config.name ?? "")}
                      </span>
                    ) : null}
                  </Link>
                </td>
                <td className="px-3 py-3">
                  <ScanStatusBadge status={scan.status} />
                </td>
                <td className="px-3 py-3 text-right tabular-nums text-muted">
                  {scan.kind === "repository"
                    ? (scan.summary?.repository?.filesScanned ?? scan.progress?.filesScanned ?? "—")
                    : (scan.summary?.pagesTested ?? scan.progress?.pagesTested ?? "—")}
                </td>
                <td className="px-3 py-3 text-right tabular-nums text-muted">
                  {scan.summary
                    ? `${scan.summary.findingsCreated} / ${scan.summary.findingsUpdated}`
                    : "—"}
                </td>
                <td className="hidden px-3 py-3 text-muted md:table-cell">
                  {formatDuration(scan.summary?.durationMs)}
                </td>
                <td className="px-5 py-3 text-right whitespace-nowrap text-muted">
                  {timeAgo(scan.requested_at)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
