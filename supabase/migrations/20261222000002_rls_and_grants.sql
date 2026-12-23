-- Row Level Security and explicit grants.
--
-- Supabase no longer exposes new public tables to the Data API automatically
-- (enforced for all projects since 2026-10-30), so every table that the app
-- reads through supabase-js is granted explicitly here, and nothing else is.
-- Users get the narrowest privileges that work: most writes go through the
-- SECURITY DEFINER functions in the next migration.

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere (tables without policies are inaccessible to users)
-- ---------------------------------------------------------------------------
alter table public.plan_limits enable row level security;
alter table public.profiles enable row level security;
alter table public.websites enable row level security;
alter table public.domain_verifications enable row level security;
alter table public.scans enable row level security;
alter table public.scan_jobs enable row level security;
alter table public.discovered_pages enable row level security;
alter table public.findings enable row level security;
alter table public.finding_evidence enable row level security;
alter table public.finding_events enable row level security;
alter table public.issue_comments enable row level security;
alter table public.developer_contacts enable row level security;
alter table public.reports enable row level security;
alter table public.notifications enable row level security;
alter table public.integrations enable row level security;
alter table public.scan_schedules enable row level security;
alter table public.audit_logs enable row level security;
alter table public.rate_limit_events enable row level security;
alter table public.abuse_reports enable row level security;

-- ---------------------------------------------------------------------------
-- Grants: start from nothing, then add exactly what the app needs
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on public.plan_limits to authenticated;

grant select on public.profiles to authenticated;
grant update (display_name, notification_prefs) on public.profiles to authenticated;

grant select, delete on public.websites to authenticated;
grant insert (user_id, name, origin, hostname) on public.websites to authenticated;
grant update (name, respect_robots, max_pages) on public.websites to authenticated;

grant select on public.domain_verifications to authenticated;
grant select on public.scans to authenticated;
grant select on public.discovered_pages to authenticated;
grant select on public.findings to authenticated;
grant select on public.finding_evidence to authenticated;
grant select on public.finding_events to authenticated;

grant select, delete on public.issue_comments to authenticated;
grant insert (user_id, finding_id, body) on public.issue_comments to authenticated;

grant select, delete on public.developer_contacts to authenticated;

grant select, delete on public.reports to authenticated;
grant insert (user_id, website_id, scan_id, kind, title, finding_ids, include_resolved, contact_id,
  body_markdown, delivery_status) on public.reports to authenticated;
grant update (title, body_markdown, contact_id) on public.reports to authenticated;

grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

grant select on public.integrations to authenticated;
grant select on public.scan_schedules to authenticated;
grant select on public.audit_logs to authenticated;

-- scan_jobs, rate_limit_events and abuse_reports: no user access at all.

-- The worker and trusted server code use the secret key (service_role).
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ---------------------------------------------------------------------------
-- Policies (authenticated users see and change only their own rows)
-- ---------------------------------------------------------------------------
create policy plan_limits_read on public.plan_limits
  for select to authenticated using (true);

create policy profiles_select_own on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy websites_select_own on public.websites
  for select to authenticated using (user_id = (select auth.uid()));
create policy websites_insert_own on public.websites
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy websites_update_own on public.websites
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy websites_delete_own on public.websites
  for delete to authenticated using (user_id = (select auth.uid()));

create policy domain_verifications_select_own on public.domain_verifications
  for select to authenticated using (user_id = (select auth.uid()));

create policy scans_select_own on public.scans
  for select to authenticated using (user_id = (select auth.uid()));

create policy discovered_pages_select_own on public.discovered_pages
  for select to authenticated using (user_id = (select auth.uid()));

create policy findings_select_own on public.findings
  for select to authenticated using (user_id = (select auth.uid()));

create policy finding_evidence_select_own on public.finding_evidence
  for select to authenticated using (user_id = (select auth.uid()));

create policy finding_events_select_own on public.finding_events
  for select to authenticated using (user_id = (select auth.uid()));

create policy issue_comments_select_own on public.issue_comments
  for select to authenticated using (user_id = (select auth.uid()));
create policy issue_comments_insert_own on public.issue_comments
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.findings f
      where f.id = finding_id and f.user_id = (select auth.uid())
    )
  );
create policy issue_comments_delete_own on public.issue_comments
  for delete to authenticated using (user_id = (select auth.uid()));

create policy developer_contacts_select_own on public.developer_contacts
  for select to authenticated using (user_id = (select auth.uid()));
create policy developer_contacts_delete_own on public.developer_contacts
  for delete to authenticated using (user_id = (select auth.uid()));

create policy reports_select_own on public.reports
  for select to authenticated using (user_id = (select auth.uid()));
create policy reports_insert_own on public.reports
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.websites w where w.id = website_id and w.user_id = (select auth.uid()))
    and (scan_id is null or exists (
      select 1 from public.scans s where s.id = scan_id and s.user_id = (select auth.uid()) and s.website_id = reports.website_id))
    and (contact_id is null or exists (
      select 1 from public.developer_contacts c where c.id = contact_id and c.user_id = (select auth.uid())))
    and not exists (
      select 1 from unnest(finding_ids) as fid
      where not exists (
        select 1 from public.findings f
        where f.id = fid and f.user_id = (select auth.uid()) and f.website_id = reports.website_id))
    and (delivery_status is null or delivery_status = 'draft')
  );
-- Disclosure drafts are editable only while they are drafts.
create policy reports_update_own on public.reports
  for update to authenticated
  using (user_id = (select auth.uid()) and (kind = 'export' or delivery_status = 'draft'))
  with check (
    user_id = (select auth.uid())
    and (contact_id is null or exists (
      select 1 from public.developer_contacts c where c.id = contact_id and c.user_id = (select auth.uid())))
  );
create policy reports_delete_own on public.reports
  for delete to authenticated using (user_id = (select auth.uid()));

create policy notifications_select_own on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_update_own on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy integrations_select_own on public.integrations
  for select to authenticated using (user_id = (select auth.uid()));

create policy scan_schedules_select_own on public.scan_schedules
  for select to authenticated using (user_id = (select auth.uid()));

create policy audit_logs_select_own on public.audit_logs
  for select to authenticated using (user_id = (select auth.uid()));
