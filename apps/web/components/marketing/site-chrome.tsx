import Link from "next/link";
import { LuMenu } from "react-icons/lu";

import { Logo } from "@/components/brand/logo";
import { ButtonLink } from "@/components/ui/button";

const NAV = [
  { href: "/features", label: "Features" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Docs" },
  { href: "/security", label: "Security" },
];

export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-ink-950/85 backdrop-blur supports-[backdrop-filter]:bg-ink-950/70">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5">
        <Link href="/" aria-label="BugRadar home" className="shrink-0">
          <Logo />
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-md px-3 py-2 text-sm text-muted hover:bg-ink-850 hover:text-text"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto hidden items-center gap-2 md:flex">
          {signedIn ? (
            <ButtonLink href="/app" size="sm">
              Open dashboard
            </ButtonLink>
          ) : (
            <>
              <ButtonLink href="/login" variant="ghost" size="sm">
                Log in
              </ButtonLink>
              <ButtonLink href="/signup" size="sm">
                Start a Free Scan
              </ButtonLink>
            </>
          )}
        </div>
        {/* No-JS mobile menu */}
        <details className="group relative ml-auto md:hidden">
          <summary className="grid size-10 cursor-pointer list-none place-items-center rounded-md border border-line text-muted [&::-webkit-details-marker]:hidden">
            <LuMenu aria-hidden className="size-5" />
            <span className="sr-only">Menu</span>
          </summary>
          <div className="absolute right-0 mt-2 w-60 rounded-[var(--radius-control)] border border-line bg-ink-900 p-2 shadow-2xl shadow-black/40">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="block rounded-md px-3 py-2.5 text-sm text-text hover:bg-ink-800"
              >
                {item.label}
              </Link>
            ))}
            <div className="mt-2 grid gap-2 border-t border-line pt-2">
              {signedIn ? (
                <ButtonLink href="/app" size="sm">
                  Open dashboard
                </ButtonLink>
              ) : (
                <>
                  <ButtonLink href="/login" variant="secondary" size="sm">
                    Log in
                  </ButtonLink>
                  <ButtonLink href="/signup" size="sm">
                    Start a Free Scan
                  </ButtonLink>
                </>
              )}
            </div>
          </div>
        </details>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-line">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-12 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-3">
          <Logo />
          <p className="max-w-xs text-sm text-muted">
            Automated website quality checks with evidence. Not a replacement for a professional
            penetration test.
          </p>
        </div>
        <FooterColumn
          title="Product"
          links={[
            ["/features", "Features"],
            ["/how-it-works", "How it works"],
            ["/pricing", "Pricing"],
            ["/docs", "Documentation"],
          ]}
        />
        <FooterColumn
          title="Trust"
          links={[
            ["/security", "Security"],
            ["/security#disclosure", "Responsible disclosure"],
            ["/docs#crawler", "About the crawler"],
            ["/contact#abuse", "Report abuse"],
          ]}
        />
        <FooterColumn
          title="Account"
          links={[
            ["/signup", "Create an account"],
            ["/login", "Log in"],
            ["/contact", "Contact"],
          ]}
        />
      </div>
      <div className="border-t border-line/60">
        <p className="mx-auto max-w-6xl px-5 py-5 text-xs text-faint">
          BugRadar private beta. Scan only websites you own or are authorized to test.
        </p>
      </div>
    </footer>
  );
}

function FooterColumn({ title, links }: { title: string; links: Array<[string, string]> }) {
  return (
    <div>
      <h2 className="text-sm font-semibold text-text">{title}</h2>
      <ul className="mt-3 space-y-2">
        {links.map(([href, label]) => (
          <li key={href}>
            <Link href={href} className="text-sm text-muted hover:text-text">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
