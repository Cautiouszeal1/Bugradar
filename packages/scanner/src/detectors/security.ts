// Passive security checks (category "security"). Everything here is derived
// from responses a normal visit already receives: response headers, cookies'
// attributes (never their values), the TLS certificate, the http:// variant of
// the homepage, security.txt and resource URLs in the page. A missing header
// is a hardening gap, not proof of an exploitable vulnerability, and the
// wording and severities say so.

import { type CheckItem, pathOf, plural, type SecuritySummary } from "@bugradar/shared";

import type { CollectedFinding } from "../engine/types";
import { makeFinding, openStep } from "../findings/make";

export interface SecurityPageSample {
  url: string;
  isHttps: boolean;
  headerList: Array<{ name: string; value: string }>;
}

export interface MixedContentSample {
  url: string;
  active: Array<{ tag: string; url: string }>;
  passive: Array<{ tag: string; url: string }>;
}

export interface SiteSecurityContext {
  startUrl: string;
  /** Local development targets (http://127.0.0.1) skip HTTPS-only checks. */
  isLoopback: boolean;
  certificate?: { validTo?: string; issuer?: string } | null;
  /** Result of requesting http://<host>/ without following redirects. */
  httpVariant?: { redirectsToHttps: boolean; status?: number } | null;
  securityTxt?: {
    status: "valid" | "expired" | "invalid" | "missing" | "unreachable";
    url: string;
    issues?: string[];
  };
  viewport: string;
  browser: string;
}

interface CookieInfo {
  name: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: string | null;
}

const SESSION_COOKIE = /(sess|sid|auth|token|jwt|login|remember|identity|account)/i;
const CSRF_COOKIE = /(csrf|xsrf)/i;

export function parseSetCookie(header: string): CookieInfo | null {
  const [pair, ...attrs] = header.split(";");
  const eq = pair?.indexOf("=") ?? -1;
  const name = (eq > 0 ? pair!.slice(0, eq) : (pair ?? "")).trim();
  if (!name || name.length > 128) return null;
  let secure = false;
  let httpOnly = false;
  let sameSite: string | null = null;
  for (const raw of attrs) {
    const [key, value] = raw.split("=");
    const k = (key ?? "").trim().toLowerCase();
    if (k === "secure") secure = true;
    else if (k === "httponly") httpOnly = true;
    else if (k === "samesite") sameSite = (value ?? "").trim().toLowerCase() || null;
  }
  return { name, secure, httpOnly, sameSite };
}

export interface CspAnalysis {
  present: boolean;
  reportOnly: boolean;
  frameAncestors: boolean;
  weaknesses: string[];
}

/** Reads the enforced CSP (all policies) and lists the common ways it is weakened. */
export function analyzeCsp(enforced: string[], reportOnly: string[]): CspAnalysis {
  const result: CspAnalysis = {
    present: enforced.length > 0,
    reportOnly: enforced.length === 0 && reportOnly.length > 0,
    frameAncestors: false,
    weaknesses: [],
  };
  for (const header of enforced) {
    for (const policy of header.split(",")) {
      const directives = new Map<string, string[]>();
      for (const part of policy.split(";")) {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        const name = tokens.shift()?.toLowerCase();
        if (name && !directives.has(name)) directives.set(name, tokens);
      }
      if (directives.has("frame-ancestors")) result.frameAncestors = true;
      const scripts = directives.get("script-src") ?? directives.get("default-src");
      if (!scripts) {
        if (!result.weaknesses.includes("no script-src or default-src"))
          result.weaknesses.push("no script-src or default-src");
        continue;
      }
      const lower = scripts.map((t) => t.toLowerCase());
      const hasNonceOrHash = lower.some((t) => /^'(nonce|sha256|sha384|sha512)-/.test(t));
      const strictDynamic = lower.includes("'strict-dynamic'");
      const add = (w: string) => {
        if (!result.weaknesses.includes(w)) result.weaknesses.push(w);
      };
      if (lower.includes("'unsafe-inline'") && !hasNonceOrHash && !strictDynamic)
        add("allows inline scripts ('unsafe-inline')");
      if (lower.includes("'unsafe-eval'")) add("allows eval ('unsafe-eval')");
      if (
        !strictDynamic &&
        lower.some((t) => t === "*" || t === "http:" || t === "https:" || t === "data:")
      )
        add("allows scripts from any source");
    }
  }
  return result;
}

const header = (list: SecurityPageSample["headerList"], name: string) =>
  list.filter((h) => h.name === name).map((h) => h.value);

function daysUntil(iso: string | undefined, now: Date): number | null {
  if (!iso) return null;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? null : Math.floor((time - now.getTime()) / 86_400_000);
}

interface PageIssue {
  pages: string[];
  detail?: string;
}

function collect(map: Map<string, PageIssue>, id: string, url: string, detail?: string) {
  const entry = map.get(id) ?? { pages: [] };
  if (!entry.pages.includes(url)) entry.pages.push(url);
  if (detail && !entry.detail) entry.detail = detail;
  map.set(id, entry);
}

export function securityFindings(
  ctx: SiteSecurityContext,
  pages: readonly SecurityPageSample[],
  mixed: readonly MixedContentSample[],
  now: Date = new Date(),
): { findings: CollectedFinding[]; summary: SecuritySummary } {
  const findings: CollectedFinding[] = [];
  const checks: CheckItem[] = [];
  const https = ctx.startUrl.startsWith("https:");
  const httpsChecks = https && !ctx.isLoopback;
  const issues = new Map<string, PageIssue>();
  const cookies = new Map<string, CookieInfo & { pages: string[] }>();
  const disclosures = new Set<string>();
  let corsIssue: string | null = null;
  let weakHsts: string | null = null;
  const cspWeaknesses = new Set<string>();

  for (const page of pages) {
    const list = page.headerList;
    const hsts = header(list, "strict-transport-security")[0];
    if (page.isHttps) {
      if (!hsts) collect(issues, "hsts-missing", page.url);
      else {
        const maxAge = Number(/max-age\s*=\s*"?(\d+)/i.exec(hsts)?.[1] ?? "0");
        if (maxAge < 15_552_000) weakHsts = hsts.slice(0, 200);
      }
    }
    const csp = analyzeCsp(
      header(list, "content-security-policy"),
      header(list, "content-security-policy-report-only"),
    );
    if (!csp.present) collect(issues, csp.reportOnly ? "csp-report-only" : "csp-missing", page.url);
    for (const w of csp.weaknesses) cspWeaknesses.add(w);
    const xfo = (header(list, "x-frame-options")[0] ?? "").toLowerCase();
    if (!csp.frameAncestors && !/deny|sameorigin/.test(xfo))
      collect(issues, "clickjacking", page.url);
    if ((header(list, "x-content-type-options")[0] ?? "").toLowerCase().trim() !== "nosniff")
      collect(issues, "nosniff", page.url);
    const referrer = (header(list, "referrer-policy")[0] ?? "").toLowerCase();
    if (!referrer) collect(issues, "referrer-missing", page.url);
    else if (/unsafe-url|no-referrer-when-downgrade/.test(referrer.split(",").at(-1) ?? ""))
      collect(issues, "referrer-unsafe", page.url, referrer.slice(0, 100));
    if (header(list, "permissions-policy").length === 0)
      collect(issues, "permissions-missing", page.url);
    for (const name of ["server", "x-powered-by", "x-aspnet-version", "x-aspnetmvc-version"]) {
      const value = header(list, name)[0];
      if (value && (name !== "server" || /\d+\.\d+/.test(value)))
        disclosures.add(`${name}: ${value.slice(0, 80)}`);
    }
    if (
      (header(list, "access-control-allow-origin")[0] ?? "").trim() === "*" &&
      (header(list, "access-control-allow-credentials")[0] ?? "").trim().toLowerCase() === "true"
    )
      corsIssue = page.url;
    for (const raw of header(list, "set-cookie")) {
      const info = parseSetCookie(raw);
      if (!info) continue;
      const existing = cookies.get(info.name);
      if (existing) {
        if (!existing.pages.includes(page.url) && existing.pages.length < 10)
          existing.pages.push(page.url);
      } else cookies.set(info.name, { ...info, pages: [page.url] });
    }
  }

  const pageCount = pages.length;
  const startOr = (list: string[]) =>
    list.includes(ctx.startUrl) ? ctx.startUrl : (list[0] ?? ctx.startUrl);
  const pagesLine = (list: string[]) =>
    list.length >= pageCount && pageCount > 1
      ? `all ${pageCount} pages tested`
      : `${plural(list.length, "page")} (${list.slice(0, 5).map(pathOf).join(", ")}${list.length > 5 ? ", …" : ""})`;
  const base = (id: string) => ({
    category: "security" as const,
    browser: ctx.browser,
    viewport: ctx.viewport,
    siteWide: true,
    key: [id],
  });
  const headerEvidence = (list: string[], detail: string) => [
    { kind: "http" as const, summary: detail, redactedDetails: { pages: list.slice(0, 10) } },
  ];

  // --- Transport -----------------------------------------------------------
  if (ctx.isLoopback) {
    checks.push({
      id: "https",
      label: "Served over HTTPS",
      state: "n/a",
      detail: "Local development address",
    });
  } else if (!https) {
    checks.push({ id: "https", label: "Served over HTTPS", state: "fail" });
    findings.push(
      makeFinding({
        ...base("https-missing"),
        detector: "https-missing",
        title: "Website is served over unencrypted HTTP",
        description:
          'The site loads over http://, so anyone on the network path can read or change what visitors send and receive, and browsers label it "Not secure".',
        severity: "medium",
        confidence: "confirmed",
        url: ctx.startUrl,
        steps: [openStep(ctx.startUrl, ctx.viewport), "Look at the address bar."],
        expected: "The site is served over HTTPS.",
        actual: "The site is served over plain HTTP.",
        remediation:
          "Get a free certificate (for example from Let's Encrypt or your host), serve the site over HTTPS and redirect http:// to https://.",
      }),
    );
  } else {
    checks.push({ id: "https", label: "Served over HTTPS", state: "pass" });
  }

  if (httpsChecks) {
    if (!ctx.httpVariant) {
      checks.push({
        id: "http-redirect",
        label: "http:// redirects to https://",
        state: "n/a",
        detail: "Port 80 doesn't answer",
      });
    } else if (ctx.httpVariant.redirectsToHttps) {
      checks.push({ id: "http-redirect", label: "http:// redirects to https://", state: "pass" });
    } else {
      const hstsCovers = !issues.has("hsts-missing");
      checks.push({ id: "http-redirect", label: "http:// redirects to https://", state: "fail" });
      const httpUrl = ctx.startUrl.replace(/^https:/, "http:");
      findings.push(
        makeFinding({
          ...base("http-not-redirected"),
          detector: "http-not-redirected",
          title: "The http:// address doesn't redirect to HTTPS",
          description: `Requesting ${httpUrl} returned HTTP ${ctx.httpVariant.status ?? "?"} instead of a redirect to the HTTPS site, so visitors who type the address or follow old links stay on an unencrypted connection${hstsCovers ? " until their browser has seen the HSTS header" : ""}.`,
          severity: hstsCovers ? "low" : "medium",
          confidence: "confirmed",
          url: ctx.startUrl,
          steps: [`Request ${httpUrl} without following redirects.`],
          expected: "A 301 or 308 redirect to the same page on https://.",
          actual: `HTTP ${ctx.httpVariant.status ?? "?"} over plain HTTP.`,
          remediation:
            "Redirect every http:// request to https:// with a 301 or 308 at the web server or CDN.",
        }),
      );
    }

    const days = daysUntil(ctx.certificate?.validTo, now);
    if (days === null) {
      checks.push({ id: "certificate", label: "Certificate valid for 30+ days", state: "n/a" });
    } else if (days >= 30) {
      checks.push({
        id: "certificate",
        label: "Certificate valid for 30+ days",
        state: "pass",
        detail: `${days} days left`,
      });
    } else {
      checks.push({
        id: "certificate",
        label: "Certificate valid for 30+ days",
        state: days < 14 ? "fail" : "warn",
        detail: `${days} days left`,
      });
      if (days < 21) {
        findings.push(
          makeFinding({
            ...base("tls-certificate-expiring"),
            detector: "tls-certificate-expiring",
            title: `TLS certificate expires in ${plural(Math.max(days, 0), "day")}`,
            description: `The certificate presented for this site is valid until ${ctx.certificate?.validTo?.slice(0, 10)}${ctx.certificate?.issuer ? ` (issued by ${ctx.certificate.issuer})` : ""}. When it expires, browsers show a full-page security warning and most visitors leave.`,
            severity: days < 7 ? "high" : "medium",
            confidence: "confirmed",
            url: ctx.startUrl,
            steps: [`Open ${ctx.startUrl} and inspect the certificate.`],
            expected: "Certificates renew automatically well before they expire.",
            actual: `Valid until ${ctx.certificate?.validTo?.slice(0, 10)}.`,
            remediation:
              "Renew the certificate now and check that automatic renewal (for example certbot or your host's renewal) is working.",
            evidence: [
              {
                kind: "http",
                summary: `Certificate valid until ${ctx.certificate?.validTo}`,
                redactedDetails: { ...ctx.certificate },
              },
            ],
          }),
        );
      }
    }

    const hstsMissing = issues.get("hsts-missing");
    if (hstsMissing) {
      checks.push({ id: "hsts", label: "Strict-Transport-Security (HSTS)", state: "fail" });
      findings.push(
        makeFinding({
          ...base("security-header-hsts"),
          detector: "security-header-hsts",
          title: "Strict-Transport-Security header is missing",
          description: `Without HSTS, a browser may still try http:// first, which gives an attacker on the network a chance to intercept the visit before the redirect. Missing on ${pagesLine(hstsMissing.pages)}. This is a hardening gap, not a vulnerability on its own.`,
          severity: "low",
          confidence: "confirmed",
          url: startOr(hstsMissing.pages),
          steps: [
            openStep(startOr(hstsMissing.pages), ctx.viewport),
            "Inspect the response headers.",
          ],
          expected: "Strict-Transport-Security: max-age=31536000; includeSubDomains",
          actual: "No Strict-Transport-Security header.",
          remediation:
            "Send Strict-Transport-Security: max-age=31536000; includeSubDomains on HTTPS responses, after confirming every subdomain supports HTTPS.",
          evidence: headerEvidence(
            hstsMissing.pages,
            "Response headers have no Strict-Transport-Security",
          ),
        }),
      );
    } else if (weakHsts) {
      checks.push({
        id: "hsts",
        label: "Strict-Transport-Security (HSTS)",
        state: "warn",
        detail: "max-age under 180 days",
      });
      findings.push(
        makeFinding({
          ...base("security-header-hsts-short"),
          detector: "security-header-hsts-short",
          title: "HSTS max-age is shorter than six months",
          description: `The Strict-Transport-Security header is set to "${weakHsts}". A short max-age means browsers forget to insist on HTTPS soon after a visit.`,
          severity: "info",
          confidence: "confirmed",
          url: ctx.startUrl,
          expected: "max-age of at least 15552000 (180 days); 31536000 is common.",
          actual: weakHsts,
          remediation: "Raise max-age to 31536000 once HTTPS works everywhere on the domain.",
        }),
      );
    } else {
      checks.push({ id: "hsts", label: "Strict-Transport-Security (HSTS)", state: "pass" });
    }
  } else {
    checks.push({ id: "http-redirect", label: "http:// redirects to https://", state: "n/a" });
    checks.push({ id: "certificate", label: "Certificate valid for 30+ days", state: "n/a" });
    checks.push({ id: "hsts", label: "Strict-Transport-Security (HSTS)", state: "n/a" });
  }

  // --- Content Security Policy --------------------------------------------
  const cspMissing = issues.get("csp-missing");
  const cspReportOnly = issues.get("csp-report-only");
  if (cspMissing) {
    checks.push({ id: "csp", label: "Content-Security-Policy", state: "fail" });
    findings.push(
      makeFinding({
        ...base("security-header-csp"),
        detector: "security-header-csp",
        title: "No Content-Security-Policy",
        description: `A Content-Security-Policy limits where scripts, styles and frames may load from, which contains the damage if an attacker ever injects content. Missing on ${pagesLine(cspMissing.pages)}. This is defence in depth, not a vulnerability on its own.`,
        severity: "low",
        confidence: "confirmed",
        url: startOr(cspMissing.pages),
        steps: [openStep(startOr(cspMissing.pages), ctx.viewport), "Inspect the response headers."],
        expected:
          "A Content-Security-Policy header, for example: default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
        actual: "No Content-Security-Policy header.",
        remediation:
          "Start with Content-Security-Policy-Report-Only to see what would break, then enforce a policy. Avoid 'unsafe-inline' for scripts; use nonces or hashes.",
        evidence: headerEvidence(
          cspMissing.pages,
          "Response headers have no Content-Security-Policy",
        ),
      }),
    );
  } else if (cspReportOnly) {
    checks.push({
      id: "csp",
      label: "Content-Security-Policy",
      state: "warn",
      detail: "Report-only",
    });
    findings.push(
      makeFinding({
        ...base("security-header-csp-report-only"),
        detector: "security-header-csp-report-only",
        title: "Content-Security-Policy is only in report-only mode",
        description: `Browsers report violations of the policy but don't block anything (${pagesLine(cspReportOnly.pages)}).`,
        severity: "info",
        confidence: "confirmed",
        url: startOr(cspReportOnly.pages),
        remediation:
          "When the reports are clean, send the same policy as Content-Security-Policy to enforce it.",
      }),
    );
  } else if (cspWeaknesses.size > 0) {
    const list = [...cspWeaknesses];
    checks.push({ id: "csp", label: "Content-Security-Policy", state: "warn", detail: list[0] });
    findings.push(
      makeFinding({
        ...base("security-header-csp-weak"),
        detector: "security-header-csp-weak",
        title: "Content-Security-Policy allows risky script sources",
        description: `The policy is enforced but ${list.join("; ")}. Those exceptions let injected scripts run, which removes most of the protection a CSP gives.`,
        severity: "low",
        confidence: "confirmed",
        url: ctx.startUrl,
        remediation:
          "Replace 'unsafe-inline' with nonces or hashes (or 'strict-dynamic'), drop 'unsafe-eval', and list specific hosts instead of wildcards.",
        metadata: { weaknesses: list },
      }),
    );
  } else if (pageCount > 0) {
    checks.push({ id: "csp", label: "Content-Security-Policy", state: "pass" });
  }

  // --- Other headers ------------------------------------------------------
  const simple: Array<{
    id: string;
    detector: string;
    label: string;
    title: string;
    severity: "low" | "info";
    why: string;
    expected: string;
    fix: string;
    warnOnly?: boolean;
  }> = [
    {
      id: "clickjacking",
      detector: "security-header-clickjacking",
      label: "Clickjacking protection",
      title: "Pages can be framed by other sites (no clickjacking protection)",
      severity: "low",
      why: "Without X-Frame-Options or CSP frame-ancestors, another site can load these pages invisibly in a frame and trick visitors into clicking buttons on them.",
      expected: "Content-Security-Policy: frame-ancestors 'self' (or X-Frame-Options: DENY)",
      fix: "Send Content-Security-Policy: frame-ancestors 'self' (or 'none'), or X-Frame-Options: SAMEORIGIN.",
    },
    {
      id: "nosniff",
      detector: "security-header-nosniff",
      label: "MIME-sniffing protection (nosniff)",
      title: "X-Content-Type-Options: nosniff is missing",
      severity: "low",
      why: "Without nosniff, browsers may guess a file's type and run content as a script or stylesheet even when the server labelled it as something else.",
      expected: "X-Content-Type-Options: nosniff",
      fix: "Add X-Content-Type-Options: nosniff to every response.",
    },
    {
      id: "referrer-missing",
      detector: "security-header-referrer",
      label: "Referrer-Policy",
      title: "No Referrer-Policy header",
      severity: "info",
      why: "Modern browsers default to strict-origin-when-cross-origin, so this mostly affects older browsers, which may send full page URLs (including query strings) to other sites.",
      expected: "Referrer-Policy: strict-origin-when-cross-origin",
      fix: "Send Referrer-Policy: strict-origin-when-cross-origin (or stricter).",
      warnOnly: true,
    },
    {
      id: "permissions-missing",
      detector: "security-header-permissions",
      label: "Permissions-Policy",
      title: "No Permissions-Policy header",
      severity: "info",
      why: "A Permissions-Policy switches off browser features the site doesn't use (camera, microphone, geolocation), so injected or embedded code can't request them.",
      expected: "Permissions-Policy: camera=(), microphone=(), geolocation=()",
      fix: "Send a Permissions-Policy that disables the features you don't use.",
      warnOnly: true,
    },
  ];
  for (const rule of simple) {
    const issue = issues.get(rule.id);
    if (!issue) {
      if (pageCount > 0) checks.push({ id: rule.id, label: rule.label, state: "pass" });
      continue;
    }
    checks.push({ id: rule.id, label: rule.label, state: rule.warnOnly ? "warn" : "fail" });
    findings.push(
      makeFinding({
        ...base(rule.detector),
        detector: rule.detector,
        title: rule.title,
        description: `${rule.why} Missing on ${pagesLine(issue.pages)}.`,
        severity: rule.severity,
        confidence: "confirmed",
        url: startOr(issue.pages),
        steps: [openStep(startOr(issue.pages), ctx.viewport), "Inspect the response headers."],
        expected: rule.expected,
        actual: "Header not sent.",
        remediation: rule.fix,
        evidence: headerEvidence(issue.pages, `Header missing on ${issue.pages.length} page(s)`),
      }),
    );
  }
  const unsafeReferrer = issues.get("referrer-unsafe");
  if (unsafeReferrer) {
    findings.push(
      makeFinding({
        ...base("security-header-referrer-unsafe"),
        detector: "security-header-referrer-unsafe",
        title: "Referrer-Policy sends full URLs to other sites",
        description: `The policy "${unsafeReferrer.detail}" sends the full page address, including query strings, to other sites (${pagesLine(unsafeReferrer.pages)}).`,
        severity: "low",
        confidence: "confirmed",
        url: startOr(unsafeReferrer.pages),
        remediation: "Use Referrer-Policy: strict-origin-when-cross-origin.",
      }),
    );
  }

  // --- Cookies ------------------------------------------------------------
  const cookieList = [...cookies.values()];
  const notSecure = https ? cookieList.filter((c) => !c.secure) : [];
  const noHttpOnly = cookieList.filter(
    (c) => !c.httpOnly && SESSION_COOKIE.test(c.name) && !CSRF_COOKIE.test(c.name),
  );
  const noneInsecure = cookieList.filter((c) => c.sameSite === "none" && !c.secure);
  const noSameSite = cookieList.filter((c) => c.sameSite === null);
  if (cookieList.length === 0)
    checks.push({ id: "cookies", label: "Cookie flags", state: "n/a", detail: "No cookies set" });
  else
    checks.push({
      id: "cookies",
      label: "Cookie flags",
      state:
        notSecure.length || noHttpOnly.length || noneInsecure.length
          ? "fail"
          : noSameSite.length
            ? "warn"
            : "pass",
      detail: plural(cookieList.length, "cookie"),
    });
  const cookieFinding = (
    detector: string,
    list: typeof cookieList,
    title: string,
    why: string,
    fix: string,
    severity: "medium" | "low" | "info",
  ) => {
    if (list.length === 0) return;
    const names = list.map((c) => c.name).slice(0, 10);
    findings.push(
      makeFinding({
        ...base(detector),
        detector,
        title,
        description: `${why} Cookies: ${names.join(", ")}${list.length > names.length ? ", …" : ""}. (Only cookie names and attributes are recorded, never their values.)`,
        severity,
        confidence: "confirmed",
        url: startOr(list.flatMap((c) => c.pages)),
        steps: [
          openStep(startOr(list.flatMap((c) => c.pages)), ctx.viewport),
          "Inspect the Set-Cookie response headers.",
        ],
        remediation: fix,
        metadata: { cookies: names },
        evidence: [
          {
            kind: "http",
            summary: `Set-Cookie for ${names.join(", ")}`,
            redactedDetails: {
              cookies: list.slice(0, 10).map(({ name, secure, httpOnly, sameSite }) => ({
                name,
                secure,
                httpOnly,
                sameSite,
              })),
            },
          },
        ],
      }),
    );
  };
  cookieFinding(
    "insecure-cookie-secure",
    notSecure,
    `${plural(notSecure.length, "cookie")} set without the Secure flag`,
    "Without Secure, the browser also sends these cookies over plain http://, where they can be read on the network.",
    "Add the Secure attribute to every cookie on an HTTPS site.",
    notSecure.some((c) => SESSION_COOKIE.test(c.name)) ? "medium" : "low",
  );
  cookieFinding(
    "insecure-cookie-httponly",
    noHttpOnly,
    `${plural(noHttpOnly.length, "session-like cookie")} readable by JavaScript (no HttpOnly)`,
    "These cookies look like session or login cookies. Without HttpOnly, any script on the page, including an injected one, can read them.",
    "Add HttpOnly to session and authentication cookies; only cookies your own scripts must read should go without it.",
    "low",
  );
  cookieFinding(
    "insecure-cookie-samesite-none",
    noneInsecure,
    "SameSite=None cookies without Secure",
    "Browsers reject SameSite=None cookies that aren't also marked Secure, so these cookies are probably not being stored at all.",
    "Add Secure to every SameSite=None cookie.",
    "low",
  );
  cookieFinding(
    "insecure-cookie-samesite",
    noSameSite,
    `${plural(noSameSite.length, "cookie")} without a SameSite attribute`,
    "Browsers treat these as SameSite=Lax by default, but older browsers send them on cross-site requests, which helps cross-site request forgery.",
    "Set SameSite=Lax (or Strict) explicitly.",
    "info",
  );

  // --- Mixed content --------------------------------------------------------
  const mixedPages = mixed.filter((m) => m.active.length > 0 || m.passive.length > 0);
  if (!https || ctx.isLoopback)
    checks.push({ id: "mixed-content", label: "No mixed content", state: "n/a" });
  else
    checks.push({
      id: "mixed-content",
      label: "No mixed content",
      state: mixedPages.length ? "fail" : "pass",
      detail: mixedPages.length ? plural(mixedPages.length, "page") : undefined,
    });
  for (const m of mixedPages) {
    const active = m.active.length > 0;
    const examples = [...m.active, ...m.passive].slice(0, 5);
    findings.push(
      makeFinding({
        detector: "mixed-content",
        category: "security",
        title: active
          ? "HTTPS page loads scripts or frames over http://"
          : "HTTPS page loads images or media over http://",
        description: active
          ? `This HTTPS page references ${plural(m.active.length, "script, stylesheet or frame")} over plain http://. Browsers block them, so parts of the page break, and if they did load they could be altered in transit.`
          : `This HTTPS page references ${plural(m.passive.length, "image or media file")} over plain http://. Browsers upgrade or block them and show a "Not fully secure" warning.`,
        severity: active ? "medium" : "low",
        confidence: "confirmed",
        url: m.url,
        browser: ctx.browser,
        viewport: ctx.viewport,
        steps: [
          openStep(m.url, ctx.viewport),
          "Search the page source for src or href values starting with http://.",
        ],
        expected: "Every resource on an HTTPS page uses https://.",
        actual: examples.map((e) => `<${e.tag}> ${e.url}`).join("; "),
        remediation:
          "Change the references to https:// (or protocol-relative paths on your own domain) and add Content-Security-Policy: upgrade-insecure-requests as a safety net.",
        evidence: [
          {
            kind: "dom",
            summary: `${examples.length} insecure reference(s)`,
            redactedDetails: { resources: examples },
          },
        ],
      }),
    );
  }

  // --- security.txt ---------------------------------------------------------
  const st = ctx.securityTxt;
  if (!st || st.status === "unreachable") {
    checks.push({ id: "security-txt", label: "security.txt", state: "n/a" });
  } else if (st.status === "valid") {
    checks.push({ id: "security-txt", label: "security.txt", state: "pass" });
  } else {
    checks.push({
      id: "security-txt",
      label: "security.txt",
      state: "warn",
      detail:
        st.status === "missing" ? "Not published" : st.status === "expired" ? "Expired" : "Invalid",
    });
    findings.push(
      makeFinding({
        ...base(`security-txt-${st.status}`),
        detector: `security-txt-${st.status}`,
        title:
          st.status === "missing"
            ? "No security.txt file"
            : st.status === "expired"
              ? "security.txt has expired"
              : "security.txt is incomplete",
        description:
          st.status === "missing"
            ? "A /.well-known/security.txt file (RFC 9116) tells researchers how to report a vulnerability to you. Without one, reports may go to a general inbox or not reach you at all."
            : st.status === "expired"
              ? "The file's Expires date has passed, so researchers are told its contacts may be out of date."
              : `The file doesn't meet RFC 9116: ${(st.issues ?? []).slice(0, 3).join(" ")}`,
        severity: st.status === "expired" ? "low" : "info",
        confidence: "confirmed",
        url: st.url,
        remediation:
          "Publish /.well-known/security.txt over HTTPS with at least a Contact: line (mailto: or https:) and an Expires: date less than a year away.",
      }),
    );
  }

  // --- Disclosure and CORS -------------------------------------------------
  if (disclosures.size > 0) {
    checks.push({ id: "disclosure", label: "No version disclosure", state: "warn" });
    const list = [...disclosures].slice(0, 5);
    findings.push(
      makeFinding({
        ...base("security-header-disclosure"),
        detector: "security-header-disclosure",
        title: "Server software versions are disclosed in headers",
        description: `Responses reveal: ${list.join("; ")}. Version numbers make it easier to match the site against known vulnerabilities; they don't make it vulnerable by themselves.`,
        severity: "info",
        confidence: "confirmed",
        url: ctx.startUrl,
        remediation:
          "Remove X-Powered-By and version numbers from the Server header (for example server_tokens off in nginx, or app.disable('x-powered-by') in Express).",
        metadata: { headers: list },
      }),
    );
  } else if (pageCount > 0) {
    checks.push({ id: "disclosure", label: "No version disclosure", state: "pass" });
  }
  if (corsIssue) {
    findings.push(
      makeFinding({
        ...base("cors-wildcard-credentials"),
        detector: "cors-wildcard-credentials",
        title: "CORS allows any origin together with credentials",
        description:
          "A response combines Access-Control-Allow-Origin: * with Access-Control-Allow-Credentials: true. Browsers refuse that combination, but it usually means the CORS setup is being loosened by hand, which deserves a review.",
        severity: "info",
        confidence: "confirmed",
        url: corsIssue,
        remediation:
          "Return a specific, allow-listed origin when credentials are needed, and never reflect arbitrary Origin values.",
      }),
    );
  }

  return {
    findings,
    summary: {
      https,
      checks,
      certificate: ctx.certificate?.validTo
        ? {
            validTo: ctx.certificate.validTo,
            daysLeft: daysUntil(ctx.certificate.validTo, now) ?? 0,
            issuer: ctx.certificate.issuer,
          }
        : null,
    },
  };
}
