import "server-only";

import {
  fileContainsRepositoryToken,
  fillUrlTemplate,
  GITHUB_RAW_URL_TEMPLATE,
  REPOSITORY_VERIFICATION,
} from "@bugradar/shared";
import { DEFAULT_NETWORK_POLICY, safeFetch } from "@bugradar/shared/server";

import { crawlerUserAgent, describeFetchError } from "@/lib/site-fetch";

export type RepositoryCheck = { ok: true } | { ok: false; error: string };

/**
 * Reads bugradar-verification.txt from the default branch through GitHub's raw
 * file host. Only someone who can push to the repository can put the token
 * there, which is what proves control. Public repositories only: private ones
 * answer 404 without credentials, and BugRadar never asks for GitHub passwords.
 */
export async function checkRepositoryFile(
  owner: string,
  name: string,
  token: string,
): Promise<RepositoryCheck> {
  const url = fillUrlTemplate(GITHUB_RAW_URL_TEMPLATE, {
    owner,
    repo: name,
    path: REPOSITORY_VERIFICATION.fileName,
  });
  try {
    const response = await safeFetch(url, {
      policy: DEFAULT_NETWORK_POLICY,
      userAgent: crawlerUserAgent(),
      maxBytes: 4_096,
      timeoutMs: 8_000,
      // Renamed repositories redirect, but only within GitHub's raw host.
      allowRedirect: (from, to) => to.hostname === from.hostname && to.protocol === "https:",
    });
    if (response.status === 404)
      return {
        ok: false,
        error: `${REPOSITORY_VERIFICATION.fileName} wasn't found at the root of ${owner}/${name} on its default branch. Commit and push it, and check that the repository is public. GitHub can take a few minutes to serve a new file.`,
      };
    if (response.status !== 200)
      return {
        ok: false,
        error: `GitHub answered HTTP ${response.status}. Try again in a few minutes.`,
      };
    if (!fileContainsRepositoryToken(response.body.toString("utf8"), token))
      return {
        ok: false,
        error: `${REPOSITORY_VERIFICATION.fileName} was found, but it doesn't contain this repository's verification line. Copy the line again; GitHub can take a few minutes to serve an updated file.`,
      };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: describeFetchError(error) };
  }
}
