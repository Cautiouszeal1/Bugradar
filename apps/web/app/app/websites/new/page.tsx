import type { Metadata } from "next";

import { AddWebsiteForm } from "@/components/forms/website-forms";
import { PageHeader, Panel } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Add website" };

export default function NewWebsitePage() {
  return (
    <>
      <PageHeader
        title="Add a website"
        description="Register a domain you own or are authorized to test. Next, you'll verify that you control it."
      />
      <Panel className="max-w-xl p-6">
        <AddWebsiteForm />
      </Panel>
    </>
  );
}
