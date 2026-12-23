// Run one scan from the command line without Supabase. Results are written to
// a local folder. Only scan websites you own or are authorized to test.
//
//   npm run scan:local -- http://localhost:4010 --allow-loopback --ports 4010 --max-pages 15
//   npm run scan:local -- https://your-site.example --authorized
//   npm run scan:local -- --repo your-org/your-repo --authorized   (code check)

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  isLoopbackHostname,
  parseRepositoryInput,
  SEVERITY_LABEL,
  SEVERITY_RANK,
} from "@bugradar/shared";

import { loadScannerConfig, parsePorts } from "./config";
import { runScan } from "./engine/scan-engine";
import { runRepositoryScan } from "./repository/scan";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "max-pages": { type: "string" },
    out: { type: "string", default: "scan-output" },
    ports: { type: "string" },
    "allow-loopback": { type: "boolean", default: false },
    "no-external": { type: "boolean", default: false },
    "ignore-robots": { type: "boolean", default: false },
    authorized: { type: "boolean", default: false },
    repo: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

if (values.repo) await codeCheck(values.repo);

const url = positionals[0];
if (values.help || !url) {
  console.log(`Usage: npm run scan:local -- <url> [options]
       npm run scan:local -- --repo <owner/name> --authorized

  --max-pages <n>     pages to test (default SCANNER_MAX_PAGES or 25)
  --out <dir>         output folder (default ./scan-output)
  --ports <list>      allowed ports, e.g. 80,443,4010
  --allow-loopback    allow localhost targets (development only)
  --no-external       skip external link checks
  --ignore-robots     do not apply robots.txt (only for sites you own)
  --authorized        required for anything but localhost: confirms you own
                      the site or have written permission to test it
  --repo <owner/name> run a code check of a public GitHub repository instead
                      (needs --authorized: confirms it's your repository)

Only scan websites you own or are authorized to test.`);
  process.exit(url ? 0 : 1);
}

let parsedTarget: URL;
try {
  parsedTarget = new URL(url);
} catch {
  console.error(`Not a valid URL: ${url}`);
  process.exit(2);
}
if (parsedTarget.protocol !== "http:" && parsedTarget.protocol !== "https:") {
  console.error("Only http:// and https:// URLs can be scanned.");
  process.exit(2);
}
// The dashboard proves ownership with domain verification; this offline tool
// asks for an explicit confirmation instead.
if (!isLoopbackHostname(parsedTarget.hostname) && !values.authorized) {
  console.error(
    `Refusing to scan ${parsedTarget.origin}. Add --authorized to confirm you own this website or have written permission to test it.`,
  );
  process.exit(2);
}

const config = loadScannerConfig();
const target = parsedTarget;
const engine = {
  ...config.engine,
  maxPages: values["max-pages"] ? Number(values["max-pages"]) : config.engine.maxPages,
  checkExternalLinks: values["no-external"] ? false : config.engine.checkExternalLinks,
  policy: {
    allowedPorts: values.ports ? parsePorts(values.ports) : config.engine.policy.allowedPorts,
    allowLoopback: values["allow-loopback"] || config.engine.policy.allowLoopback,
  },
};

const started = Date.now();
const output = await runScan(
  {
    scanId: "local",
    kind: "full",
    startUrl: target.toString(),
    verifiedHost: target.hostname,
    maxPages: engine.maxPages,
    respectRobots: !values["ignore-robots"],
  },
  engine,
  {
    onProgress: (p) =>
      process.stdout.write(
        `\r${p.phase.padEnd(12)} ${p.pagesTested} tested / ${p.pagesDiscovered} found, ${p.findings} findings   `,
      ),
  },
);
process.stdout.write("\n");

const outDir = resolve(values.out ?? "scan-output");
mkdirSync(join(outDir, "screenshots"), { recursive: true });
for (const [key, data] of output.screenshots)
  writeFileSync(join(outDir, "screenshots", `${key}.jpg`), data);
const findings = output.findings.map(({ attachments, ...f }) => ({
  ...f,
  evidence: f.evidence.map((e, i) => {
    const attachment = attachments?.find((a) => a.evidenceIndex === i);
    return attachment ? { ...e, storagePath: `screenshots/${attachment.key}.jpg` } : e;
  }),
}));
writeFileSync(join(outDir, "findings.json"), JSON.stringify(findings, null, 2));
writeFileSync(join(outDir, "pages.json"), JSON.stringify(output.pages, null, 2));
writeFileSync(
  join(outDir, "summary.json"),
  JSON.stringify(
    { status: output.status, fatal: output.fatal, summary: output.summary, errors: output.errors },
    null,
    2,
  ),
);

console.log(
  `\nScan ${output.status} in ${Math.round((Date.now() - started) / 1000)} s: ${output.summary.pagesTested} pages tested, ${output.findings.length} findings.`,
);
if (output.fatal) console.log(`Stopped: ${output.fatal.message}`);
for (const n of output.summary.notes ?? []) console.log(`Note: ${n}`);
for (const f of [...output.findings].sort(
  (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
)) {
  console.log(`  [${SEVERITY_LABEL[f.severity].padEnd(8)}] ${f.title}  (${f.detector}, ${f.url})`);
}
console.log(`\nDetails written to ${outDir}`);

/** Code check of one public GitHub repository, results written like a scan. */
async function codeCheck(input: string): Promise<never> {
  const repo = parseRepositoryInput(input);
  if (!repo) {
    console.error(`Not a GitHub repository: ${input}. Use owner/name.`);
    process.exit(2);
  }
  if (!values.authorized) {
    console.error(
      `Refusing to check ${repo.owner}/${repo.name}. Add --authorized to confirm it's your repository or you have permission to test it.`,
    );
    process.exit(2);
  }
  const config = loadScannerConfig();
  const output = await runRepositoryScan(
    { scanId: "local", repositoryId: "00000000-0000-4000-8000-000000000000", ...repo },
    config.engine,
    {
      onProgress: (p) =>
        process.stdout.write(
          `\r${p.phase.padEnd(22)} ${p.filesScanned ?? 0} files, ${p.findings} findings   `,
        ),
    },
  );
  process.stdout.write("\n");
  const outDir = resolve(values.out ?? "scan-output");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "findings.json"), JSON.stringify(output.findings, null, 2));
  writeFileSync(
    join(outDir, "summary.json"),
    JSON.stringify(
      { status: output.status, fatal: output.fatal, summary: output.summary },
      null,
      2,
    ),
  );
  if (output.fatal) console.log(`Stopped: ${output.fatal.message}`);
  const r = output.summary.repository;
  if (r)
    console.log(
      `Code check ${output.status}: ${r.filesScanned} files, ${Object.values(r.dependencies).reduce((a, b) => a + b, 0)} dependencies, ${r.vulnerablePackages} vulnerable, ${r.secrets} possible secrets, ${r.codeIssues + r.workflowIssues} code/workflow issues.`,
    );
  for (const n of output.summary.notes ?? []) console.log(`Note: ${n}`);
  for (const f of [...output.findings].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
  ))
    console.log(`  [${SEVERITY_LABEL[f.severity].padEnd(8)}] ${f.title}  (${f.detector})`);
  console.log(`\nDetails written to ${outDir}`);
  process.exit(output.status === "failed" ? 1 : 0);
}
