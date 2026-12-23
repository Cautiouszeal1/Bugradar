// Built-in static checks for common risky patterns. These are pattern
// matches, not data-flow analysis, so findings are "likely" and the text says
// what to check. (Semgrep's community rules aren't used: their licence
// doesn't allow use inside a hosted service.)

import type { Severity } from "@bugradar/shared";

export interface CodeRule {
  id: string;
  title: string;
  severity: Severity;
  /** File extensions (with dot) or exact basenames this rule reads. */
  files: RegExp;
  pattern: RegExp;
  /** Only report when the whole file also matches this (e.g. imports). */
  fileMustMatch?: RegExp;
  /** Skip the line when it also matches this (e.g. a sanitizer call). */
  unless?: RegExp;
  why: string;
  fix: string;
  cwe?: string;
}

export interface CodeMatch {
  rule: CodeRule;
  line: number;
  snippet: string;
}

const JS = /\.(?:[cm]?jsx?|tsx?|vue|svelte|astro)$/i;
const PY = /\.py$/i;
const PHP = /\.php$/i;
const GO = /\.go$/i;
const RB = /\.(?:rb|erb)$/i;
const ENVLIKE = /\.(?:[cm]?jsx?|tsx?|vue|svelte|astro|json|ya?ml|toml)$|(?:^|\/)\.env[^/]*$/i;

export const CODE_RULES: CodeRule[] = [
  // --- JavaScript / TypeScript ---
  {
    id: "public-env-secret",
    title: "Secret exposed to the browser through a public environment variable",
    severity: "high",
    files: ENVLIKE,
    pattern:
      /\b(?:NEXT_PUBLIC|VITE|REACT_APP|NUXT_PUBLIC|PUBLIC|EXPO_PUBLIC|GATSBY)_[A-Z0-9_]*(?:SECRET|SERVICE_ROLE|PRIVATE_KEY|PASSWORD)[A-Z0-9_]*\b/,
    why: "Variables with these prefixes are copied into the JavaScript sent to every visitor, so anything secret in them is public.",
    fix: "Rename the variable without the public prefix, read it only in server code, and rotate the value if it was ever deployed.",
    cwe: "CWE-200",
  },
  {
    id: "eval",
    title: "eval() runs a string as code",
    severity: "medium",
    files: JS,
    pattern: /(?<![.\w])eval\s*\(\s*(?!["'`][^"'`]*["'`]\s*\))/,
    why: "If any part of the string can come from a user, they can run their own code in your app.",
    fix: "Replace eval with JSON.parse, a lookup table or a real parser.",
    cwe: "CWE-95",
  },
  {
    id: "new-function",
    title: "new Function() builds code from a string",
    severity: "low",
    files: JS,
    pattern: /\bnew\s+Function\s*\(/,
    why: "Like eval, it runs strings as code.",
    fix: "Avoid building functions from strings; pass functions or data instead.",
    cwe: "CWE-95",
  },
  {
    id: "dangerous-html",
    title: "HTML from a variable is inserted without sanitizing",
    severity: "medium",
    files: JS,
    pattern:
      /dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:\s*(?!["'`])|\.(?:innerHTML|outerHTML)\s*=\s*(?!\s*["'`][^"'`$]*["'`]\s*;?\s*$)[^=]|\binsertAdjacentHTML\s*\(|\bv-html\s*=|\{@html\s/,
    unless: /sanitize|DOMPurify|purify|escape|marked\.parse\([^)]*sanitize/i,
    why: "If the HTML can contain user input, attackers can inject scripts (cross-site scripting).",
    fix: "Render text instead of HTML, or sanitize it first (for example with DOMPurify).",
    cwe: "CWE-79",
  },
  {
    id: "command-injection",
    title: "Shell command built from strings",
    severity: "high",
    files: JS,
    pattern: /\b(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{|[^"'`)\s][^,)]*\+|["'][^"']*["']\s*\+)/,
    fileMustMatch: /child_process|from\s+["']node:child_process["']|shelljs/,
    why: "Values joined into a shell command can add their own commands.",
    fix: "Use execFile/spawn with an argument array and no shell, and validate inputs.",
    cwe: "CWE-78",
  },
  {
    id: "sql-concat",
    title: "SQL query built with string concatenation",
    severity: "high",
    files: JS,
    pattern:
      /\.(?:query|execute|raw|unsafe|\$queryRawUnsafe|\$executeRawUnsafe)\s*\(\s*(?:`[^`]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{|["'][^"']*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^"']*["']\s*\+)/i,
    why: "Values pasted into SQL can change the query (SQL injection).",
    fix: "Use parameterized queries or the query builder's placeholders.",
    cwe: "CWE-89",
  },
  {
    id: "tls-verification-off",
    title: "TLS certificate checking is turned off",
    severity: "medium",
    files: /\.(?:[cm]?jsx?|tsx?|py|go|rb|php)$|(?:^|\/)\.env[^/]*$/i,
    pattern:
      /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0|InsecureSkipVerify\s*:\s*true|\bverify\s*=\s*False\b|CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0)|verify_mode\s*=\s*OpenSSL::SSL::VERIFY_NONE/,
    why: "Without certificate checks, anyone on the network path can impersonate the server and read or change the traffic.",
    fix: "Remove the override; if a private CA is involved, trust that CA explicitly instead.",
    cwe: "CWE-295",
  },
  {
    id: "jwt-none",
    title: "JWT verification accepts the 'none' algorithm",
    severity: "high",
    files: JS,
    pattern: /algorithms\s*:\s*\[[^\]]*["']none["']/i,
    why: "Tokens with alg 'none' carry no signature, so anyone can forge them.",
    fix: "List only the algorithms you sign with, for example ['RS256'] or ['HS256'].",
    cwe: "CWE-347",
  },
  {
    id: "cors-any-origin-credentials",
    title: "CORS reflects any origin while allowing credentials",
    severity: "medium",
    files: JS,
    pattern: /\borigin\s*:\s*(?:true|["']\*["'])/,
    fileMustMatch: /credentials\s*:\s*true/,
    why: "Any website could make authenticated requests to this API with a visitor's cookies and read the responses.",
    fix: "Allow a fixed list of trusted origins when credentials are enabled.",
    cwe: "CWE-942",
  },
  {
    id: "weak-random-secret",
    title: "Math.random() used for a token or secret",
    severity: "low",
    files: JS,
    pattern: /Math\.random\(\)/,
    fileMustMatch: /token|secret|password|nonce|salt|otp|session/i,
    unless: /^(?!.*(?:token|secret|password|nonce|salt|otp|session)).*$/i,
    why: "Math.random() is predictable; values made from it can be guessed.",
    fix: "Use crypto.randomUUID() or crypto.getRandomValues().",
    cwe: "CWE-338",
  },
  // --- Python ---
  {
    id: "py-eval",
    title: "eval()/exec() on a non-literal value",
    severity: "medium",
    files: PY,
    pattern: /(?<![.\w])(?:eval|exec)\s*\(\s*(?!["'][^"']*["']\s*\))/,
    why: "If the value can come from a user, they can run arbitrary Python.",
    fix: "Use ast.literal_eval for data, or explicit parsing.",
    cwe: "CWE-95",
  },
  {
    id: "py-unsafe-deserialization",
    title: "Unsafe deserialization (pickle / yaml.load)",
    severity: "medium",
    files: PY,
    pattern:
      /\b(?:c?[Pp]ickle|dill|shelve)\.loads?\s*\(|\byaml\.load\s*\((?![^)]*Loader\s*=\s*(?:yaml\.)?C?SafeLoader)|\byaml\.unsafe_load\s*\(/,
    why: "Loading pickle or full YAML from untrusted data can run code.",
    fix: "Use json, or yaml.safe_load, for data that crosses a trust boundary.",
    cwe: "CWE-502",
  },
  {
    id: "py-shell",
    title: "Shell command with shell=True or os.system",
    severity: "medium",
    files: PY,
    pattern:
      /subprocess\.\w+\([^)\n]*shell\s*=\s*True|\bos\.(?:system|popen)\s*\(\s*(?:f["']|[^"')][^)]*[+%])/,
    why: "Values in a shell string can add their own commands.",
    fix: "Pass an argument list to subprocess.run without shell=True.",
    cwe: "CWE-78",
  },
  {
    id: "py-sql-format",
    title: "SQL query built with string formatting",
    severity: "high",
    files: PY,
    pattern:
      /\.execute(?:many)?\s*\(\s*(?:f["'][^"']*\b(?:SELECT|INSERT|UPDATE|DELETE)\b|["'][^"']*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^"']*["']\s*(?:%|\+|\.format\())/i,
    why: "Values formatted into SQL can change the query (SQL injection).",
    fix: 'Pass values as parameters: cursor.execute("... WHERE id = %s", (id,)).',
    cwe: "CWE-89",
  },
  {
    id: "py-debug-on",
    title: "Debug mode enabled in code",
    severity: "medium",
    files: PY,
    pattern: /\.run\([^)\n]*debug\s*=\s*True|^DEBUG\s*=\s*True\b/,
    why: "Debug pages expose stack traces and, in Flask/Werkzeug, an interactive console that can run code.",
    fix: "Read debug settings from the environment and keep them off in production.",
    cwe: "CWE-489",
  },
  // --- PHP ---
  {
    id: "php-request-to-sink",
    title: "Request input passed straight to a dangerous function",
    severity: "high",
    files: PHP,
    pattern:
      /\b(?:system|exec|shell_exec|passthru|popen|proc_open|eval|assert|unserialize|include|include_once|require|require_once|mysql_query|mysqli_query|pg_query)\b\s*\(?[^;\n]*\$_(?:GET|POST|REQUEST|COOKIE)\b|->query\s*\([^;\n]*\$_(?:GET|POST|REQUEST|COOKIE)\b/,
    why: "User input reaching a command, query, include or unserialize call can lead to code execution, SQL injection or file inclusion.",
    fix: "Validate the input against an allow-list and use prepared statements / escapeshellarg.",
    cwe: "CWE-20",
  },
  {
    id: "php-echo-request",
    title: "Request input echoed without escaping",
    severity: "medium",
    files: PHP,
    pattern: /\b(?:echo|print)\b[^;\n]*\$_(?:GET|POST|REQUEST|COOKIE)\b/,
    unless: /htmlspecialchars|htmlentities|esc_html|esc_attr|intval|\(int\)/,
    why: "Echoing request values into HTML allows cross-site scripting.",
    fix: "Escape output with htmlspecialchars($value, ENT_QUOTES, 'UTF-8').",
    cwe: "CWE-79",
  },
  // --- Go ---
  {
    id: "go-sql-sprintf",
    title: "SQL query built with fmt.Sprintf",
    severity: "high",
    files: GO,
    pattern: /\.(?:Query|QueryRow|Exec)(?:Context)?\([^)\n]*fmt\.Sprintf\(/,
    why: "Values formatted into SQL can change the query (SQL injection).",
    fix: "Use placeholders ($1 / ?) and pass values as arguments.",
    cwe: "CWE-89",
  },
  // --- Ruby ---
  {
    id: "rb-sql-interpolation",
    title: "SQL fragment built with string interpolation",
    severity: "high",
    files: RB,
    pattern:
      /\.(?:where|having|order|group|joins|find_by_sql|select|pluck|exists\?)\(\s*"[^"\n]*#\{/,
    why: "Interpolated values can change the query (SQL injection).",
    fix: 'Use placeholders: where("name = ?", name) or hash conditions.',
    cwe: "CWE-89",
  },
  {
    id: "rb-shell-interpolation",
    title: "Shell command built with string interpolation",
    severity: "medium",
    files: RB,
    pattern: /`[^`\n]*#\{|\b(?:system|exec|spawn|%x)\s*\(?\s*"[^"\n]*#\{/,
    why: "Interpolated values can add their own shell commands.",
    fix: 'Pass arguments separately: system("cmd", arg1, arg2).',
    cwe: "CWE-78",
  },
];

const COMMENT = /^\s*(?:\/\/|#|\*|\/\*|<!--|--)/;
const TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|e2e|cypress|mocks?|stories)\//i;

export function isTestPath(path: string): boolean {
  return TEST_PATH.test(path) || /\.(?:test|spec|stories)\.[a-z]+$/i.test(path);
}

export function findCodeIssues(path: string, text: string): CodeMatch[] {
  const rules = CODE_RULES.filter(
    (r) => r.files.test(path) && (!r.fileMustMatch || r.fileMustMatch.test(text)),
  );
  if (rules.length === 0) return [];
  const out: CodeMatch[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length && out.length < 40; i++) {
    const line = lines[i]!;
    if (line.length > 1_000 || COMMENT.test(line)) continue;
    for (const rule of rules) {
      if (!rule.pattern.test(line) || rule.unless?.test(line)) continue;
      out.push({ rule, line: i + 1, snippet: line.trim().slice(0, 200) });
    }
  }
  return out;
}

// --- Configuration files ----------------------------------------------------------
export interface ConfigIssue {
  id: string;
  title: string;
  severity: Severity;
  line: number;
  why: string;
  fix: string;
}

const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length;

export function isEnvFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return (
    /^\.env(?:\.[\w-]+)?$/.test(name) &&
    !/\.(?:example|sample|template|dist|defaults?|schema|test|ci)$/i.test(name)
  );
}

export function envFileIssues(text: string): ConfigIssue[] {
  const filled = text
    .split(/\r?\n/)
    .filter((l) => /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*["']?[^\s"'#]/.test(l));
  if (filled.length === 0) return [];
  return [
    {
      id: "env-file-committed",
      title: "Environment file with values is committed",
      severity: "medium",
      line: 1,
      why: `The file sets ${filled.length} variable${filled.length === 1 ? "" : "s"}. Environment files usually hold passwords and API keys, and anything committed stays in the git history.`,
      fix: "Remove the file from the repository, add it to .gitignore, commit a .env.example with empty values instead, and rotate any real secrets it contained.",
    },
  ];
}

export function dockerfileIssues(text: string): ConfigIssue[] {
  const out: ConfigIssue[] = [];
  const users = [...text.matchAll(/^\s*USER\s+(\S+)/gim)];
  const last = users.at(-1);
  if (!last || /^(?:root|0)(?::|$)/.test(last[1]!)) {
    out.push({
      id: "docker-runs-as-root",
      title: "Container runs as root",
      severity: "low",
      line: last ? lineOf(text, last.index!) : 1,
      why: "If the app is compromised, root inside the container makes escaping or damaging the host easier.",
      fix: "Create an unprivileged user and add USER <name> before the CMD/ENTRYPOINT.",
    });
  }
  for (const m of text.matchAll(
    /^\s*(?:ENV|ARG)\s+([A-Za-z_]*(?:PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)[A-Za-z_]*)(?:\s*=\s*|\s+)(?!\$)(\S+)/gim,
  )) {
    out.push({
      id: "docker-secret-in-image",
      title: `Secret-looking value baked into the image (${m[1]})`,
      severity: "medium",
      line: lineOf(text, m.index!),
      why: "ENV and ARG values are stored in the image layers, where anyone who can pull the image can read them.",
      fix: "Pass secrets at runtime (environment or secret mounts with RUN --mount=type=secret), not in the Dockerfile.",
    });
  }
  for (const m of text.matchAll(
    /^\s*RUN\s+.*\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba)?sh\b/gim,
  )) {
    out.push({
      id: "docker-curl-pipe-shell",
      title: "Remote script piped straight into a shell",
      severity: "low",
      line: lineOf(text, m.index!),
      why: "Whatever the server returns at build time runs as root in the image, with no integrity check.",
      fix: "Download the script, verify its checksum or signature, then run it.",
    });
  }
  for (const m of text.matchAll(
    /^\s*FROM\s+(?:--platform=\S+\s+)?([^\s:@]+)(:latest)?(?:\s|$)/gim,
  )) {
    const image = m[1]!;
    if (image === "scratch" || image.startsWith("$") || (m[0].includes(":") && !m[2])) continue;
    if (/@sha256:/.test(m[0])) continue;
    out.push({
      id: "docker-unpinned-base",
      title: `Base image ${image} isn't pinned to a version`,
      severity: "info",
      line: lineOf(text, m.index!),
      why: "Builds pick up whatever 'latest' points to that day, so they can change or break without any code change.",
      fix: `Pin a version tag (for example ${image}:22-alpine) or a digest.`,
    });
  }
  return out;
}

export function composeIssues(text: string): ConfigIssue[] {
  const out: ConfigIssue[] = [];
  for (const m of text.matchAll(/^\s*privileged:\s*true\b/gim))
    out.push({
      id: "compose-privileged",
      title: "Container runs in privileged mode",
      severity: "medium",
      line: lineOf(text, m.index!),
      why: "Privileged containers can access the host's devices and kernel features, so a compromise reaches the host.",
      fix: "Remove privileged: true and grant only the specific capabilities needed (cap_add).",
    });
  for (const m of text.matchAll(/^.*\/var\/run\/docker\.sock.*$/gm))
    out.push({
      id: "compose-docker-socket",
      title: "Docker socket mounted into a container",
      severity: "medium",
      line: lineOf(text, m.index!),
      why: "Access to the Docker socket is equivalent to root on the host.",
      fix: "Avoid mounting the socket; if a tool really needs it, use a socket proxy with a read-only allow-list.",
    });
  return out;
}
