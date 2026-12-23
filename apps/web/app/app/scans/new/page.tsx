import type { Metadata } from "next";
import Link from "next/link";
import { LuGlobe } from "react-icons/lu";

import { VerificationBadge } from "@/components/findings/badges";
import { StartScanForm } from "@/components/forms/website-forms";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/primitives";
import { getUsage, listWebsites } from "@/lib/data";

export const metadata: Metadata = { title: "New Scan" };
export const dynamic = "force-dynamic";

export default async function NewScanPage() {
  const [websites, usage] = await Promise.all([listWebsites(), getUsage()]);
  return (
    <>
      <PageHeader
        title="New scan"
        description={
          usage
            ? `${usage.scansToday} of ${usage.limits.max_scans_per_day} scans used in the last 24 hours. Up to ${usage.limits.max_pages_per_scan} pages per scan.`
            : undefined
        }
      />
      <Panel>
        {websites.length === 0 ? (
          <EmptyState
            icon={<LuGlobe />}
            title="Add a website first"
            action={<ButtonLink href="/app/websites/new">Add website</ButtonLink>}
          >
            You can scan a website once you&apos;ve verified that you control it.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {websites.map((site) => (
              <li key={site.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-text">{site.name}</p>
                  <p className="truncate font-mono text-xs text-faint">{site.origin}</p>
                </div>
                {site.verification_status === "verified" ? (
                  <StartScanForm websiteId={site.id} label="Scan now" />
                ) : (
                  <div className="flex items-center gap-3">
                    <VerificationBadge status={site.verification_status} />
                    <Link
                      href={`/app/websites/${site.id}`}
                      className="text-sm text-signal hover:underline"
                    >
                      Verify
                    </Link>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
