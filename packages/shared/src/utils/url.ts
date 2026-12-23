// URL helpers. Pure functions (WHATWG URL), safe in browser and server code.

const TRACKING_PARAM =
  /^(utm_[a-z_]+|gclid|dclid|gbraid|wbraid|fbclid|msclkid|mc_cid|mc_eid|yclid|igshid|_ga|_gl|_hsenc|_hsmi|ref_src)$/i;

const NON_HTML_EXTENSION =
  /\.(?:pdf|zip|gz|tgz|bz2|xz|rar|7z|dmg|exe|msi|pkg|deb|rpm|apk|iso|img|png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|heic|mp4|m4v|webm|mov|avi|mkv|mp3|m4a|wav|ogg|flac|woff2?|ttf|otf|eot|css|js|mjs|map|json|xml|rss|atom|csv|tsv|txt|md|docx?|xlsx?|pptx?|odt|ods|odp|rtf|epub|wasm)$/i;

const DOWNLOAD_EXTENSION =
  /\.(?:pdf|zip|gz|tgz|bz2|xz|rar|7z|dmg|exe|msi|pkg|deb|rpm|apk|iso|docx?|xlsx?|pptx?|odt|ods|odp|rtf|csv|epub|mp3|mp4)$/i;

// Path segments a polite crawler must not GET because they commonly change
// state. Matched against whole segments (extension stripped) so content slugs
// like "how-to-remove-stains" are still crawled.
const STATE_CHANGING_SEGMENTS = new Set([
  "logout",
  "log-out",
  "signout",
  "sign-out",
  "logoff",
  "log-off",
  "delete",
  "destroy",
  "remove",
  "unsubscribe",
  "deactivate",
  "revoke",
  "purge",
  "empty-cart",
  "clear-cart",
  "delete-account",
  "remove-account",
  "close-account",
  "cancel-subscription",
  "cancel-account",
  "cancel-order",
  "cancel-membership",
]);
const STATE_CHANGING_QUERY =
  /[?&](?:action|do|op|cmd|task)=(?:delete|remove|destroy|logout|signout|unsubscribe|purge)\b/i;

export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Canonical form used for crawling and deduplication: absolute http(s), no
 * fragment, no credentials, tracking parameters removed, parameters sorted.
 */
export function normalizeUrl(input: string, base?: string | URL): string | null {
  let u: URL;
  try {
    u = base === undefined ? new URL(input) : new URL(input, base);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.hash = "";
  u.username = "";
  u.password = "";
  const params = [...u.searchParams.entries()]
    .filter(([key]) => !TRACKING_PARAM.test(key))
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  u.search = "";
  for (const [key, value] of params) u.searchParams.append(key, value);
  return u.toString();
}

/** origin + pathname, used to cap how many query variants of one path are crawled. */
export function urlPathKey(url: string): string {
  const u = new URL(url);
  return `${u.origin}${u.pathname}`;
}

export function isProbablyHtmlUrl(url: string): boolean {
  try {
    return !NON_HTML_EXTENSION.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export function isDownloadUrl(url: string): boolean {
  try {
    return DOWNLOAD_EXTENSION.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** True for links a crawler should not follow because they may change state. */
export function isStateChangingUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const segmentHit = u.pathname
      .toLowerCase()
      .split("/")
      .some((segment) =>
        STATE_CHANGING_SEGMENTS.has(segment.replace(/\.(?:php|aspx?|jsp|cgi|html?)$/, "")),
      );
    return segmentHit || STATE_CHANGING_QUERY.test(u.search);
  } catch {
    return true;
  }
}

/** The verified hostname plus its www/apex alias. No other subdomains. */
export function scopeHostnames(verifiedHost: string): string[] {
  const host = verifiedHost.toLowerCase();
  return host.startsWith("www.") ? [host, host.slice(4)] : [host, `www.${host}`];
}

export function isInScope(url: string, verifiedHost: string): boolean {
  try {
    return scopeHostnames(verifiedHost).includes(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isSameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/** Short human-readable form: no scheme, middle-truncated. */
export function displayUrl(url: string, maxLength = 72): string {
  const stripped = url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  if (stripped.length <= maxLength) return stripped;
  const keep = Math.floor((maxLength - 1) / 2);
  return `${stripped.slice(0, keep)}…${stripped.slice(stripped.length - keep)}`;
}

/** Path + query only, for compact tables. */
export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
}

export type WebsiteInputResult =
  | { ok: true; origin: string; hostname: string; scheme: "http" | "https"; port: number | null }
  | {
      ok: false;
      code: "INVALID_URL" | "UNSUPPORTED_PROTOCOL" | "CREDENTIALS_NOT_ALLOWED";
      message: string;
    };

/**
 * Parse what a person typed into "Add website". Adds https:// when no scheme
 * is given and keeps only the origin. Hostname safety is checked separately
 * by checkPublicHostname() in net/hostname.ts.
 */
export function parseWebsiteInput(raw: string): WebsiteInputResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, code: "INVALID_URL", message: "Enter your website address." };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    return {
      ok: false,
      code: "INVALID_URL",
      message: "That doesn't look like a web address. Try example.com.",
    };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return {
      ok: false,
      code: "UNSUPPORTED_PROTOCOL",
      message: "Only http:// and https:// websites can be added.",
    };
  }
  if (u.username || u.password) {
    return {
      ok: false,
      code: "CREDENTIALS_NOT_ALLOWED",
      message: "Remove the username and password from the address.",
    };
  }
  if (!u.hostname) {
    return { ok: false, code: "INVALID_URL", message: "Enter a full address such as example.com." };
  }
  return {
    ok: true,
    origin: u.origin,
    hostname: u.hostname.toLowerCase(),
    scheme: u.protocol === "https:" ? "https" : "http",
    port: u.port ? Number(u.port) : null,
  };
}
