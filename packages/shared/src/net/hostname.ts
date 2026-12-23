import { ipFamily, isLoopbackAddress } from "./ip";

// Suffixes that are never public websites. Checked as whole labels.
const INTERNAL_SUFFIXES = [
  "localhost",
  "local",
  "localdomain",
  "internal",
  "intranet",
  "lan",
  "home",
  "corp",
  "private",
  "invalid",
  "test",
  "example",
  "onion",
  "arpa",
  "alt",
] as const;

export type HostnameCheck =
  | { ok: true; hostname: string }
  | {
      ok: false;
      code: "INVALID_HOSTNAME" | "IP_LITERAL_NOT_ALLOWED" | "INTERNAL_HOSTNAME";
      message: string;
    };

/**
 * Syntax-level policy for hostnames a person registers or the scanner
 * connects to. DNS results are validated separately (they can still point
 * at private addresses).
 */
export function checkPublicHostname(input: string): HostnameCheck {
  const host = input.trim().toLowerCase();
  if (!host || host.length > 253) {
    return { ok: false, code: "INVALID_HOSTNAME", message: "Enter a valid domain name." };
  }
  if (host.endsWith(".")) {
    return {
      ok: false,
      code: "INVALID_HOSTNAME",
      message: "Remove the trailing dot from the domain.",
    };
  }
  if (ipFamily(host) !== 0 || host.startsWith("[")) {
    return {
      ok: false,
      code: "IP_LITERAL_NOT_ALLOWED",
      message: "Use a domain name, not an IP address.",
    };
  }
  const labels = host.split(".");
  if (labels.length < 2) {
    return {
      ok: false,
      code: "INTERNAL_HOSTNAME",
      message: "Use a full public domain such as example.com.",
    };
  }
  for (const label of labels) {
    if (!/^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(label)) {
      return {
        ok: false,
        code: "INVALID_HOSTNAME",
        message: "The domain contains characters that aren't allowed.",
      };
    }
  }
  const tld = labels[labels.length - 1]!;
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) {
    return {
      ok: false,
      code: "INVALID_HOSTNAME",
      message: "The domain doesn't end in a valid top-level domain.",
    };
  }
  for (const suffix of INTERNAL_SUFFIXES) {
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return {
        ok: false,
        code: "INTERNAL_HOSTNAME",
        message: "Internal and reserved domains can't be scanned.",
      };
    }
  }
  return { ok: true, hostname: host };
}

/** localhost names and loopback literals, allowed only in explicit dev/test mode. */
export function isLoopbackHostname(input: string): boolean {
  const host = input
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return host === "localhost" || host.endsWith(".localhost") || isLoopbackAddress(host);
}
