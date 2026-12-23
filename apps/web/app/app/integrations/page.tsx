import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { LuGitBranch, LuGithub, LuMail, LuMessageSquare, LuSquareTerminal } from "react-icons/lu";

import { PageHeader, Panel } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Integrations" };

const PLANNED: Array<{ icon: ReactNode; name: string; body: string }> = [
  {
    icon: <LuGitBranch />,
    name: "GitHub App",
    body: "Check private repositories and open GitHub issues from findings, through an app you install. BugRadar will never ask for your GitHub password.",
  },
  {
    icon: <LuMail />,
    name: "Email delivery",
    body: "Send approved report drafts from BugRadar through a provider you configure. Until then, drafts are sent from your own email app.",
  },
  { icon: <LuMessageSquare />, name: "Slack", body: "Post scan results to a channel." },
  {
    icon: <LuSquareTerminal />,
    name: "Jira and Linear",
    body: "Turn findings into tickets in your tracker.",
  },
];

export default function IntegrationsPage() {
  return (
    <>
      <PageHeader
        title="Integrations"
        description="What connects to BugRadar today, and what's planned."
      />
      <h2 className="mb-3 text-sm font-semibold text-text">Available now</h2>
      <Panel className="mb-8 flex gap-4 p-5">
        <span aria-hidden className="mt-0.5 text-signal [&_svg]:size-5">
          <LuGithub />
        </span>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-text">Public GitHub repositories</h3>
            <span className="rounded-md bg-resolved/12 px-2 py-0.5 text-xs font-semibold text-resolved">
              Available now
            </span>
          </div>
          <p className="mt-1 text-sm text-muted">
            Connect a repository on a website&apos;s page and prove you can push to it by committing
            one file. Code checks then look for dependencies with known vulnerabilities, committed
            keys, risky code and unsafe GitHub Actions, and SECURITY.md is used for contact
            discovery. No GitHub password or token is needed.
          </p>
          <p className="mt-2 text-sm">
            <Link href="/app/websites" className="text-signal hover:underline">
              Go to your websites
            </Link>
          </p>
        </div>
      </Panel>
      <h2 className="mb-3 text-sm font-semibold text-text">Planned</h2>
      <div className="grid gap-4 md:grid-cols-2">
        {PLANNED.map((item) => (
          <Panel key={item.name} className="flex gap-4 p-5">
            <span aria-hidden className="mt-0.5 text-faint [&_svg]:size-5">
              {item.icon}
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold text-text">{item.name}</h3>
                <span className="rounded-md bg-ink-700 px-2 py-0.5 text-xs font-semibold text-muted">
                  Coming later
                </span>
              </div>
              <p className="mt-1 text-sm text-muted">{item.body}</p>
            </div>
          </Panel>
        ))}
      </div>
    </>
  );
}
