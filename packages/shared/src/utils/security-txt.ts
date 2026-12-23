// security.txt (RFC 9116) parsing for contact discovery.

export interface SecurityTxt {
  contacts: string[];
  policies: string[];
  encryption: string[];
  acknowledgments: string[];
  canonical: string[];
  hiring: string[];
  preferredLanguages: string | null;
  expires: string | null;
  signed: boolean;
}

export interface SecurityTxtResult {
  data: SecurityTxt;
  /** Has a Contact and a future Expires. */
  valid: boolean;
  expired: boolean;
  issues: string[];
}

function stripPgpArmor(text: string): { body: string; signed: boolean } {
  const begin = text.indexOf("-----BEGIN PGP SIGNED MESSAGE-----");
  if (begin === -1) return { body: text, signed: false };
  const rest = text.slice(begin);
  const headerEnd = rest.search(/\r?\n\r?\n/);
  const sigStart = rest.indexOf("-----BEGIN PGP SIGNATURE-----");
  const inner = rest.slice(
    headerEnd === -1 ? 0 : headerEnd,
    sigStart === -1 ? undefined : sigStart,
  );
  return {
    body: inner
      .split(/\r?\n/)
      .map((line) => (line.startsWith("- ") ? line.slice(2) : line))
      .join("\n"),
    signed: true,
  };
}

function isAllowedUri(value: string): boolean {
  return /^(mailto:|tel:|https:\/\/)/i.test(value);
}

export function parseSecurityTxt(text: string, now: Date = new Date()): SecurityTxtResult {
  const { body, signed } = stripPgpArmor(text.slice(0, 32_000));
  const data: SecurityTxt = {
    contacts: [],
    policies: [],
    encryption: [],
    acknowledgments: [],
    canonical: [],
    hiring: [],
    preferredLanguages: null,
    expires: null,
    signed,
  };
  const issues: string[] = [];
  let expiresCount = 0;

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!value) continue;

    switch (field) {
      case "contact":
        if (isAllowedUri(value)) data.contacts.push(value);
        else
          issues.push(
            `Ignored Contact "${value.slice(0, 80)}": must start with mailto:, tel: or https://.`,
          );
        break;
      case "expires":
        expiresCount += 1;
        if (!Number.isNaN(Date.parse(value))) data.expires = new Date(value).toISOString();
        else issues.push("Expires is not a valid date.");
        break;
      case "policy":
        if (isAllowedUri(value)) data.policies.push(value);
        break;
      case "encryption":
        data.encryption.push(value);
        break;
      case "acknowledgments":
      case "acknowledgements":
        data.acknowledgments.push(value);
        break;
      case "canonical":
        data.canonical.push(value);
        break;
      case "hiring":
        data.hiring.push(value);
        break;
      case "preferred-languages":
        data.preferredLanguages = value;
        break;
      default:
        break;
    }
  }

  if (data.contacts.length === 0) issues.push("No Contact field.");
  if (expiresCount === 0) issues.push("No Expires field (required by RFC 9116).");
  if (expiresCount > 1) issues.push("Expires appears more than once.");

  let expired = false;
  if (data.expires) {
    const expiresAt = new Date(data.expires).getTime();
    expired = expiresAt <= now.getTime();
    if (expired) issues.push(`Expired on ${data.expires.slice(0, 10)}.`);
    else if (expiresAt - now.getTime() > 366 * 24 * 3600 * 1000) {
      issues.push("Expires is more than a year away; RFC 9116 recommends less.");
    }
  }

  return {
    data,
    valid: data.contacts.length > 0 && data.expires !== null && !expired,
    expired,
    issues,
  };
}

export type ContactValue = { kind: "email" | "url" | "phone"; value: string };

/** Turn a security.txt Contact URI into something displayable. */
export function classifyContactUri(uri: string): ContactValue | null {
  if (/^mailto:/i.test(uri)) {
    const address = decodeURIComponent(uri.slice(7).split("?")[0] ?? "").trim();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? { kind: "email", value: address } : null;
  }
  if (/^tel:/i.test(uri)) return { kind: "phone", value: uri.slice(4).trim() };
  if (/^https:\/\//i.test(uri)) {
    try {
      return { kind: "url", value: new URL(uri).toString() };
    } catch {
      return null;
    }
  }
  return null;
}
