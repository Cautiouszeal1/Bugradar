// Finds the contact, support and disclosure-policy pages that a site links to
// from its own HTML, and role addresses (support@, security@ …) published as
// mailto: links on those pages. Nothing is guessed: only links and addresses
// the site itself publishes are returned, and personal-looking addresses
// (anything outside the role list) are ignored.

import { anchors, htmlAttribute, htmlText } from "./html";
import { isInScope, isStateChangingUrl } from "./url";

export type ContactPageType = "contact_page" | "support_page" | "security_policy";

export interface ContactPageLink {
  type: ContactPageType;
  url: string;
  text: string;
}

const PAGE_PATTERNS: ReadonlyArray<{ type: ContactPageType; path: RegExp; text: RegExp }> = [
  {
    type: "security_policy",
    path: /(?:^|\/)(?:vulnerability-disclosure(?:-policy)?|responsible-disclosure|coordinated-disclosure|disclosure-policy|bug-bounty|vdp)(?:\/|\.html?$|$)/,
    text: /\b(?:vulnerability disclosure|responsible disclosure|coordinated disclosure|report a (?:security )?vulnerability|bug bounty)\b/i,
  },
  {
    type: "contact_page",
    path: /(?:^|\/)(?:contact|contact-us|contactus|get-in-touch)(?:\/|\.html?$|$)/,
    text: /^(?:contact(?: us)?|get in touch)$/i,
  },
  {
    type: "support_page",
    path: /(?:^|\/)(?:support|help|help-center|helpcenter|help-centre)(?:\/|\.html?$|$)/,
    text: /^(?:support|help|help cent(?:er|re)|customer support)$/i,
  },
];

const MAX_PER_TYPE = 2;

/** Contact-like pages on the same site (or its www alias) linked from this HTML. */
export function extractContactPageLinks(
  html: string,
  baseUrl: string,
  siteHost: string,
): ContactPageLink[] {
  const found: ContactPageLink[] = [];
  const seen = new Set<string>();
  for (const { tag, inner } of anchors(html)) {
    const href = htmlAttribute(tag, "href")?.trim();
    if (!href || /^(?:mailto|tel|javascript|data):/i.test(href) || href.startsWith("#")) continue;
    let url: URL;
    try {
      url = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    url.hash = "";
    url.username = "";
    url.password = "";
    const normalized = url.toString();
    if (seen.has(normalized) || !isInScope(normalized, siteHost) || isStateChangingUrl(normalized))
      continue;
    const path = url.pathname.toLowerCase();
    const text = htmlText(inner).slice(0, 80);
    const match = PAGE_PATTERNS.find((p) => p.path.test(path) || p.text.test(text));
    if (!match) continue;
    if (found.filter((f) => f.type === match.type).length >= MAX_PER_TYPE) continue;
    seen.add(normalized);
    found.push({ type: match.type, url: normalized, text });
  }
  return found;
}

const ROLE_LOCAL_PARTS = new Set([
  "support",
  "help",
  "helpdesk",
  "contact",
  "hello",
  "info",
  "feedback",
  "bugs",
  "webmaster",
  "team",
  "care",
  "service",
  "customerservice",
  "customercare",
  "enquiries",
  "inquiries",
  "security",
  "psirt",
  "disclosure",
]);
const SECURITY_LOCAL_PARTS = new Set(["security", "psirt", "disclosure"]);

// Shared-hosting parents: an address at the platform's domain belongs to the
// platform, not to the site hosted under it.
const SHARED_HOSTING = new Set([
  "github.io",
  "vercel.app",
  "netlify.app",
  "herokuapp.com",
  "pages.dev",
  "web.app",
  "firebaseapp.com",
  "azurewebsites.net",
  "cloudfront.net",
  "appspot.com",
  "wixsite.com",
  "squarespace.com",
  "wordpress.com",
  "blogspot.com",
  "myshopify.com",
  "fly.dev",
  "onrender.com",
  "glitch.me",
  "replit.app",
  "workers.dev",
]);

/** Is the address's domain the site's own domain, a subdomain of it, or its parent? */
export function emailBelongsToSite(emailDomain: string, siteHost: string): boolean {
  const domain = emailDomain.toLowerCase();
  const base = siteHost.toLowerCase().replace(/^www\./, "");
  if (domain === base || domain.endsWith(`.${base}`)) return true;
  return base.endsWith(`.${domain}`) && domain.includes(".") && !SHARED_HOSTING.has(domain);
}

export interface PublishedEmail {
  email: string;
  forSecurity: boolean;
}

/** Role addresses on the site's own domain, published as mailto: links. */
export function extractRoleEmails(html: string, siteHost: string): PublishedEmail[] {
  const out = new Map<string, PublishedEmail>();
  for (const { tag } of anchors(html)) {
    const href = htmlAttribute(tag, "href")?.trim();
    if (!href || !/^mailto:/i.test(href)) continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(href.slice(7).split("?")[0] ?? "");
    } catch {
      continue;
    }
    for (const candidate of decoded.split(",")) {
      const email = candidate.trim().toLowerCase();
      const match = /^([a-z0-9._%+-]{1,64})@([a-z0-9.-]{1,253}\.[a-z]{2,63})$/.exec(email);
      if (!match) continue;
      const local = match[1]!.split("+")[0]!;
      if (!ROLE_LOCAL_PARTS.has(local) || !emailBelongsToSite(match[2]!, siteHost)) continue;
      if (!out.has(email)) out.set(email, { email, forSecurity: SECURITY_LOCAL_PARTS.has(local) });
      if (out.size >= 5) return [...out.values()];
    }
  }
  return [...out.values()];
}
