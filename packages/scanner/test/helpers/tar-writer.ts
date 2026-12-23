// Builds small .tar.gz archives shaped like GitHub's codeload tarballs
// (pax global header with the commit SHA, then "repo-<sha>/..." entries).
import { gzipSync } from "node:zlib";

function header(name: string, size: number, type: string): Buffer {
  const block = Buffer.alloc(512);
  const write = (value: string, offset: number, length: number) =>
    block.write(value.slice(0, length), offset, length, "utf8");
  const octal = (value: number, length: number) =>
    value.toString(8).padStart(length - 1, "0") + "\0";
  write(name, 0, 100);
  write(octal(0o644, 8), 100, 8);
  write(octal(0, 8), 108, 8);
  write(octal(0, 8), 116, 8);
  write(octal(size, 12), 124, 12);
  write(octal(1_700_000_000, 12), 136, 12);
  block.fill(0x20, 148, 156);
  write(type, 156, 1);
  write("ustar\0", 257, 6);
  write("00", 263, 2);
  let sum = 0;
  for (const byte of block) sum += byte;
  write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
  return block;
}

function entry(name: string, data: Buffer, type = "0"): Buffer {
  const padding = (512 - (data.length % 512)) % 512;
  return Buffer.concat([header(name, data.length, type), data, Buffer.alloc(padding)]);
}

function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let length = body.length + 1;
  while (`${length}${body}`.length !== length) length += 1;
  return `${length}${body}`;
}

export function makeTarGz(
  files: Record<string, string | Buffer>,
  options: { commit?: string; top?: string; longNames?: "pax" | "gnu" } = {},
): Buffer {
  const commit = options.commit ?? "0123456789abcdef0123456789abcdef01234567";
  const top = options.top ?? `repo-${commit.slice(0, 7)}`;
  const parts: Buffer[] = [
    entry("pax_global_header", Buffer.from(paxRecord("comment", commit)), "g"),
  ];
  parts.push(entry(`${top}/`, Buffer.alloc(0), "5"));
  for (const [path, content] of Object.entries(files)) {
    const data = typeof content === "string" ? Buffer.from(content) : content;
    const full = `${top}/${path}`;
    if (full.length > 99) {
      if (options.longNames === "gnu")
        parts.push(entry("././@LongLink", Buffer.from(`${full}\0`), "L"));
      else
        parts.push(
          entry(`PaxHeader/${path.slice(-40)}`, Buffer.from(paxRecord("path", full)), "x"),
        );
      parts.push(entry(full.slice(0, 99), data));
    } else parts.push(entry(full, data));
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}
