import { SiteFooter, SiteHeader } from "@/components/marketing/site-chrome";
import { getUser } from "@/lib/auth";

export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  const user = await getUser();
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-signal-strong focus:px-3 focus:py-2 focus:text-ink-950"
      >
        Skip to content
      </a>
      <SiteHeader signedIn={Boolean(user)} />
      <main id="main" className="overflow-x-clip">
        {children}
      </main>
      <SiteFooter />
    </>
  );
}
