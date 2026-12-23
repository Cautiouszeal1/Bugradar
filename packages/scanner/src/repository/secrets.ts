// Committed-credential detection. Only formats with a distinctive prefix or
// structure are matched, to keep false positives rare. The secret itself is
// never stored or logged: findings keep its type, file, line, a 4-character
// prefix and its length. BugRadar never tries a found key against its service.

import type { Severity } from "@bugradar/shared";

export interface SecretMatch {
  type: string;
  label: string;
  severity: Severity;
  line: number;
  /** e.g. "AKIA… (20 characters)" */
  preview: string;
  /** Used only to build a stable fingerprint; never stored. */
  value: string;
  advice: string;
}

interface SecretRule {
  type: string;
  label: string;
  severity: Severity;
  pattern: RegExp;
  advice: string;
  /** Extra check on the match (e.g. decode a JWT). */
  accept?: (value: string) => boolean;
}

const ROTATE =
  "Revoke or rotate it now, then remove it from the code and the git history (for example with git filter-repo), and load it from an environment variable or secret manager instead.";

const RULES: SecretRule[] = [
  {
    type: "private-key",
    label: "Private key",
    severity: "high",
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g,
    advice: `Treat the key as compromised: issue a new one. ${ROTATE}`,
  },
  {
    type: "aws-access-key",
    label: "AWS access key ID",
    severity: "high",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    advice: `Deactivate the key in AWS IAM. ${ROTATE}`,
  },
  {
    type: "github-token",
    label: "GitHub token",
    severity: "high",
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{60,255})\b/g,
    advice: `Revoke the token in GitHub settings. ${ROTATE}`,
  },
  {
    type: "gitlab-token",
    label: "GitLab access token",
    severity: "high",
    pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
    advice: ROTATE,
  },
  {
    type: "slack-token",
    label: "Slack token",
    severity: "high",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,72}\b/g,
    advice: ROTATE,
  },
  {
    type: "slack-webhook",
    label: "Slack incoming webhook URL",
    severity: "medium",
    pattern: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,}/g,
    advice: `Anyone with the URL can post to the channel. ${ROTATE}`,
  },
  {
    type: "stripe-live-key",
    label: "Stripe live secret key",
    severity: "critical",
    pattern: /\b[rs]k_live_[A-Za-z0-9]{20,99}\b/g,
    advice: `Roll the key in the Stripe dashboard. ${ROTATE}`,
  },
  {
    type: "openai-key",
    label: "OpenAI API key",
    severity: "high",
    pattern:
      /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}\b|\bsk-proj-[A-Za-z0-9_-]{60,}\b/g,
    advice: ROTATE,
  },
  {
    type: "anthropic-key",
    label: "Anthropic API key",
    severity: "high",
    pattern: /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{80,}\b/g,
    advice: ROTATE,
  },
  {
    type: "npm-token",
    label: "npm access token",
    severity: "high",
    pattern: /\bnpm_[A-Za-z0-9]{36}\b/g,
    advice: ROTATE,
  },
  {
    type: "npmrc-auth-token",
    label: "npm registry auth token in .npmrc",
    severity: "high",
    pattern: /:_authToken=(?!\$\{)[A-Za-z0-9._~+\/=-]{16,}/g,
    advice: `Use _authToken=\${NPM_TOKEN} and set the variable in CI. ${ROTATE}`,
  },
  {
    type: "sendgrid-key",
    label: "SendGrid API key",
    severity: "high",
    pattern: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g,
    advice: ROTATE,
  },
  {
    type: "google-api-key",
    label: "Google API key",
    severity: "medium",
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    advice:
      "Browser keys (Maps, Firebase) are public by design, so make sure this one is restricted to your domains and APIs in Google Cloud; rotate it if it isn't meant to be public.",
  },
  {
    type: "supabase-service-role",
    label: "Supabase service-role key",
    severity: "critical",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g,
    accept: (value) => {
      try {
        const payload = JSON.parse(
          Buffer.from(value.split(".")[1]!, "base64url").toString("utf8"),
        ) as { role?: string };
        return payload.role === "service_role";
      } catch {
        return false;
      }
    },
    advice: `This key bypasses Row Level Security. Rotate the project's JWT secret / API keys in Supabase. ${ROTATE}`,
  },
  {
    type: "database-url",
    label: "Database connection string with a password",
    severity: "high",
    pattern:
      /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqps?):\/\/[^\s:@\/'"`]+:[^\s@\/'"`]{3,}@[^\s\/'"`]+/g,
    accept: (value) =>
      !/:\/\/[^:]*:(?:\$\{|<|\{|%|password|pass|secret|changeme|postgres|root|example|xxx)/i.test(
        value,
      ) && !/@(?:localhost|127\.0\.0\.1|db|postgres|mysql|redis|mongo|host)(?::|\/|$)/i.test(value),
    advice: `Change the database password. ${ROTATE}`,
  },
];

const PLACEHOLDER =
  /EXAMPLE|example|XXXXXXXX|xxxxxxxx|placeholder|dummy|0000000000|your[-_]?(?:key|token|secret)/;

export function findSecrets(text: string): SecretMatch[] {
  const out: SecretMatch[] = [];
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rule.pattern.exec(text)) !== null && out.length < 50) {
      const value = match[0];
      if (PLACEHOLDER.test(value) || (rule.accept && !rule.accept(value))) continue;
      // Skip values sitting next to an obvious placeholder marker on the same line.
      const lineStart = text.lastIndexOf("\n", match.index) + 1;
      const lineEnd = text.indexOf("\n", match.index);
      const lineText = text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
      if (/\b(fake|dummy|example|redacted|placeholder)\b/i.test(lineText)) continue;
      let line = 1;
      for (let i = text.indexOf("\n"); i !== -1 && i < match.index; i = text.indexOf("\n", i + 1))
        line += 1;
      out.push({
        type: rule.type,
        label: rule.label,
        severity: rule.severity,
        line,
        preview:
          rule.type === "private-key"
            ? "-----BEGIN … PRIVATE KEY-----"
            : `${value.slice(0, 4)}… (${value.length} characters)`,
        value,
        advice: rule.advice,
      });
    }
  }
  return out;
}
