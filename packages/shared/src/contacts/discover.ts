// Contact discovery from sources a site publishes for this purpose. Node-only
// (uses safeFetch); exported from @bugradar/shared/server.

import {
  safeFetch,
  type NetworkPolicy,
  type SafeFetchOptions,
  type SafeResponse,
  EgressBlockedError,
  SafeFetchError,
} from "../net/safe-fetch";
import { CRAWLER_TOKEN, type ContactType, type ContactVerificationState } from "../types/domain";
import { extractContactPageLinks, extractRoleEmails } from "../utils/contact-links";
import {
  ALLOW_ALL_ROBOTS,
  DISALLOW_ALL_ROBOTS,
  isPathAllowed,
  parseRobotsTxt,
  type Robots,
} from "../utils/robots";
import { classifyContactUri, parseSecurityTxt } from "../utils/security-txt";
import { isInScope } from "../utils/url";

export interface DiscoveredContact {
  contactType: ContactType;
  valueKind: "email" | "url" | "phone";
  value: string;
  sourceUrl: string;
  verificationState: ContactVerificationState;
  intendedForSecurity: boolean;
  details: Record<string, unknown>;
}

export interface DiscoveryResult {
  contacts: DiscoveredContact[];
  notes: string[];
}

export interface DiscoverySite {
  origin: string;
  hostname: string;
}

export interface DiscoveryOptions {
  policy: NetworkPolicy;
  respectRobots: boolean;
  userAgent?: string;
  /** Turns a fetch error into a short user-facing note. */
  describeError?: (error: unknown) => string;
}

function defaultDescribe(error: unknown): string {
  if (error instanceof EgressBlockedError) return `blocked (${error.reason})`;
  if (error instanceof SafeFetchError) return error.message;
  return "the request failed";
}

const isHtml = (r: SafeResponse) =>
  (r.headers["content-type"] ?? "").toLowerCase().includes("text/html");
const isPlainText = (r: SafeResponse) =>
  (r.headers["content-type"] ?? "").toLowerCase().startsWith("text/plain");

/**
 * Reads only sources a site publishes for this purpose: security.txt
 * (RFC 9116), plus contact, support and disclosure-policy pages linked from
 * the homepage, and role addresses published on those pages. No addresses
 * are guessed, and nothing outside the role list is collected.
 */
export async function discoverContacts(
  site: DiscoverySite,
  options: DiscoveryOptions,
): Promise<DiscoveryResult> {
  const describeFetchError = options.describeError ?? defaultDescribe;
  const fetchOptions = (maxBytes: number): SafeFetchOptions => ({
    policy: options.policy,
    maxBytes,
    timeoutMs: 8_000,
    ...(options.userAgent ? { userAgent: options.userAgent } : {}),
    // Redirects may only stay on the site or move to/from its www alias.
    allowRedirect: (_from, to) => isInScope(to.toString(), site.hostname),
  });
  const notes: string[] = [];
  const contacts: DiscoveredContact[] = [];

  const [securityTxt, robots] = await Promise.all([
    readSecurityTxt(site, fetchOptions(32_768), notes, describeFetchError),
    options.respectRobots
      ? readRobots(site.origin, fetchOptions(512_000))
      : Promise.resolve(ALLOW_ALL_ROBOTS),
  ]);
  contacts.push(...securityTxt);

  const allowed = (url: string) => {
    const u = new URL(url);
    return isPathAllowed(robots, CRAWLER_TOKEN, `${u.pathname}${u.search}`);
  };

  if (!allowed(site.origin)) {
    notes.push(
      "robots.txt asks crawlers not to read the homepage, so linked contact pages weren't checked.",
    );
    return { contacts: dedupe(contacts), notes };
  }

  let home: SafeResponse;
  try {
    home = await safeFetch(site.origin, fetchOptions(524_288));
  } catch (error) {
    notes.push(`Homepage: ${describeFetchError(error)}`);
    return { contacts: dedupe(contacts), notes };
  }
  if (home.status !== 200 || !isHtml(home)) {
    notes.push(
      `The homepage returned HTTP ${home.status}${home.status === 200 ? " but isn't HTML" : ""}, so no linked pages were checked.`,
    );
    return { contacts: dedupe(contacts), notes };
  }

  const links = extractContactPageLinks(home.body.toString("utf8"), home.url, site.hostname).filter(
    (link) => {
      if (allowed(link.url)) return true;
      notes.push(`Skipped ${new URL(link.url).pathname}: robots.txt disallows it.`);
      return false;
    },
  );
  if (links.length === 0)
    notes.push(
      "The homepage doesn't link to a contact, support or disclosure page that BugRadar recognises.",
    );

  const pages = await Promise.all(
    links.map(async (link) => {
      try {
        return { link, response: await safeFetch(link.url, fetchOptions(262_144)) };
      } catch (error) {
        notes.push(`${new URL(link.url).pathname}: ${describeFetchError(error)}`);
        return { link, response: null };
      }
    }),
  );

  for (const { link, response } of pages) {
    if (!response) continue;
    if (response.status !== 200 || !isHtml(response)) {
      notes.push(`${new URL(link.url).pathname} returned HTTP ${response.status}; not saved.`);
      continue;
    }
    const isPolicy = link.type === "security_policy";
    contacts.push({
      contactType: link.type,
      valueKind: "url",
      value: link.url,
      sourceUrl: home.url,
      verificationState: "valid",
      intendedForSecurity: isPolicy,
      details: { linkText: link.text, finalUrl: response.url },
    });
    for (const published of extractRoleEmails(response.body.toString("utf8"), site.hostname)) {
      contacts.push({
        contactType: link.type,
        valueKind: "email",
        value: published.email,
        sourceUrl: link.url,
        // A mailbox can't be checked without sending to it.
        verificationState: "unverified",
        intendedForSecurity: isPolicy || published.forSecurity,
        details: { publishedOn: link.url },
      });
    }
  }

  return { contacts: dedupe(contacts), notes };
}

async function readSecurityTxt(
  site: DiscoverySite,
  options: SafeFetchOptions,
  notes: string[],
  describeFetchError: (error: unknown) => string,
): Promise<DiscoveredContact[]> {
  for (const path of ["/.well-known/security.txt", "/security.txt"]) {
    const url = new URL(path, site.origin).toString();
    let response: SafeResponse;
    try {
      response = await safeFetch(url, options);
    } catch (error) {
      notes.push(`${path}: ${describeFetchError(error)}`);
      continue;
    }
    // A 200 HTML page here is usually a "soft 404", not a security.txt file.
    if (response.status !== 200 || !isPlainText(response)) continue;
    const parsed = parseSecurityTxt(response.body.toString("utf8"));
    if (parsed.data.contacts.length === 0) {
      notes.push(`${path} has no Contact field.`);
      continue;
    }
    const https = new URL(response.url).protocol === "https:";
    const state: ContactVerificationState = parsed.expired
      ? "expired"
      : parsed.valid && https
        ? "valid"
        : "unverified";
    if (!https)
      notes.push(
        `${path} was served over HTTP; RFC 9116 requires HTTPS, so its contacts are marked unverified.`,
      );
    for (const issue of parsed.issues.slice(0, 3)) notes.push(`security.txt: ${issue}`);
    const details = {
      expires: parsed.data.expires,
      signed: parsed.data.signed,
      preferredLanguages: parsed.data.preferredLanguages,
      encryption: parsed.data.encryption.slice(0, 3),
    };
    const out: DiscoveredContact[] = [];
    for (const uri of parsed.data.contacts.slice(0, 10)) {
      const contact = classifyContactUri(uri);
      if (!contact) continue;
      out.push({
        contactType: "security_txt_contact",
        valueKind: contact.kind,
        value: contact.value,
        sourceUrl: response.url,
        verificationState: state,
        intendedForSecurity: true,
        details,
      });
    }
    for (const policyUri of parsed.data.policies.slice(0, 3)) {
      const contact = classifyContactUri(policyUri);
      if (contact?.kind !== "url") continue;
      out.push({
        contactType: "security_policy",
        valueKind: "url",
        value: contact.value,
        sourceUrl: response.url,
        verificationState: state,
        intendedForSecurity: true,
        details: { from: "security.txt Policy field" },
      });
    }
    return out;
  }
  notes.push("No security.txt file was found at /.well-known/security.txt.");
  return [];
}

async function readRobots(origin: string, options: SafeFetchOptions): Promise<Robots> {
  try {
    const response = await safeFetch(new URL("/robots.txt", origin).toString(), options);
    if (response.status >= 200 && response.status < 300)
      return parseRobotsTxt(response.body.toString("utf8"));
    // RFC 9309: a server error means "assume everything is disallowed".
    return response.status >= 500 ? DISALLOW_ALL_ROBOTS : ALLOW_ALL_ROBOTS;
  } catch {
    return DISALLOW_ALL_ROBOTS;
  }
}

function dedupe(list: DiscoveredContact[]): DiscoveredContact[] {
  const map = new Map<string, DiscoveredContact>();
  for (const c of list) {
    const key = `${c.contactType}|${c.value}`;
    if (!map.has(key)) map.set(key, c);
  }
  return [...map.values()];
}
