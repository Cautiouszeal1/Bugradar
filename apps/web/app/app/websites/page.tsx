import type { Metadata } from "next";
import Link from "next/link";
import { LuGlobe, LuPlus } from "react-icons/lu";

import { ScanStatusBadge, VerificationBadge } from "@/components/findings/badges";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/primitives";
import { ACTIVE_STATUSES, listScans, listWebsites } from "@/lib/data";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "My Websites" };
export const dynamic = "force-dynamic";

export default async function WebsitesPage() {
  const supabase = await createSupabaseServerClient();
  const [websites, scans, findings] = await Promise.all([
    listWebsites(),
    listScans({ limit: 200 }),
    supabase
      .from("findings")
      .select("website_id, status")
      .in("status", ACTIVE_STATUSES)
      .limit(10000),
  ]);
  const latestScan = new Map<string, (typeof scans)[number]>();
  for (const scan of scans)
    if (!latestScan.has(scan.website_id)) latestScan.set(scan.website_id, scan);
  const openCounts = new Map<string, number>();
  for (const row of (findings.data ?? []) as Array<{ website_id: string }>)
    openCounts.set(row.website_id, (openCounts.get(row.website_id) ?? 0) + 1);

  return (
    <>
      <PageHeader
        title="My Websites"
        description="Domains you've registered. Verified domains can be scanned."
        actions={
          <ButtonLink href="/app/websites/new">
            <LuPlus aria-hidden /> Add website
          </ButtonLink>
        }
      />
      <Panel>
        {websites.length === 0 ? (
          <EmptyState
            icon={<LuGlobe />}
            title="No websites yet"
            action={<ButtonLink href="/app/websites/new">Add website</ButtonLink>}
          >
            Add the first domain you want to test. You&apos;ll verify ownership before the first
            scan.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {websites.map((site) => {
              const scan = latestScan.get(site.id);
              return (
                <li key={site.id}>
                  <Link
                    href={`/app/websites/${site.id}`}
                    className="flex flex-wrap items-center gap-4 px-5 py-4 hover:bg-ink-850"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-text">{site.name}</p>
                      <p className="truncate font-mono text-xs text-faint">{site.origin}</p>
                    </div>
                    <VerificationBadge status={site.verification_status} />
                    <div className="w-36 text-sm text-muted">
                      {scan ? (
                        <span className="flex items-center gap-2">
                          <ScanStatusBadge status={scan.status} />
                        </span>
                      ) : (
                        "Never scanned"
                      )}
                    </div>
                    <div className="w-28 text-right text-sm">
                      <span className="font-semibold tabular-nums text-text">
                        {openCounts.get(site.id) ?? 0}
                      </span>{" "}
                      <span className="text-muted">open</span>
                      <p className="text-xs text-faint">
                        {scan ? timeAgo(scan.requested_at) : "\u00a0"}
                      </p>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </>
  );
}
