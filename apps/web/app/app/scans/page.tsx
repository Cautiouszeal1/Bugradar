import type { Metadata } from "next";
import { LuPlay } from "react-icons/lu";

import { ScanTable } from "@/components/scans/scan-table";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader, Panel } from "@/components/ui/primitives";
import { listScans } from "@/lib/data";

export const metadata: Metadata = { title: "Scan History" };
export const dynamic = "force-dynamic";

export default async function ScansPage() {
  const scans = await listScans({ limit: 100 });
  return (
    <>
      <PageHeader
        title="Scan History"
        description="Every scan across your websites, newest first."
        actions={
          <ButtonLink href="/app/scans/new">
            <LuPlay aria-hidden /> New scan
          </ButtonLink>
        }
      />
      <Panel>
        <ScanTable scans={scans} showWebsite />
      </Panel>
    </>
  );
}
