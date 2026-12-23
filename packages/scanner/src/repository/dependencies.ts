// Lockfile and manifest parsers. Only exact, resolved versions are returned,
// because a vulnerability lookup needs the version that actually installs.
// Ecosystem names follow OSV (https://ossf.github.io/osv-schema/).

export type Ecosystem = "npm" | "PyPI" | "RubyGems" | "crates.io" | "Go" | "Packagist" | "NuGet";

export interface Dependency {
  ecosystem: Ecosystem;
  name: string;
  version: string;
  /** Lockfile path inside the repository. */
  file: string;
  dev?: boolean;
}

type Parser = (text: string, file: string) => Dependency[];

const LOCKFILES: Record<string, { ecosystem: Ecosystem; parse: Parser }> = {
  "package-lock.json": { ecosystem: "npm", parse: parseNpmLock },
  "npm-shrinkwrap.json": { ecosystem: "npm", parse: parseNpmLock },
  "yarn.lock": { ecosystem: "npm", parse: parseYarnLock },
  "pnpm-lock.yaml": { ecosystem: "npm", parse: parsePnpmLock },
  "requirements.txt": { ecosystem: "PyPI", parse: parseRequirements },
  "Pipfile.lock": { ecosystem: "PyPI", parse: parsePipfileLock },
  "poetry.lock": { ecosystem: "PyPI", parse: (t, f) => parseTomlPackages(t, f, "PyPI") },
  "uv.lock": { ecosystem: "PyPI", parse: (t, f) => parseTomlPackages(t, f, "PyPI") },
  "pdm.lock": { ecosystem: "PyPI", parse: (t, f) => parseTomlPackages(t, f, "PyPI") },
  "Gemfile.lock": { ecosystem: "RubyGems", parse: parseGemfileLock },
  "Cargo.lock": { ecosystem: "crates.io", parse: (t, f) => parseTomlPackages(t, f, "crates.io") },
  "go.mod": { ecosystem: "Go", parse: parseGoMod },
  "composer.lock": { ecosystem: "Packagist", parse: parseComposerLock },
  "packages.lock.json": { ecosystem: "NuGet", parse: parseNugetLock },
};

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function isLockfile(path: string): boolean {
  const name = baseName(path);
  return name in LOCKFILES || /^requirements[-_.\w]*\.txt$/i.test(name);
}

export function lockfileEcosystem(path: string): Ecosystem | null {
  const name = baseName(path);
  return LOCKFILES[name]?.ecosystem ?? (/^requirements[-_.\w]*\.txt$/i.test(name) ? "PyPI" : null);
}

export function parseLockfile(path: string, text: string): Dependency[] {
  const name = baseName(path);
  const parser =
    LOCKFILES[name] ??
    (/^requirements[-_.\w]*\.txt$/i.test(name) ? LOCKFILES["requirements.txt"] : undefined);
  if (!parser) return [];
  try {
    return parser
      .parse(text, path)
      .filter((d) => d.name && d.version && d.name.length <= 214 && d.version.length <= 100);
  } catch {
    return [];
  }
}

const isRegistryVersion = (v: unknown): v is string =>
  typeof v === "string" &&
  /^v?\d/.test(v) &&
  !/^(file|link|git|github|http|workspace|npm):/.test(v);

// --- npm ---------------------------------------------------------------------
interface NpmLockV1Dep {
  version?: string;
  dev?: boolean;
  dependencies?: Record<string, NpmLockV1Dep>;
}

function parseNpmLock(text: string, file: string): Dependency[] {
  const lock = JSON.parse(text) as {
    packages?: Record<string, { version?: string; name?: string; dev?: boolean; link?: boolean }>;
    dependencies?: Record<string, NpmLockV1Dep>;
  };
  const out: Dependency[] = [];
  if (lock.packages) {
    for (const [key, value] of Object.entries(lock.packages)) {
      if (!key || value.link || !isRegistryVersion(value.version)) continue;
      const index = key.lastIndexOf("node_modules/");
      if (index === -1) continue; // workspace folders
      const name = value.name ?? key.slice(index + "node_modules/".length);
      out.push({ ecosystem: "npm", name, version: value.version, file, dev: value.dev });
    }
    return out;
  }
  const walk = (deps: Record<string, NpmLockV1Dep> | undefined, depth: number) => {
    if (!deps || depth > 30) return;
    for (const [name, value] of Object.entries(deps)) {
      if (isRegistryVersion(value.version))
        out.push({ ecosystem: "npm", name, version: value.version, file, dev: value.dev });
      walk(value.dependencies, depth + 1);
    }
  };
  walk(lock.dependencies, 0);
  return out;
}

/** "@scope/name@^1.0.0" → "@scope/name" */
function specName(spec: string): string {
  const s = spec.trim().replace(/^"|"$/g, "");
  const at = s.indexOf("@", 1);
  return at === -1 ? s : s.slice(0, at);
}

function parseYarnLock(text: string, file: string): Dependency[] {
  const out: Dependency[] = [];
  const berry = /^__metadata:/m.test(text);
  let currentName: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    if (!line.startsWith(" ")) {
      // Header: one or more comma-separated specs ending in ':'
      currentName =
        line.endsWith(":") && !line.startsWith("__metadata")
          ? specName(line.slice(0, -1).split(",")[0]!)
          : null;
      continue;
    }
    if (!currentName) continue;
    const trimmed = line.trim();
    if (berry) {
      const resolution = /^resolution:\s*"?(.+?)"?$/.exec(trimmed);
      if (resolution) {
        const value = resolution[1]!;
        const marker = value.lastIndexOf("@npm:");
        if (marker > 0) {
          const version = value.slice(marker + 5);
          if (isRegistryVersion(version))
            out.push({ ecosystem: "npm", name: value.slice(0, marker), version, file });
        }
        currentName = null;
      }
    } else {
      const version = /^version\s+"?([^"\s]+)"?$/.exec(trimmed);
      if (version) {
        if (isRegistryVersion(version[1]))
          out.push({ ecosystem: "npm", name: currentName, version: version[1]!, file });
        currentName = null;
      }
    }
  }
  return out;
}

function parsePnpmLock(text: string, file: string): Dependency[] {
  const out: Dependency[] = [];
  // v5 keys are /name/1.2.3_peer; v6+ keys are /name@1.2.3(peer) (v9 drops the slash).
  const slashFormat = Number(/^lockfileVersion:\s*['"]?(\d+)/m.exec(text)?.[1] ?? "6") < 6;
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inPackages = /^packages:\s*$/.test(line);
      continue;
    }
    if (!inPackages) continue;
    const key = /^ {2}(['"]?)(\/?[^'"\s][^'"]*?)\1:\s*$/.exec(line);
    if (!key) continue;
    let spec = key[2]!.replace(/^\//, "").replace(/\(.*$/, "");
    let name: string;
    let version: string;
    if (slashFormat) {
      spec = spec.replace(/_.*$/, "");
      const slash = spec.lastIndexOf("/");
      if (slash <= 0) continue;
      name = spec.slice(0, slash);
      version = spec.slice(slash + 1);
    } else {
      const at = spec.indexOf("@", 1);
      if (at <= 0) continue;
      name = spec.slice(0, at);
      version = spec.slice(at + 1);
    }
    if (isRegistryVersion(version)) out.push({ ecosystem: "npm", name, version, file });
  }
  return out;
}

// --- Python --------------------------------------------------------------------
const pep503 = (name: string) => name.toLowerCase().replace(/[-_.]+/g, "-");

function parseRequirements(text: string, file: string): Dependency[] {
  const out: Dependency[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#") || line.startsWith("-")) continue;
    const match =
      /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*===?\s*([A-Za-z0-9._+!-]+)\s*(;.*)?$/.exec(
        line,
      );
    if (match) out.push({ ecosystem: "PyPI", name: pep503(match[1]!), version: match[3]!, file });
  }
  return out;
}

function parsePipfileLock(text: string, file: string): Dependency[] {
  const lock = JSON.parse(text) as Record<string, Record<string, { version?: string }>>;
  const out: Dependency[] = [];
  for (const section of ["default", "develop"]) {
    for (const [name, value] of Object.entries(lock[section] ?? {})) {
      const version = /^===?(.+)$/.exec(value.version ?? "")?.[1];
      if (version)
        out.push({
          ecosystem: "PyPI",
          name: pep503(name),
          version,
          file,
          dev: section === "develop",
        });
    }
  }
  return out;
}

/** poetry.lock and Cargo.lock: [[package]] tables with name/version (and source for Cargo). */
function parseTomlPackages(
  text: string,
  file: string,
  ecosystem: "PyPI" | "crates.io",
): Dependency[] {
  const out: Dependency[] = [];
  let current: { name?: string; version?: string; source?: string } | null = null;
  const flush = () => {
    if (!current?.name || !current.version) return;
    if (ecosystem === "crates.io" && !/^"(?:registry|sparse)\+/.test(current.source ?? "")) return; // local or git crates
    if (ecosystem === "PyPI" && /editable|virtual|directory|path|git/.test(current.source ?? ""))
      return; // the project itself
    out.push({
      ecosystem,
      name: ecosystem === "PyPI" ? pep503(current.name) : current.name,
      version: current.version,
      file,
    });
  };
  for (const line of text.split(/\r?\n/)) {
    if (/^\[\[package\]\]\s*$/.test(line)) {
      flush();
      current = {};
      continue;
    }
    if (/^\[/.test(line)) {
      flush();
      current = null;
      continue;
    }
    if (!current) continue;
    const kv = /^(name|version)\s*=\s*"([^"]*)"/.exec(line);
    if (kv) current[kv[1] as "name" | "version"] = kv[2];
    const source = /^source\s*=\s*(.+)$/.exec(line);
    if (source) current.source = source[1]!.trim();
  }
  flush();
  return out;
}

// --- Ruby, Go, PHP, .NET -------------------------------------------------------
function parseGemfileLock(text: string, file: string): Dependency[] {
  const out: Dependency[] = [];
  let section = "";
  let inSpecs = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      section = line.trim();
      inSpecs = false;
      continue;
    }
    if (section !== "GEM") continue;
    if (/^ {2}specs:\s*$/.test(line)) {
      inSpecs = true;
      continue;
    }
    if (!inSpecs) continue;
    const spec = /^ {4}([A-Za-z0-9._-]+) \(([^)]+)\)\s*$/.exec(line);
    if (spec)
      out.push({
        ecosystem: "RubyGems",
        name: spec[1]!,
        version: spec[2]!.replace(/-(x86|x64|arm|aarch|java|universal|mingw|darwin|linux).*$/, ""),
        file,
      });
  }
  return out;
}

function parseGoMod(text: string, file: string): Dependency[] {
  const out: Dependency[] = [];
  let inBlock = false;
  const add = (module: string, version: string) => {
    const v = version.replace(/^v/, "").replace(/\+incompatible$/, "");
    if (/^\d/.test(v)) out.push({ ecosystem: "Go", name: module, version: v, file });
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (/^require\s*\($/.test(line)) {
      inBlock = true;
      continue;
    }
    if (inBlock && line === ")") {
      inBlock = false;
      continue;
    }
    const single = /^require\s+(\S+)\s+(v\S+)$/.exec(line);
    if (single) add(single[1]!, single[2]!);
    else if (inBlock) {
      const entry = /^(\S+)\s+(v\S+)$/.exec(line);
      if (entry) add(entry[1]!, entry[2]!);
    }
  }
  return out;
}

function parseComposerLock(text: string, file: string): Dependency[] {
  const lock = JSON.parse(text) as Record<string, Array<{ name?: string; version?: string }>>;
  const out: Dependency[] = [];
  for (const section of ["packages", "packages-dev"]) {
    for (const pkg of lock[section] ?? []) {
      const version = (pkg.version ?? "").replace(/^v/, "");
      if (pkg.name && /^\d/.test(version))
        out.push({
          ecosystem: "Packagist",
          name: pkg.name,
          version,
          file,
          dev: section === "packages-dev",
        });
    }
  }
  return out;
}

function parseNugetLock(text: string, file: string): Dependency[] {
  const lock = JSON.parse(text) as {
    dependencies?: Record<string, Record<string, { resolved?: string; type?: string }>>;
  };
  const out: Dependency[] = [];
  for (const framework of Object.values(lock.dependencies ?? {})) {
    for (const [name, value] of Object.entries(framework)) {
      if (value.type === "Project") continue;
      if (value.resolved && /^\d/.test(value.resolved))
        out.push({ ecosystem: "NuGet", name, version: value.resolved, file });
    }
  }
  return out;
}

/** Unique by ecosystem + name + version; the first lockfile wins. */
export function dedupeDependencies(
  deps: readonly Dependency[],
  max = 5_000,
): { list: Dependency[]; files: Map<string, string[]> } {
  const byKey = new Map<string, Dependency>();
  const files = new Map<string, string[]>();
  for (const dep of deps) {
    const key = depKey(dep);
    const list = files.get(key) ?? [];
    if (!list.includes(dep.file) && list.length < 10) list.push(dep.file);
    files.set(key, list);
    const existing = byKey.get(key);
    if (!existing) {
      if (byKey.size < max) byKey.set(key, { ...dep });
    } else if (existing.dev && !dep.dev) existing.dev = false;
  }
  return { list: [...byKey.values()], files };
}

export const depKey = (dep: Pick<Dependency, "ecosystem" | "name" | "version">) =>
  `${dep.ecosystem}\u0000${dep.name}\u0000${dep.version}`;
