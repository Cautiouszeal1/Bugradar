import "server-only";

import { discoverContacts as discover, type DiscoveryResult } from "@bugradar/shared/server";

import { crawlerUserAgent, describeFetchError, policyForSite } from "@/lib/site-fetch";

export type { DiscoveredContact, DiscoveryResult } from "@bugradar/shared/server";

/** Contact discovery for one registered website, with the app's network policy. */
export function discoverContacts(site: {
  origin: string;
  hostname: string;
  respect_robots: boolean;
}): Promise<DiscoveryResult> {
  return discover(
    { origin: site.origin, hostname: site.hostname },
    {
      policy: policyForSite(site.origin, site.hostname),
      respectRobots: site.respect_robots,
      userAgent: crawlerUserAgent(),
      describeError: describeFetchError,
    },
  );
}
