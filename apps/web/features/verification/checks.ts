import "server-only";

import { Resolver, resolveTxt } from "node:dns/promises";

// Public resolvers queried directly: the hosting platform's own resolver can keep
// remembering "no record" for up to an hour after an earlier check.
const PUBLIC_RESOLVERS = [["1.1.1.1", "1.0.0.1"], ["8.8.8.8", "8.8.4.4"], ["9.9.9.9"]];

/**
 * Asks the domain's authoritative nameservers directly, so a record that was just
 * added or changed is seen immediately instead of after public caches expire.
 */
async function lookupTxtAtSource(name: string): Promise<string[][]> {
  const labels = name.split(".");
  const finder = new Resolver({ timeout: 4_000, tries: 1 });
  finder.setServers(["1.1.1.1", "8.8.8.8"]);
  for (let i = 1; i < labels.length - 1; i++) {
    const zone = labels.slice(i).join(".");
    const ns = await finder.resolveNs(zone).catch(() => [] as string[]);
    if (ns.length === 0) continue;
    const ips = (
      await Promise.all(
        ns.slice(0, 3).map((host) => finder.resolve4(host).catch(() => [] as string[])),
      )
    ).flat();
    if (ips.length === 0) break;
    const authoritative = new Resolver({ timeout: 4_000, tries: 2 });
    authoritative.setServers(ips.slice(0, 4));
    return authoritative.resolveTxt(name);
  }
  throw new Error("no nameservers");
}

async function lookupTxt(name: string): Promise<string[][]> {
  const attempts = PUBLIC_RESOLVERS.map(async (servers) => {
    const resolver = new Resolver({ timeout: 4_000, tries: 2 });
    resolver.setServers(servers);
    return resolver.resolveTxt(name);
  });
  attempts.push(resolveTxt(name)); // the platform's resolver, in case outbound DNS is restricted
  attempts.push(lookupTxtAtSource(name)); // the domain's own nameservers: no cached old values
  const results = await Promise.allSettled(attempts);
  const found = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  if (found.length > 0) return found;
  throw new Error("not found");
}

import {
  findVerificationMetaTokens,
  isLoopbackHostname,
  txtRecordsContainToken,
  VERIFICATION,
  type VerificationMethod,
  verificationRecordName,
} from "@bugradar/shared";
import { safeFetch } from "@bugradar/shared/server";

import {
  crawlerUserAgent,
  describeFetchError,
  policyForSite,
  sameHostRedirect,
} from "@/lib/site-fetch";

export type CheckResult = { ok: true } | { ok: false; error: string };

// Verification refuses cross-host redirects: otherwise anyone could "verify" a
// domain through an open redirect that points at a page they control.

export async function runVerificationCheck(
  site: { origin: string; hostname: string },
  method: VerificationMethod,
  token: string,
): Promise<CheckResult> {
  if (method === "dns_txt") {
    if (isLoopbackHostname(site.hostname))
      return {
        ok: false,
        error: "DNS verification isn't available for local addresses. Use the HTML file method.",
      };
    const name = verificationRecordName(site.hostname);
    try {
      const records = await Promise.race([
        lookupTxt(name),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 8_000)),
      ]);
      if (txtRecordsContainToken(records, token)) return { ok: true };
      return {
        ok: false,
        error: `Found ${records.length} TXT record(s) at ${name}, but none has the expected value.`,
      };
    } catch {
      return {
        ok: false,
        error: `No TXT record found at ${name} yet. DNS changes can take a few minutes to appear.`,
      };
    }
  }

  const policy = policyForSite(site.origin, site.hostname);
  try {
    if (method === "html_file") {
      const url = new URL(VERIFICATION.htmlFilePath, site.origin).toString();
      const response = await safeFetch(url, {
        policy,
        maxBytes: 4_096,
        timeoutMs: 8_000,
        allowRedirect: sameHostRedirect,
        userAgent: crawlerUserAgent(),
      });
      if (response.status !== 200)
        return {
          ok: false,
          error: `${VERIFICATION.htmlFilePath} returned HTTP ${response.status}.`,
        };
      return response.body.toString("utf8").includes(token)
        ? { ok: true }
        : { ok: false, error: "The file was found, but it doesn't contain the token." };
    }
    const response = await safeFetch(site.origin, {
      policy,
      maxBytes: 524_288,
      timeoutMs: 8_000,
      allowRedirect: sameHostRedirect,
      userAgent: crawlerUserAgent(),
    });
    if (response.status !== 200)
      return { ok: false, error: `The homepage returned HTTP ${response.status}.` };
    const tokens = findVerificationMetaTokens(response.body.toString("utf8"));
    if (tokens.includes(token)) return { ok: true };
    return {
      ok: false,
      error:
        tokens.length > 0
          ? "A bugradar-verification meta tag was found, but its content doesn't match the token."
          : "No bugradar-verification meta tag was found in the homepage HTML.",
    };
  } catch (error) {
    return { ok: false, error: describeFetchError(error) };
  }
}
