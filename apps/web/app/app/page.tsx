import { OverviewView } from "@/components/overview/overview-view";
import { getOverview } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const data = await getOverview();
  return <OverviewView data={data} />;
}
