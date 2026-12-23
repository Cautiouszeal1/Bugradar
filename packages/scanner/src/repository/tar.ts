// Streaming reader for the gzip'd tar archives GitHub serves for a commit.
// Files are only ever held in memory, never written to disk or executed.
// Handles ustar, pax ('x' per-file and 'g' global headers, where GitHub puts
// the commit SHA) and GNU long names ('L'). The archive's top directory
// ("repo-<sha>/") is stripped from every path.

import { createGunzip } from "node:zlib";

export interface TarEntry {
  /** Path inside the repository, without the archive's top directory. */
  path: string;
  size: number;
}

export interface TarReadOptions {
  /** Return true to receive the file's contents. Called once per regular file. */
  want: (entry: TarEntry) => boolean;
  onFile: (entry: TarEntry, data: Buffer) => void;
  /** Stop (and report truncated) after this many uncompressed bytes. */
  maxUncompressedBytes: number;
  signal?: AbortSignal;
}

export interface TarReadResult {
  /** Commit SHA from GitHub's pax global header, if present. */
  commit: string | null;
  files: number;
  truncated: boolean;
  /** Set when the archive was cut short or isn't a valid tar.gz. */
  error?: string;
}

const BLOCK = 512;
const MAX_META = 1_048_576;

function readString(block: Buffer, start: number, length: number): string {
  const slice = block.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
}

function readSize(block: Buffer): number {
  const field = block.subarray(124, 136);
  if (field[0]! & 0x80) {
    // GNU base-256 encoding for sizes over 8 GiB; only the low bytes matter here.
    let value = 0;
    for (let i = 4; i < 12; i++) value = value * 256 + field[i]!;
    return value;
  }
  const text = readString(block, 124, 12).trim();
  return text ? Number.parseInt(text, 8) : 0;
}

function checksumOk(block: Buffer): boolean {
  const stored = Number.parseInt(readString(block, 148, 8).trim() || "0", 8);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : block[i]!;
  return sum === stored;
}

export function parsePax(data: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number.parseInt(data.subarray(offset, space).toString("ascii"), 10);
    if (!Number.isFinite(length) || length <= 0 || offset + length > data.length) break;
    const record = data.subarray(space + 1, offset + length - 1).toString("utf8");
    const eq = record.indexOf("=");
    if (eq > 0) out.set(record.slice(0, eq), record.slice(eq + 1));
    offset += length;
  }
  return out;
}

/** Strips the archive's top directory and refuses odd paths. */
export function repoPath(raw: string): string | null {
  const parts = raw
    .replace(/\\/g, "/")
    .split("/")
    .filter((p) => p !== "" && p !== ".");
  if (parts.length < 2 || parts.some((p) => p === "..")) return null;
  return parts.slice(1).join("/");
}

type Pending =
  | { kind: "file"; entry: TarEntry; chunks: Buffer[] | null }
  | { kind: "pax" | "global" | "longname"; chunks: Buffer[] | null }
  | { kind: "skip" };

class TarStream {
  private header = Buffer.alloc(0);
  private state: "header" | "data" | "padding" | "done" = "header";
  private remaining = 0;
  private padding = 0;
  private pending: Pending | null = null;
  private nextPath: string | null = null;
  commit: string | null = null;
  files = 0;
  error?: string;

  constructor(private readonly options: TarReadOptions) {}

  get done() {
    return this.state === "done";
  }

  push(chunk: Buffer) {
    let offset = 0;
    while (offset < chunk.length && this.state !== "done") {
      if (this.state === "header") {
        const take = Math.min(BLOCK - this.header.length, chunk.length - offset);
        this.header = Buffer.concat([this.header, chunk.subarray(offset, offset + take)]);
        offset += take;
        if (this.header.length === BLOCK) {
          const block = this.header;
          this.header = Buffer.alloc(0);
          this.onHeader(block);
        }
      } else if (this.state === "data") {
        const take = Math.min(this.remaining, chunk.length - offset);
        const pending = this.pending;
        if (pending && "chunks" in pending && pending.chunks)
          pending.chunks.push(Buffer.from(chunk.subarray(offset, offset + take)));
        this.remaining -= take;
        offset += take;
        if (this.remaining === 0) this.endData();
      } else {
        const take = Math.min(this.padding, chunk.length - offset);
        this.padding -= take;
        offset += take;
        if (this.padding === 0) this.state = "header";
      }
    }
  }

  private onHeader(block: Buffer) {
    if (block.every((b) => b === 0)) {
      this.state = "done";
      return;
    }
    if (!checksumOk(block)) {
      this.error = "The archive isn't a valid tar file.";
      this.state = "done";
      return;
    }
    const size = readSize(block);
    const type = String.fromCharCode(block[156]!);
    const name = readString(block, 0, 100);
    const prefix = readString(block, 257, 6).startsWith("ustar") ? readString(block, 345, 155) : "";

    if (type === "x" || type === "g" || type === "L") {
      this.pending = {
        kind: type === "x" ? "pax" : type === "g" ? "global" : "longname",
        chunks: size <= MAX_META ? [] : null,
      };
    } else if (type === "0" || type === "\0" || type === "7") {
      const raw = this.nextPath ?? (prefix ? `${prefix}/${name}` : name);
      this.nextPath = null;
      const path = repoPath(raw);
      const entry = { path: path ?? "", size };
      const wanted = path !== null && this.options.want(entry);
      this.files += 1;
      this.pending = { kind: "file", entry, chunks: wanted ? [] : null };
    } else {
      this.nextPath = null; // directories, links and devices carry no content we read
      this.pending = { kind: "skip" };
    }
    this.remaining = size;
    this.padding = (BLOCK - (size % BLOCK)) % BLOCK;
    if (size === 0) this.endData();
    else this.state = "data";
  }

  private endData() {
    const pending = this.pending;
    this.pending = null;
    if (pending && pending.kind !== "skip" && pending.chunks) {
      const data = Buffer.concat(pending.chunks);
      if (pending.kind === "file") this.options.onFile(pending.entry, data);
      else if (pending.kind === "longname") this.nextPath = readString(data, 0, data.length);
      else {
        const records = parsePax(data);
        if (pending.kind === "pax" && records.has("path")) this.nextPath = records.get("path")!;
        const comment = records.get("comment");
        if (pending.kind === "global" && comment && /^[0-9a-f]{40}$/.test(comment))
          this.commit = comment;
      }
    }
    this.state = this.padding > 0 ? "padding" : "header";
  }
}

/** Reads a .tar.gz held in memory. Never throws for a bad archive; see `error`. */
export function readTarGz(archive: Buffer, options: TarReadOptions): Promise<TarReadResult> {
  return new Promise((resolve) => {
    const parser = new TarStream(options);
    const gunzip = createGunzip();
    let total = 0;
    let truncated = false;
    let settled = false;
    const finish = (error?: string) => {
      if (settled) return;
      settled = true;
      gunzip.removeAllListeners("data");
      gunzip.destroy();
      resolve({
        commit: parser.commit,
        files: parser.files,
        truncated,
        error: parser.error ?? error,
      });
    };
    gunzip.on("data", (chunk: Buffer) => {
      if (settled) return;
      if (options.signal?.aborted) return finish("Stopped.");
      total += chunk.length;
      if (total > options.maxUncompressedBytes) {
        truncated = true;
        return finish();
      }
      try {
        parser.push(chunk);
      } catch (error) {
        return finish(error instanceof Error ? error.message : String(error));
      }
      if (parser.done) finish();
    });
    gunzip.on("end", () => finish());
    gunzip.on("error", (error) => {
      // A download cut at the size limit ends mid-stream: keep what was read.
      truncated = true;
      finish(
        /unexpected end/i.test(error.message) ? undefined : "The archive isn't a valid gzip file.",
      );
    });
    gunzip.end(archive);
  });
}
