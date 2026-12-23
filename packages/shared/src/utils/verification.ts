import { VERIFICATION } from "../types/domain";
import { htmlAttribute as attribute } from "./html";

/** All <meta name="bugradar-verification" content="…"> values in raw HTML. */
export function findVerificationMetaTokens(html: string): string[] {
  const tokens: string[] = [];
  for (const match of html.slice(0, 1_048_576).matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    if (attribute(tag, "name")?.trim().toLowerCase() === VERIFICATION.metaName) {
      const content = attribute(tag, "content");
      if (content) tokens.push(content.trim());
    }
  }
  return tokens;
}

/** Does a TXT record set (each record as its chunks) contain the token? */
export function txtRecordsContainToken(
  records: readonly (readonly string[])[],
  token: string,
): boolean {
  return records.some(
    (chunks) => chunks.join("").trim() === `${VERIFICATION.txtValuePrefix}${token}`,
  );
}

export function verificationRecordName(hostname: string): string {
  return `${VERIFICATION.dnsRecordPrefix}.${hostname}`;
}
