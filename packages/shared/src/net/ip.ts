// IP address classification for SSRF protection. Pure TypeScript (no Node
// APIs) so it is easy to test exhaustively.

export type IpBlockReason =
  | "invalid"
  | "unspecified"
  | "loopback"
  | "private"
  | "shared_address"
  | "link_local"
  | "multicast"
  | "reserved"
  | "documentation"
  | "benchmarking"
  | "translation"
  | "unique_local"
  | "not_global_unicast";

export type IpCheck =
  | { ok: true; family: 4 | 6; address: string }
  | { ok: false; reason: IpBlockReason; address: string };

export function parseIPv4(input: string): number | null {
  const parts = input.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(?:0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

export function parseIPv6(input: string): bigint | null {
  let s = input.trim().toLowerCase();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  if (s.includes("%")) return null; // zone IDs are never valid targets
  if (!/^[0-9a-f:.]+$/.test(s) || !s.includes(":")) return null;

  let embeddedV4: number | null = null;
  if (s.includes(".")) {
    const lastColon = s.lastIndexOf(":");
    embeddedV4 = parseIPv4(s.slice(lastColon + 1));
    if (embeddedV4 === null) return null;
    s = `${s.slice(0, lastColon + 1)}0:0`;
  }

  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  let groups: string[];
  if (halves.length === 1) {
    groups = head;
  } else {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  }
  if (groups.length !== 8) return null;

  let value = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    value = (value << 16n) | BigInt(parseInt(group, 16));
  }
  if (embeddedV4 !== null) value = (value & ~0xffffffffn) | BigInt(embeddedV4);
  return value;
}

/** 0 = not an IP literal, otherwise the address family. Accepts [v6]. */
export function ipFamily(host: string): 0 | 4 | 6 {
  if (parseIPv4(host) !== null) return 4;
  if (parseIPv6(host) !== null) return 6;
  return 0;
}

const V4_BLOCKS: ReadonlyArray<readonly [string, number, IpBlockReason]> = [
  ["0.0.0.0", 8, "unspecified"],
  ["10.0.0.0", 8, "private"],
  ["100.64.0.0", 10, "shared_address"], // CGNAT; also hosts some cloud metadata services
  ["127.0.0.0", 8, "loopback"],
  ["169.254.0.0", 16, "link_local"], // includes 169.254.169.254 metadata
  ["172.16.0.0", 12, "private"],
  ["192.0.0.0", 24, "reserved"],
  ["192.0.2.0", 24, "documentation"],
  ["192.31.196.0", 24, "reserved"],
  ["192.52.193.0", 24, "reserved"],
  ["192.88.99.0", 24, "reserved"],
  ["192.168.0.0", 16, "private"],
  ["192.175.48.0", 24, "reserved"],
  ["198.18.0.0", 15, "benchmarking"],
  ["198.51.100.0", 24, "documentation"],
  ["203.0.113.0", 24, "documentation"],
  ["224.0.0.0", 4, "multicast"],
  ["240.0.0.0", 4, "reserved"], // includes 255.255.255.255
];

const V4_COMPILED = V4_BLOCKS.map(([base, bits, reason]) => {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { base: (parseIPv4(base)! & mask) >>> 0, mask, reason };
});

function classifyIPv4(value: number): IpBlockReason | null {
  for (const block of V4_COMPILED) {
    if ((value & block.mask) >>> 0 === block.base) return block.reason;
  }
  return null;
}

function v6(literal: string): bigint {
  const parsed = parseIPv6(literal);
  if (parsed === null) throw new Error(`bad IPv6 constant ${literal}`);
  return parsed;
}

function inV6(value: bigint, base: bigint, bits: number): boolean {
  const shift = BigInt(128 - bits);
  return value >> shift === base >> shift;
}

const GLOBAL_UNICAST = v6("2000::");
const V6_SPECIAL: ReadonlyArray<readonly [bigint, number, IpBlockReason]> = [
  [v6("fc00::"), 7, "unique_local"],
  [v6("fe80::"), 10, "link_local"],
  [v6("fec0::"), 10, "reserved"],
  [v6("ff00::"), 8, "multicast"],
  [v6("64:ff9b::"), 96, "translation"], // NAT64
  [v6("64:ff9b:1::"), 48, "translation"],
  [v6("100::"), 64, "reserved"], // discard-only
];
// Ranges inside 2000::/3 that are still not ordinary public hosts.
const V6_INSIDE_GLOBAL: ReadonlyArray<readonly [bigint, number, IpBlockReason]> = [
  [v6("2001::"), 23, "reserved"], // IETF assignments incl. Teredo, benchmarking, ORCHID
  [v6("2001:db8::"), 32, "documentation"],
  [v6("2002::"), 16, "translation"], // 6to4
  [v6("3fff::"), 20, "documentation"],
];

function classifyIPv6(value: bigint): IpBlockReason | null {
  if (value === 0n) return "unspecified";
  if (value === 1n) return "loopback";
  // IPv4-mapped (::ffff:a.b.c.d): judge by the embedded IPv4 address.
  if (value >> 32n === 0xffffn) return classifyIPv4(Number(value & 0xffffffffn));
  for (const [base, bits, reason] of V6_SPECIAL) if (inV6(value, base, bits)) return reason;
  if (!inV6(value, GLOBAL_UNICAST, 3)) return "not_global_unicast";
  for (const [base, bits, reason] of V6_INSIDE_GLOBAL) if (inV6(value, base, bits)) return reason;
  return null;
}

/** Is this address a safe, ordinary public destination? */
export function checkIpAddress(address: string): IpCheck {
  const v4 = parseIPv4(address);
  if (v4 !== null) {
    const reason = classifyIPv4(v4);
    return reason ? { ok: false, reason, address } : { ok: true, family: 4, address };
  }
  const v6value = parseIPv6(address);
  if (v6value !== null) {
    const reason = classifyIPv6(v6value);
    return reason ? { ok: false, reason, address } : { ok: true, family: 6, address };
  }
  return { ok: false, reason: "invalid", address };
}

export function isLoopbackAddress(address: string): boolean {
  const check = checkIpAddress(address);
  return !check.ok && check.reason === "loopback";
}
