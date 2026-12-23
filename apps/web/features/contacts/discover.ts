import "server-only";

import {
  DEFAULT_NETWORK_POLICY,
  discoverContacts as discover,
  discoverRepositoryContacts,
  type DiscoveryResult,
} from "@bugradar/shared/server";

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

/**
 * Website sources plus SECURITY.md from the website's repositories whose
 * ownership the user verified (GitHub's own security-policy file).
 */
export async function discoverAllContacts(
  site: { origin: string; hostname: string; respect_robots: boolean },
  repositories: ReadonlyArray<{ owner: string; name: string }>,
): Promise<DiscoveryResult> {
  const [fromSite, fromRepos] = await Promise.all([
    discoverContacts(site),
    repositories.length > 0
      ? discoverRepositoryContacts(repositories, {
          policy: DEFAULT_NETWORK_POLICY,
          userAgent: crawlerUserAgent(),
        })
      : Promise.resolve({ contacts: [], notes: [] }),
  ]);
  return {
    contacts: [...fromSite.contacts, ...fromRepos.contacts],
    notes: [...fromSite.notes, ...fromRepos.notes],
  };
}
