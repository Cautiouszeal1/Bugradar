// SSRF-safe HTTP client for server-side fetches (domain verification,
// security.txt, robots.txt, link checks). Node-only.
//
// Every hop is validated: scheme, port allowlist, hostname policy and every
// DNS record. The request then connects to the exact address that was
// validated (pinned lookup), so DNS rebinding cannot swap in a private IP.

import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import type { TLSSocket } from "node:tls";
import zlib from "node:zlib";

import { CRAWLER_TOKEN, CRAWLER_VERSION } from "../types/domain";
import { checkPublicHostname, isLoopbackHostname } from "./hostname";
import { checkIpAddress, ipFamily } from "./ip";

export interface NetworkPolicy {
  allowedPorts: readonly number[];
  /** Development and tests only: permit loopback destinations. */
  allowLoopback?: boolean;
}

export const DEFAULT_NETWORK_POLICY: NetworkPolicy = Object.freeze({ allowedPorts: [80, 443] });

export const DEFAULT_USER_AGENT = `Mozilla/5.0 (compatible; ${CRAWLER_TOKEN}/${CRAWLER_VERSION})`;

export class EgressBlockedError extends Error {
  readonly code = "EGRESS_BLOCKED";
  constructor(
    readonly reason: string,
    readonly target: string,
  ) {
    super(`Blocked destination ${target}: ${reason}`);
    this.name = "EgressBlockedError";
  }
}

export type SafeFetchErrorCode =
  | "INVALID_URL"
  | "TIMEOUT"
  | "TOO_MANY_REDIRECTS"
  | "REDIRECT_LOOP"
  | "REDIRECT_OUT_OF_SCOPE"
  | "NETWORK_ERROR"
  | "DNS_ERROR"
  | "TLS_ERROR";

export interface RedirectHop {
  url: string;
  status: number;
  location: string;
}

export class SafeFetchError extends Error {
  constructor(
    readonly code: SafeFetchErrorCode,
    message: string,
    readonly redirects: RedirectHop[] = [],
  ) {
    super(message);
    this.name = "SafeFetchError";
  }
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export function effectivePort(u: URL): number {
  if (u.port) return Number(u.port);
  return u.protocol === "https:" ? 443 : 80;
}

/**
 * Resolve a hostname and return its addresses only if every one of them is an
 * allowed destination. Throws EgressBlockedError otherwise.
 */
export async function resolveAllowedAddresses(
  hostname: string,
  port: number,
  policy: NetworkPolicy,
): Promise<ResolvedAddress[]> {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!policy.allowedPorts.includes(port)) {
    throw new EgressBlockedError(`port ${port} is not allowed`, `${host}:${port}`);
  }
  const literal = ipFamily(host);
  if (literal === 0) {
    if (isLoopbackHostname(host)) {
      if (!policy.allowLoopback) throw new EgressBlockedError("loopback hostname", host);
    } else {
      const hostCheck = checkPublicHostname(host);
      if (!hostCheck.ok) throw new EgressBlockedError(hostCheck.message, host);
    }
  }

  let records: ResolvedAddress[];
  if (literal !== 0) {
    records = [{ address: host, family: literal }];
  } else {
    try {
      const results = await dnsLookup(host, { all: true, verbatim: true });
      records = results.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
    } catch {
      throw new SafeFetchError("DNS_ERROR", `Could not resolve ${host}.`);
    }
  }
  if (records.length === 0) throw new SafeFetchError("DNS_ERROR", `No addresses for ${host}.`);

  for (const record of records) {
    const check = checkIpAddress(record.address);
    if (check.ok) continue;
    if (policy.allowLoopback && check.reason === "loopback") continue;
    throw new EgressBlockedError(
      `resolves to a ${check.reason.replace(/_/g, " ")} address (${record.address})`,
      host,
    );
  }
  return records;
}

/** A dns.lookup replacement that only ever returns pre-validated addresses. */
export function pinnedLookup(addresses: readonly ResolvedAddress[]): LookupFunction {
  const lookup = (
    _hostname: string,
    optionsOrCallback: unknown,
    maybeCallback?: (...args: unknown[]) => void,
  ) => {
    const callback = (
      typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback
    ) as (...args: unknown[]) => void;
    const options = (
      typeof optionsOrCallback === "object" && optionsOrCallback !== null ? optionsOrCallback : {}
    ) as { all?: boolean; family?: number };
    const byFamily =
      options.family === 4 || options.family === 6
        ? addresses.filter((a) => a.family === options.family)
        : [...addresses];
    const list = byFamily.length > 0 ? byFamily : [...addresses];
    if (options.all) {
      callback(
        null,
        list.map((a) => ({ address: a.address, family: a.family })),
      );
    } else {
      callback(null, list[0]!.address, list[0]!.family);
    }
  };
  return lookup as unknown as LookupFunction;
}

export interface SafeFetchOptions {
  method?: "GET" | "HEAD" | "POST";
  /** Request body (POST only). */
  body?: string | Buffer;
  /** Total time budget including redirects. Default 10 s. */
  timeoutMs?: number;
  /** Body bytes kept (after decompression). Default 1 MiB. */
  maxBytes?: number;
  maxRedirects?: number;
  policy?: NetworkPolicy;
  headers?: Record<string, string>;
  userAgent?: string;
  /** Return false to refuse following a redirect (e.g. cross-host). */
  allowRedirect?: (from: URL, to: URL) => boolean;
  signal?: AbortSignal;
}

export interface TlsInfo {
  /** ISO timestamps from the leaf certificate. */
  validFrom?: string;
  validTo?: string;
  issuer?: string;
  subject?: string;
  protocol?: string;
}

export interface SafeResponse {
  url: string;
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  truncated: boolean;
  redirects: RedirectHop[];
  remoteAddress?: string;
  /** HTTPS only: the server's certificate as presented on the final hop. */
  tls?: TlsInfo;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeResponse> {
  const policy = options.policy ?? DEFAULT_NETWORK_POLICY;
  const maxRedirects = options.maxRedirects ?? 5;
  const deadline = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
  const redirects: RedirectHop[] = [];
  const seen = new Set<string>();

  let current: URL;
  try {
    current = new URL(rawUrl);
  } catch {
    throw new SafeFetchError("INVALID_URL", "Invalid URL.");
  }
  current.hash = "";
  let method = options.method ?? "GET";
  let body = method === "POST" ? options.body : undefined;

  for (let hop = 0; ; hop++) {
    if (current.protocol !== "http:" && current.protocol !== "https:") {
      throw new EgressBlockedError("only http and https are allowed", current.protocol);
    }
    if (current.username || current.password) {
      throw new EgressBlockedError("credentials in URLs are not allowed", current.host);
    }
    const key = current.toString();
    if (seen.has(key)) {
      throw new SafeFetchError("REDIRECT_LOOP", `Redirect loop at ${key}.`, redirects);
    }
    seen.add(key);

    const addresses = await resolveAllowedAddresses(
      current.hostname,
      effectivePort(current),
      policy,
    );
    const response = await requestOnce(current, addresses, options, method, body, signal, deadline);

    const location = response.headers.location;
    if (REDIRECT_STATUSES.has(response.status) && location) {
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new SafeFetchError("INVALID_URL", "Redirect to an invalid URL.", redirects);
      }
      next.hash = "";
      redirects.push({
        url: current.toString(),
        status: response.status,
        location: next.toString(),
      });
      if (hop >= maxRedirects) {
        throw new SafeFetchError("TOO_MANY_REDIRECTS", "Too many redirects.", redirects);
      }
      if (options.allowRedirect && !options.allowRedirect(current, next)) {
        throw new SafeFetchError(
          "REDIRECT_OUT_OF_SCOPE",
          `Redirect to ${next.host} is not allowed.`,
          redirects,
        );
      }
      // Like browsers: 307/308 repeat the request as is; other redirects become a GET.
      if (method === "POST" && response.status !== 307 && response.status !== 308) {
        method = "GET";
        body = undefined;
      }
      current = next;
      continue;
    }
    return { ...response, url: current.toString(), redirects };
  }
}

function decodeBody(body: Buffer, encoding: string | undefined, maxBytes: number): Buffer {
  if (!encoding || encoding === "identity" || body.length === 0) return body;
  try {
    if (encoding === "gzip" || encoding === "x-gzip") {
      return zlib.gunzipSync(body, {
        finishFlush: zlib.constants.Z_SYNC_FLUSH,
        maxOutputLength: maxBytes,
      });
    }
    if (encoding === "br") {
      return zlib.brotliDecompressSync(body, {
        finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH,
        maxOutputLength: maxBytes,
      });
    }
    if (encoding === "deflate") {
      try {
        return zlib.inflateSync(body, {
          finishFlush: zlib.constants.Z_SYNC_FLUSH,
          maxOutputLength: maxBytes,
        });
      } catch {
        return zlib.inflateRawSync(body, {
          finishFlush: zlib.constants.Z_SYNC_FLUSH,
          maxOutputLength: maxBytes,
        });
      }
    }
  } catch {
    return Buffer.alloc(0);
  }
  return body;
}

function mapRequestError(err: unknown, deadline: AbortSignal): Error {
  if (deadline.aborted) return new SafeFetchError("TIMEOUT", "The request timed out.");
  const e = err as NodeJS.ErrnoException;
  if (e?.name === "AbortError") return new SafeFetchError("TIMEOUT", "The request was cancelled.");
  const code = e?.code ?? "";
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/i.test(code)) {
    return new SafeFetchError("TLS_ERROR", `TLS certificate problem (${code}).`);
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return new SafeFetchError("DNS_ERROR", "The domain could not be resolved.");
  }
  return new SafeFetchError("NETWORK_ERROR", `Connection failed${code ? ` (${code})` : ""}.`);
}

function tlsInfo(socket: unknown): TlsInfo | undefined {
  const tls = socket as Partial<TLSSocket> | null;
  if (!tls || typeof tls.getPeerCertificate !== "function") return undefined;
  try {
    const cert = tls.getPeerCertificate();
    if (!cert || Object.keys(cert).length === 0) return undefined;
    const iso = (value: string | undefined) => {
      const time = value ? Date.parse(value) : Number.NaN;
      return Number.isNaN(time) ? undefined : new Date(time).toISOString();
    };
    const name = (entity: unknown) => {
      const e = entity as Record<string, unknown> | undefined;
      const value = e?.O ?? e?.CN;
      return typeof value === "string" ? value.slice(0, 120) : undefined;
    };
    return {
      validFrom: iso(cert.valid_from),
      validTo: iso(cert.valid_to),
      issuer: name(cert.issuer),
      subject: name(cert.subject),
      protocol: tls.getProtocol?.() ?? undefined,
    };
  } catch {
    return undefined;
  }
}

function requestOnce(
  url: URL,
  addresses: readonly ResolvedAddress[],
  options: SafeFetchOptions,
  method: "GET" | "HEAD" | "POST",
  body: string | Buffer | undefined,
  signal: AbortSignal,
  deadline: AbortSignal,
): Promise<Omit<SafeResponse, "url" | "redirects">> {
  const maxBytes = options.maxBytes ?? 1_048_576;
  const transport = url.protocol === "https:" ? https : http;
  const payload = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(body);
  return new Promise((resolve, reject) => {
    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: effectivePort(url),
        path: `${url.pathname}${url.search}`,
        method,
        headers: {
          "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
          accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
          "accept-encoding": "identity",
          ...(payload ? { "content-length": String(payload.length) } : {}),
          ...options.headers,
        },
        lookup: pinnedLookup(addresses),
        agent: false,
        signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          const headers: Record<string, string> = {};
          for (const [name, value] of Object.entries(res.headers)) {
            if (value !== undefined)
              headers[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value;
          }
          resolve({
            status: res.statusCode ?? 0,
            headers,
            body: decodeBody(Buffer.concat(chunks), headers["content-encoding"], maxBytes),
            truncated,
            remoteAddress: res.socket?.remoteAddress,
            tls: url.protocol === "https:" ? tlsInfo(res.socket) : undefined,
          });
        };
        res.on("data", (chunk: Buffer) => {
          if (truncated) return;
          size += chunk.length;
          if (size > maxBytes) {
            truncated = true;
            chunks.push(chunk.subarray(0, chunk.length - (size - maxBytes)));
            res.destroy();
            finish();
          } else {
            chunks.push(chunk);
          }
        });
        res.on("end", finish);
        res.on("error", (err) => {
          if (truncated || settled) return;
          settled = true;
          reject(mapRequestError(err, deadline));
        });
      },
    );
    req.on("error", (err) => reject(mapRequestError(err, deadline)));
    req.end(payload);
  });
}

/** Convenience: body as UTF-8 text. */
export function responseText(response: SafeResponse): string {
  return response.body.toString("utf8");
}
