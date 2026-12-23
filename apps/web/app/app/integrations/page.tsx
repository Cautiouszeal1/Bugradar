import type { Metadata } from "next";
import type { ReactNode } from "react";
import { LuGitBranch, LuMail, LuMessageSquare, LuSquareTerminal } from "react-icons/lu";

import { PageHeader, Panel } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Integrations" };

const PLANNED: Array<{ icon: ReactNode; name: string; body: string }> = [
  {
    icon: <LuGitBranch />,
    name: "GitHub",
    body: "Open issues from findings and check repository dependencies, through a GitHub App you install. BugRadar will never ask for your GitHub password.",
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
        description="None of these are available yet. They're listed so you know what's planned."
      />
      <div className="grid gap-4 md:grid-cols-2">
        {PLANNED.map((item) => (
          <Panel key={item.name} className="flex gap-4 p-5">
            <span aria-hidden className="mt-0.5 text-faint [&_svg]:size-5">
              {item.icon}
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-semibold text-text">{item.name}</h2>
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
