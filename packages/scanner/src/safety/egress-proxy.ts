// In-process forward proxy that every Chromium connection goes through.
//
// Chromium is launched with this proxy and with --host-resolver-rules that
// prevent it from resolving any hostname itself. For each HTTP request or
// CONNECT tunnel (HTTPS, WSS) the proxy resolves the hostname, requires every
// address to be public and the port to be allowed, then connects to the
// validated address. DNS rebinding and redirects to internal addresses are
// therefore blocked at connection time, for every hop and subresource.

import http from "node:http";
import net from "node:net";

import {
  EgressBlockedError,
  type NetworkPolicy,
  pinnedLookup,
  resolveAllowedAddresses,
} from "@bugradar/shared/server";

export interface BlockedConnection {
  host: string;
  port: number;
  reason: string;
}

export interface EgressProxyLimits {
  maxBytesPerConnection: number;
  connectTimeoutMs: number;
  idleTimeoutMs: number;
}

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "proxy-authorization",
  "proxy-authenticate",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function parseHostPort(value: string): { host: string; port: number } | null {
  const match =
    /^\[([0-9a-fA-F:.]+)\]:(\d{1,5})$/.exec(value) ?? /^([^:\s/]+):(\d{1,5})$/.exec(value);
  if (!match) return null;
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { host: match[1]!.toLowerCase(), port };
}

function sanitizeHeader(value: string): string {
  return value.replace(/[^\x20-\x7e]/g, "?").slice(0, 200);
}

export class EgressProxy {
  readonly blocked: BlockedConnection[] = [];
  private readonly blockedHosts = new Set<string>();
  private server: http.Server | null = null;
  private readonly sockets = new Set<net.Socket>();
  private readonly limits: EgressProxyLimits;

  constructor(
    private readonly policy: NetworkPolicy,
    limits: Partial<EgressProxyLimits> = {},
  ) {
    this.limits = {
      maxBytesPerConnection: 25 * 1024 * 1024,
      connectTimeoutMs: 10_000,
      idleTimeoutMs: 30_000,
      ...limits,
    };
  }

  /** Starts listening on 127.0.0.1 and returns the proxy URL for Chromium. */
  async start(): Promise<string> {
    const server = http.createServer((req, res) => {
      void this.handleHttp(req, res);
    });
    server.on("connect", (req: http.IncomingMessage, socket: net.Socket, head: Buffer) => {
      void this.handleConnect(req, socket, head);
    });
    server.on("connection", (socket: net.Socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
    });
    server.on("clientError", (_error, socket) => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    this.server = server;
    const { port } = server.address() as net.AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** Was a connection to this host and port refused by policy during the scan? */
  wasBlocked(host: string, port: number): boolean {
    return this.blockedHosts.has(`${host.toLowerCase().replace(/^\[|\]$/g, "")}:${port}`);
  }

  private recordBlocked(host: string, port: number, error: unknown) {
    const reason = error instanceof EgressBlockedError ? error.reason : "destination not allowed";
    const key = host.toLowerCase().replace(/^\[|\]$/g, "");
    this.blockedHosts.add(`${key}:${port}`);
    if (this.blocked.length < 200) this.blocked.push({ host: key, port, reason });
    return reason;
  }

  private refuse(socket: net.Socket, status: number, text: string, reason: string) {
    if (!socket.writable) return socket.destroy();
    socket.end(
      `HTTP/1.1 ${status} ${text}\r\nX-BugRadar-Blocked: ${sanitizeHeader(reason)}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
  }

  private async handleConnect(req: http.IncomingMessage, client: net.Socket, head: Buffer) {
    client.on("error", () => client.destroy());
    const target = parseHostPort(req.url ?? "");
    if (!target) return this.refuse(client, 400, "Bad Request", "invalid CONNECT target");

    let addresses;
    try {
      addresses = await resolveAllowedAddresses(target.host, target.port, this.policy);
    } catch (error) {
      const reason = this.recordBlocked(target.host, target.port, error);
      return this.refuse(client, 403, "Forbidden", reason);
    }

    const first = addresses[0]!;
    let connected = false;
    let bytes = 0;
    const upstream = net.connect({ host: first.address, port: target.port, family: first.family });
    upstream.setTimeout(this.limits.connectTimeoutMs);
    const count = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > this.limits.maxBytesPerConnection) {
        upstream.destroy();
        client.destroy();
      }
    };
    upstream.once("connect", () => {
      connected = true;
      upstream.setTimeout(this.limits.idleTimeoutMs);
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.on("data", count);
      client.on("data", count);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("timeout", () => upstream.destroy());
    upstream.on("error", () => {
      if (!connected) this.refuse(client, 502, "Bad Gateway", "upstream connection failed");
      else client.destroy();
    });
    upstream.on("close", () => {
      if (connected) client.destroy();
    });
    client.on("close", () => upstream.destroy());
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse) {
    let url: URL;
    try {
      url = new URL(req.url ?? "");
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (url.protocol !== "http:") {
      res.writeHead(400).end();
      return;
    }
    const port = url.port ? Number(url.port) : 80;
    let addresses;
    try {
      addresses = await resolveAllowedAddresses(url.hostname, port, this.policy);
    } catch (error) {
      const reason = this.recordBlocked(url.hostname, port, error);
      res.writeHead(403, {
        "content-type": "text/plain",
        "x-bugradar-blocked": sanitizeHeader(reason),
      });
      res.end("Blocked by the BugRadar egress policy.");
      return;
    }

    const headers: http.OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (!HOP_BY_HOP.has(name.toLowerCase()) && value !== undefined) headers[name] = value;
    }
    const upstream = http.request(
      {
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port,
        path: `${url.pathname}${url.search}`,
        method: req.method,
        headers,
        lookup: pinnedLookup(addresses),
        agent: false,
        timeout: this.limits.connectTimeoutMs,
      },
      (upstreamRes) => {
        const outHeaders: http.OutgoingHttpHeaders = {};
        for (const [name, value] of Object.entries(upstreamRes.headers)) {
          if (!HOP_BY_HOP.has(name.toLowerCase()) && value !== undefined) outHeaders[name] = value;
        }
        res.writeHead(upstreamRes.statusCode ?? 502, outHeaders);
        let bytes = 0;
        upstreamRes.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > this.limits.maxBytesPerConnection) {
            upstreamRes.destroy();
            res.destroy();
          }
        });
        upstreamRes.pipe(res);
      },
    );
    upstream.on("timeout", () => upstream.destroy(new Error("timeout")));
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502).end();
      else res.destroy();
    });
    req.pipe(upstream);
  }
}
