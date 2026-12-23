import Link from "next/link";

import { CATEGORY_LABEL, pathOf } from "@bugradar/shared";

/** Page path for site findings; repository file (and line) for code findings. */
function findingLocation(f: { category: string; url: string; metadata?: Record<string, unknown> }) {
  const path = f.metadata?.path;
  if (f.category === "repository" && typeof path === "string") {
    const line = f.metadata?.line;
    return typeof line === "number" ? `${path}:${line}` : path;
  }
  return pathOf(f.url);
}

import type { FindingRow } from "@/lib/data";
import { timeAgo } from "@/lib/utils";

import { ConfidenceBadge, SeverityBadge, StatusBadge } from "./badges";

export function FindingsTable({
  rows,
  showWebsite = false,
  empty,
}: {
  rows: FindingRow[];
  showWebsite?: boolean;
  empty?: string;
}) {
  if (rows.length === 0)
    return <p className="px-5 py-10 text-center text-sm text-muted">{empty ?? "No findings."}</p>;
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full table-fixed text-left text-sm sm:min-w-[40rem]">
        <thead className="border-b border-line text-faint">
          <tr>
            <th scope="col" className="w-28 px-4 py-2.5 font-semibold sm:w-32 sm:px-5">
              Severity
            </th>
            <th scope="col" className="px-3 py-2.5 font-semibold">
              Finding
            </th>
            <th scope="col" className="hidden w-36 px-3 py-2.5 font-semibold lg:table-cell">
              Confidence
            </th>
            <th scope="col" className="hidden w-36 px-3 py-2.5 font-semibold sm:table-cell">
              Status
            </th>
            <th
              scope="col"
              className="hidden w-28 px-5 py-2.5 text-right font-semibold md:table-cell"
            >
              Last seen
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((f) => (
            <tr key={f.id} className="group hover:bg-ink-850">
              <td className="px-4 py-3 align-top sm:px-5">
                <SeverityBadge severity={f.severity} />
              </td>
              <td className="px-3 py-3 align-top">
                <Link
                  href={`/app/issues/${f.id}`}
                  className="block font-semibold text-text group-hover:text-signal"
                >
                  <span className="line-clamp-2">{f.title}</span>
                </Link>
                <p className="mt-0.5 truncate font-mono text-xs text-faint" title={f.url}>
                  {findingLocation(f)}
                </p>
                <p className="mt-0.5 truncate text-xs text-faint">
                  {showWebsite && f.websites?.name ? `${f.websites.name}, ` : ""}
                  {CATEGORY_LABEL[f.category]}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5 sm:hidden">
                  <StatusBadge status={f.status} />
                  <ConfidenceBadge confidence={f.confidence} />
                </div>
              </td>
              <td className="hidden px-3 py-3 align-top lg:table-cell">
                <ConfidenceBadge confidence={f.confidence} />
              </td>
              <td className="hidden px-3 py-3 align-top sm:table-cell">
                <StatusBadge status={f.status} />
              </td>
              <td className="hidden px-5 py-3 text-right align-top whitespace-nowrap text-muted md:table-cell">
                {timeAgo(f.last_seen_at)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
