// GitHub Actions workflow checks for the patterns GitHub's own security
// guidance warns about: untrusted pull-request code running with secrets,
// script injection through event fields, broad token permissions and
// third-party actions that aren't pinned to a commit.

import type { Severity } from "@bugradar/shared";

export interface WorkflowIssue {
  id: string;
  title: string;
  severity: Severity;
  line: number;
  snippet: string;
  why: string;
  fix: string;
}

export const isWorkflowFile = (path: string) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(path);

// Event fields an outside contributor controls.
const UNTRUSTED =
  /\$\{\{\s*github\.(?:event\.(?:issue\.title|issue\.body|pull_request\.title|pull_request\.body|comment\.body|review\.body|review_comment\.body|pages\.[^}]*\.page_name|commits\.[^}]*\.(?:message|author\.(?:email|name))|head_commit\.(?:message|author\.(?:email|name))|pull_request\.head\.(?:ref|label)|pull_request\.head\.repo\.default_branch|discussion\.(?:title|body)|workflow_run\.head_branch)|head_ref)\s*\}\}/;

export function workflowIssues(text: string): WorkflowIssue[] {
  const out: WorkflowIssue[] = [];
  const lines = text.split(/\r?\n/);

  // 1. Script injection: untrusted expressions inside run: blocks.
  let runIndent = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const indent = line.search(/\S/);
    const runStart = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(line);
    if (runStart) {
      runIndent = runStart[1]!.length;
      const inline = runStart[2]!;
      if (inline && !/^[|>][+-]?\s*$/.test(inline) && UNTRUSTED.test(inline))
        out.push(injection(i, line));
      continue;
    }
    if (runIndent >= 0) {
      if (line.trim() === "" || indent > runIndent) {
        if (UNTRUSTED.test(line)) out.push(injection(i, line));
        continue;
      }
      runIndent = -1;
    }
  }

  // 2. pull_request_target that checks out the pull request's code.
  if (/\bpull_request_target\b/.test(text)) {
    const index = lines.findIndex((l) =>
      /ref:\s*\$\{\{\s*github\.(?:event\.pull_request\.head\.(?:sha|ref)|head_ref)\s*\}\}|refs\/pull\/\$\{\{/.test(
        l,
      ),
    );
    if (index !== -1)
      out.push({
        id: "pull-request-target-checkout",
        title: "pull_request_target workflow checks out untrusted pull-request code",
        severity: "high",
        line: index + 1,
        snippet: lines[index]!.trim().slice(0, 200),
        why: "pull_request_target runs with the repository's secrets and a write token. Checking out and building the pull request's code lets anyone who opens a pull request run code with those secrets.",
        fix: "Use the pull_request event for building contributed code, or split the work so the privileged job never runs code from the pull request.",
      });
  }

  // 3. Token permissions.
  const writeAll = lines.findIndex((l) => /^\s*permissions:\s*write-all\s*$/.test(l));
  if (writeAll !== -1)
    out.push({
      id: "permissions-write-all",
      title: "Workflow token has write access to everything",
      severity: "low",
      line: writeAll + 1,
      snippet: lines[writeAll]!.trim(),
      why: "If any step is compromised, the token can push code, change releases and edit issues.",
      fix: "Set permissions: contents: read at the top and grant specific write scopes only to jobs that need them.",
    });

  // 4. Third-party actions not pinned to a full commit SHA (one finding per file).
  const unpinned: Array<{ line: number; uses: string }> = [];
  lines.forEach((l, i) => {
    const m = /^\s*(?:-\s+)?uses:\s*["']?([\w.-]+\/[\w./-]+)@([\w./-]+)["']?/.exec(l);
    if (!m || /^(?:actions|github)\//.test(m[1]!) || /^[0-9a-f]{40}$/.test(m[2]!)) return;
    unpinned.push({ line: i + 1, uses: `${m[1]}@${m[2]}` });
  });
  if (unpinned.length > 0)
    out.push({
      id: "unpinned-third-party-action",
      title: `${unpinned.length} third-party action${unpinned.length === 1 ? "" : "s"} pinned to a tag, not a commit`,
      severity: "info",
      line: unpinned[0]!.line,
      snippet: unpinned
        .slice(0, 5)
        .map((u) => u.uses)
        .join(", "),
      why: "A tag can be moved to different code at any time; if the action's repository is compromised, your workflow runs the new code with your secrets.",
      fix: "Pin each third-party action to a full commit SHA (keep the version in a comment) and let Dependabot update it.",
    });
  return out;
}

function injection(index: number, line: string): WorkflowIssue {
  return {
    id: "script-injection",
    title: "Untrusted event data is pasted into a shell script",
    severity: "high",
    line: index + 1,
    snippet: line.trim().slice(0, 200),
    why: "Titles, bodies, branch names and commit messages are written by whoever opens the issue or pull request. Inside run:, ${{ }} is substituted before the shell runs, so crafted text can execute commands with the workflow's token and secrets.",
    fix: 'Pass the value through an environment variable (env: TITLE: ${{ github.event.issue.title }}) and use "$TITLE" in the script.',
  };
}
