// GitHub repository names, the ownership file and URL helpers shared by the
// web app (connecting and verifying repositories) and the scanner.

export const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
export const GITHUB_REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export const REPOSITORY_VERIFICATION = {
  /** Committed at the repository root on the default branch. */
  fileName: "bugradar-verification.txt",
  prefix: "bugradar-repository-verification=",
} as const;

export const repositoryVerificationLine = (token: string) =>
  `${REPOSITORY_VERIFICATION.prefix}${token}`;

/** True when one line of the file is exactly the expected verification line. */
export function fileContainsRepositoryToken(text: string, token: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const expected = repositoryVerificationLine(token);
  return text
    .slice(0, 4_096)
    .split(/\r?\n/)
    .some((line) => line.trim() === expected);
}

/**
 * Accepts "owner/name", "github.com/owner/name", https and SSH clone URLs.
 * Returns null for anything else (other hosts, extra path parts that aren't
 * a browse path, invalid names).
 */
export function parseRepositoryInput(input: string): { owner: string; name: string } | null {
  let value = input.trim();
  const ssh = /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(value);
  if (ssh) value = `${ssh[1]}/${ssh[2]}`;
  else {
    value = value.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "");
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || value.includes("@")) return null;
    // Allow pasted browse URLs such as owner/name/tree/main or owner/name/issues.
    value = value.replace(/[?#].*$/, "");
  }
  const parts = value.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0]!;
  const name = parts[1]!.replace(/\.git$/i, "");
  if (
    !GITHUB_OWNER_PATTERN.test(owner) ||
    !GITHUB_REPO_PATTERN.test(name) ||
    name === "." ||
    name === ".."
  )
    return null;
  return { owner, name };
}

export const githubRepoUrl = (owner: string, name: string) => `https://github.com/${owner}/${name}`;

/** Fills {placeholders}; every value is URL-encoded, so it can't add path segments. */
export function fillUrlTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? encodeURIComponent(values[key]!) : match,
  );
}

export const GITHUB_RAW_URL_TEMPLATE =
  "https://raw.githubusercontent.com/{owner}/{repo}/HEAD/{path}";
