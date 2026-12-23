import type { Metadata } from "next";
import { LuGlobe, LuMail } from "react-icons/lu";

import type { ContactType } from "@bugradar/shared";

import { ContactStateBadge } from "@/components/findings/badges";
import { DeleteContactForm, DiscoverContactsForm } from "@/components/forms/contact-forms";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { listContacts, listWebsites } from "@/lib/data";
import { timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Developer Contacts" };
export const dynamic = "force-dynamic";

const TYPE_LABEL: Record<ContactType, string> = {
  security_txt_contact: "security.txt contact",
  security_policy: "Disclosure policy",
  contact_page: "Contact page",
  support_page: "Support page",
  repository_security_policy: "Repository security policy",
};

export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<{ website?: string }>;
}) {
  const [{ website: websiteParam }, websites, contacts] = await Promise.all([
    searchParams,
    listWebsites(),
    listContacts(),
  ]);
  const byWebsite = websites
    .map((w) => ({ website: w, contacts: contacts.filter((c) => c.website_id === w.id) }))
    .filter((g) => g.contacts.length > 0);

  return (
    <>
      <PageHeader
        title="Developer Contacts"
        description="Contacts a website publishes for bug and security reports, found without guessing."
      />
      {websites.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<LuGlobe />}
            title="Add a website first"
            action={<ButtonLink href="/app/websites/new">Add website</ButtonLink>}
          >
            Contact discovery runs against websites you&apos;ve registered.
          </EmptyState>
        </Panel>
      ) : (
        <>
          <div className="mb-6 grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start *:min-w-0">
            <Panel className="p-5">
              <DiscoverContactsForm
                websites={websites}
                defaultWebsiteId={
                  websites.some((w) => w.id === websiteParam) ? websiteParam : undefined
                }
              />
            </Panel>
            <Panel className="p-5 text-sm text-muted">
              <p className="font-semibold text-text">Where contacts come from</p>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                <li>The site&apos;s security.txt file (RFC 9116)</li>
                <li>Contact, support and disclosure pages linked from its homepage</li>
                <li>Role addresses such as support@ published on those pages</li>
                <li>SECURITY.md in repositories you&apos;ve connected and verified</li>
              </ul>
              <p className="mt-3">
                BugRadar never guesses addresses and doesn&apos;t collect personal details.
              </p>
            </Panel>
          </div>

          {byWebsite.length === 0 ? (
            <Panel>
              <EmptyState icon={<LuMail />} title="No contacts yet">
                Run discovery for a website. Only contacts the site publishes itself are saved.
              </EmptyState>
            </Panel>
          ) : (
            <div className="space-y-6">
              {byWebsite.map(({ website, contacts: list }) => (
                <Panel key={website.id}>
                  <PanelHeader
                    title={website.name}
                    description={<span className="font-mono">{website.origin}</span>}
                  />
                  <div className="relative overflow-x-auto">
                    <table className="w-full min-w-[44rem] table-fixed text-left text-sm">
                      <thead className="border-b border-line text-faint">
                        <tr>
                          <th scope="col" className="px-5 py-2.5 font-semibold">
                            Contact
                          </th>
                          <th scope="col" className="w-48 px-3 py-2.5 font-semibold">
                            Type
                          </th>
                          <th scope="col" className="w-32 px-3 py-2.5 font-semibold">
                            State
                          </th>
                          <th scope="col" className="w-32 px-3 py-2.5 font-semibold">
                            Found
                          </th>
                          <th scope="col" className="w-16 px-5 py-2.5">
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {list.map((c) => (
                          <tr key={c.id}>
                            <td className="px-5 py-3">
                              {c.value_kind === "url" ? (
                                <a
                                  href={c.value}
                                  target="_blank"
                                  rel="noopener noreferrer nofollow"
                                  className="block truncate font-mono text-xs text-signal hover:underline"
                                >
                                  {c.value}
                                </a>
                              ) : (
                                <span className="block truncate font-mono text-xs text-text">
                                  {c.value}
                                </span>
                              )}
                              {c.intended_for_security ? (
                                <span className="mt-1 inline-block text-xs text-resolved">
                                  Published for security reports
                                </span>
                              ) : (
                                <span className="mt-1 inline-block text-xs text-faint">
                                  General contact: not for security details
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-muted">{TYPE_LABEL[c.contact_type]}</td>
                            <td className="px-3 py-3">
                              <ContactStateBadge state={c.verification_state} />
                            </td>
                            <td className="px-3 py-3 text-muted">
                              <a
                                href={c.source_url}
                                target="_blank"
                                rel="noopener noreferrer nofollow"
                                className="hover:text-signal"
                                title={c.source_url}
                              >
                                {timeAgo(c.discovered_at)}
                              </a>
                            </td>
                            <td className="px-5 py-3 text-right">
                              <DeleteContactForm contactId={c.id} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Panel>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}
