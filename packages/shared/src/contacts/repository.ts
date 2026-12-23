// Security contacts published in a repository's SECURITY.md (GitHub's
// security-policy file). Only repositories the user proved they control are
// read, and only the policy file itself. Node-only (uses safeFetch).

import { type NetworkPolicy, safeFetch } from "../net/safe-fetch";
import { fillUrlTemplate, GITHUB_RAW_URL_TEMPLATE } from "../utils/repository";
import type { DiscoveredContact, DiscoveryResult } from "./discover";

const POLICY_PATHS = ["SECURITY.md", ".github/SECURITY.md", "docs/SECURITY.md"];
const EMAIL = /(?<![\w.+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}(?![\w-])/g;

export interface RepositoryContactOptions {
  policy: NetworkPolicy;
  userAgent?: string;
  rawUrlTemplate?: string;
}

export async function discoverRepositoryContacts(
  repositories: ReadonlyArray<{ owner: string; name: string }>,
  options: RepositoryContactOptions,
): Promise<DiscoveryResult> {
  const contacts: DiscoveredContact[] = [];
  const notes: string[] = [];
  for (const repo of repositories.slice(0, 5)) {
    const full = `${repo.owner}/${repo.name}`;
    let found = false;
    for (const path of POLICY_PATHS) {
      const url = fillUrlTemplate(options.rawUrlTemplate ?? GITHUB_RAW_URL_TEMPLATE, {
        owner: repo.owner,
        repo: repo.name,
        path,
      }).replace(/%2F/g, "/");
      try {
        const response = await safeFetch(url, {
          policy: options.policy,
          maxBytes: 65_536,
          maxRedirects: 0,
          timeoutMs: 8_000,
          ...(options.userAgent ? { userAgent: options.userAgent } : {}),
        });
        if (response.status !== 200) continue;
        found = true;
        const pageUrl = `https://github.com/${repo.owner}/${repo.name}/blob/HEAD/${path}`;
        contacts.push({
          contactType: "repository_security_policy",
          valueKind: "url",
          value: pageUrl,
          sourceUrl: pageUrl,
          verificationState: "valid",
          intendedForSecurity: true,
          details: { repository: full, path },
        });
        const text = response.body.toString("utf8");
        const emails = [...new Set((text.match(EMAIL) ?? []).map((e) => e.toLowerCase()))]
          .filter(
            (e) => !/\.(png|jpe?g|gif|svg|webp)$/.test(e) && !/example\.(com|org|net)$/.test(e),
          )
          .slice(0, 3);
        for (const email of emails)
          contacts.push({
            contactType: "repository_security_policy",
            valueKind: "email",
            value: email,
            sourceUrl: pageUrl,
            verificationState: "valid",
            intendedForSecurity: true,
            details: { repository: full, path },
          });
        break;
      } catch {
        // Network trouble on one path: try the next one.
      }
    }
    if (!found)
      notes.push(
        `${full} has no SECURITY.md (checked the root, .github/ and docs/ on the default branch).`,
      );
  }
  return { contacts, notes };
}
