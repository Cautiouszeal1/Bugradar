import type { Metadata } from "next";
import Link from "next/link";
import { LuBug } from "react-icons/lu";

import {
  CATEGORIES,
  CATEGORY_LABEL,
  CONFIDENCE_LABEL,
  CONFIDENCES,
  FINDING_STATUSES,
  findingFilterSchema,
  SEVERITIES,
  SEVERITY_LABEL,
  STATUS_LABEL,
} from "@bugradar/shared";

import { FindingsTable } from "@/components/findings/findings-table";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Input, Label, PageHeader, Panel, Select } from "@/components/ui/primitives";
import { FINDINGS_PAGE_SIZE, listFindings, listWebsites } from "@/lib/data";

export const metadata: Metadata = { title: "Bugs & Issues" };
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "" ? undefined : v;
}

export default async function IssuesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const raw = await searchParams;
  const parsed = findingFilterSchema.safeParse({
    website: first(raw.website),
    severity: first(raw.severity),
    status: first(raw.status),
    confidence: first(raw.confidence),
    category: first(raw.category),
    q: first(raw.q),
    page: first(raw.page),
  });
  const filters = parsed.success ? parsed.data : {};
  const [websites, { rows, total }] = await Promise.all([listWebsites(), listFindings(filters)]);
  const page = filters.page ?? 1;
  const pages = Math.max(1, Math.ceil(total / FINDINGS_PAGE_SIZE));
  const filtered = Object.entries(filters).some(
    ([key, value]) => key !== "page" && value !== undefined,
  );

  const pageHref = (n: number) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters))
      if (value !== undefined && key !== "page") params.set(key, String(value));
    if (n > 1) params.set("page", String(n));
    const qs = params.toString();
    return qs ? `/app/issues?${qs}` : "/app/issues";
  };

  return (
    <>
      <PageHeader
        title="Bugs & Issues"
        description="Every finding across your websites. Filters are kept in the address, so you can bookmark a view."
      />
      <Panel className="mb-6 p-5">
        <form
          method="get"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6"
          role="search"
          aria-label="Filter findings"
        >
          <div className="lg:col-span-2">
            <Label htmlFor="q">Search titles</Label>
            <Input
              id="q"
              name="q"
              type="search"
              defaultValue={filters.q}
              maxLength={120}
              className="mt-1.5"
            />
          </div>
          <div>
            <Label htmlFor="f-website">Website</Label>
            <Select
              id="f-website"
              name="website"
              defaultValue={filters.website ?? ""}
              className="mt-1.5"
            >
              <option value="">All websites</option>
              {websites.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="f-status">Status</Label>
            <Select
              id="f-status"
              name="status"
              defaultValue={filters.status ?? "active"}
              className="mt-1.5"
            >
              <option value="active">All unresolved</option>
              {FINDING_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="f-severity">Severity</Label>
            <Select
              id="f-severity"
              name="severity"
              defaultValue={filters.severity ?? ""}
              className="mt-1.5"
            >
              <option value="">Any severity</option>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {SEVERITY_LABEL[s]}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="f-confidence">Confidence</Label>
            <Select
              id="f-confidence"
              name="confidence"
              defaultValue={filters.confidence ?? ""}
              className="mt-1.5"
            >
              <option value="">Any confidence</option>
              {CONFIDENCES.map((c) => (
                <option key={c} value={c}>
                  {CONFIDENCE_LABEL[c]}
                </option>
              ))}
            </Select>
          </div>
          <div className="lg:col-span-2">
            <Label htmlFor="f-category">Category</Label>
            <Select
              id="f-category"
              name="category"
              defaultValue={filters.category ?? ""}
              className="mt-1.5"
            >
              <option value="">Any category</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-end gap-3 lg:col-span-4">
            <button type="submit" className={buttonVariants({ variant: "secondary" })}>
              Apply filters
            </button>
            {filtered ? (
              <Link href="/app/issues" className="text-sm text-signal hover:underline">
                Clear filters
              </Link>
            ) : null}
          </div>
        </form>
        {!parsed.success ? (
          <p className="mt-3 text-sm text-medium">
            Some filters in the address weren&apos;t valid and were ignored.
          </p>
        ) : null}
      </Panel>

      <Panel>
        {total === 0 && !filtered ? (
          <EmptyState icon={<LuBug />} title="No unresolved findings">
            Findings from your scans show up here. Resolved and ignored findings are hidden unless
            you filter for them.
          </EmptyState>
        ) : (
          <>
            <div className="flex items-center justify-between border-b border-line px-5 py-3 text-sm text-muted">
              <span>
                {total} {total === 1 ? "finding" : "findings"}
              </span>
              {pages > 1 ? (
                <span>
                  Page {page} of {pages}
                </span>
              ) : null}
            </div>
            <FindingsTable rows={rows} showWebsite empty="No findings match these filters." />
            {pages > 1 ? (
              <nav
                className="flex items-center justify-between border-t border-line px-5 py-3 text-sm"
                aria-label="Pagination"
              >
                {page > 1 ? (
                  <Link href={pageHref(page - 1)} className="text-signal hover:underline">
                    Previous page
                  </Link>
                ) : (
                  <span />
                )}
                {page < pages ? (
                  <Link href={pageHref(page + 1)} className="text-signal hover:underline">
                    Next page
                  </Link>
                ) : (
                  <span />
                )}
              </nav>
            ) : null}
          </>
        )}
      </Panel>
    </>
  );
}
