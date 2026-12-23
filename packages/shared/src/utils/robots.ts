// robots.txt parsing and matching following RFC 9309: groups by user-agent,
// longest matching rule wins, Allow wins a tie, "*" and "$" wildcards.

export interface RobotsRule {
  allow: boolean;
  pattern: string;
}

export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

export interface Robots {
  groups: RobotsGroup[];
  sitemaps: string[];
}

export const ALLOW_ALL_ROBOTS: Robots = Object.freeze({ groups: [], sitemaps: [] }) as Robots;
export const DISALLOW_ALL_ROBOTS: Robots = Object.freeze({
  groups: [{ agents: ["*"], rules: [{ allow: false, pattern: "/" }] }],
  sitemaps: [],
}) as Robots;

const MAX_ROBOTS_BYTES = 512_000;

export function parseRobotsTxt(text: string): Robots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let previousWasAgent = false;

  for (const rawLine of text.slice(0, MAX_ROBOTS_BYTES).split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (!current || !previousWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      previousWasAgent = true;
      continue;
    }
    previousWasAgent = false;
    if (field === "sitemap") {
      sitemaps.push(value);
    } else if ((field === "allow" || field === "disallow") && current) {
      if (field === "disallow" && value === "") continue; // empty Disallow allows everything
      current.rules.push({ allow: field === "allow", pattern: value });
    }
  }
  return { groups, sitemaps };
}

function escapeRegex(value: string): string {
  return value.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const regex = `^${body.split("*").map(escapeRegex).join(".*")}${anchored ? "$" : ""}`;
  return new RegExp(regex).test(path);
}

/** Is `pathWithQuery` (e.g. "/blog?page=2") allowed for the crawler token? */
export function isPathAllowed(
  robots: Robots,
  crawlerToken: string,
  pathWithQuery: string,
): boolean {
  if (pathWithQuery === "/robots.txt") return true;
  const token = crawlerToken.toLowerCase();
  let groups = robots.groups.filter((g) =>
    g.agents.some((agent) => agent !== "*" && agent.split("/")[0] === token),
  );
  if (groups.length === 0) groups = robots.groups.filter((g) => g.agents.includes("*"));
  if (groups.length === 0) return true;

  let best: RobotsRule | null = null;
  for (const rule of groups.flatMap((g) => g.rules)) {
    if (!rule.pattern || !matches(rule.pattern, pathWithQuery)) continue;
    if (
      best === null ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow && !best.allow)
    ) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}
