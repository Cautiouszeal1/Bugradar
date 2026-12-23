import "server-only";

import { CRAWLER_TOKEN, CRAWLER_VERSION, isLoopbackHostname } from "@bugradar/shared";
import {
  DEFAULT_NETWORK_POLICY,
  EgressBlockedError,
  type NetworkPolicy,
  SafeFetchError,
} from "@bugradar/shared/server";

import { appUrl, devLoopbackAllowed } from "@/lib/env";

/**
 * Network policy for server-side requests to a registered website: public
 * addresses on ports 80/443 only. In development, VERIFICATION_DEV_ALLOW_LOOPBACK
 * additionally allows the local fixture site's exact port.
 */
export function policyForSite(origin: string, hostname: string): NetworkPolicy {
  if (devLoopbackAllowed() && isLoopbackHostname(hostname)) {
    const url = new URL(origin);
    return {
      allowedPorts: [url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80],
      allowLoopback: true,
    };
  }
  return DEFAULT_NETWORK_POLICY;
}

/** Redirects may only stay on the same hostname. */
export const sameHostRedirect = (from: URL, to: URL) => from.hostname === to.hostname;

/** A user-facing explanation that never leaks internal details. */
export function describeFetchError(error: unknown): string {
  if (error instanceof EgressBlockedError)
    return `BugRadar won't connect to this address: ${error.reason}.`;
  if (error instanceof SafeFetchError) {
    if (error.code === "REDIRECT_OUT_OF_SCOPE")
      return "The site redirected to a different host. Serve the file or tag on this exact hostname.";
    if (error.code === "TIMEOUT") return "The site took too long to respond.";
    if (error.code === "TLS_ERROR")
      return "The site's HTTPS certificate isn't valid for this hostname.";
    return error.message;
  }
  return "The request couldn't be completed. Try again.";
}

/** Identifies BugRadar to the sites it contacts, with a link to the crawler docs. */
export function crawlerUserAgent(): string {
  return `Mozilla/5.0 (compatible; ${CRAWLER_TOKEN}/${CRAWLER_VERSION}; +${appUrl()}/docs#crawler)`;
}
