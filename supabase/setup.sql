-- BugRadar: complete database setup (all migrations in order). Paste into Supabase SQL Editor and Run once on a new project.

-- ===== 20261222000001_core_schema.sql =====
-- BugRadar core schema.
-- Row Level Security, grants and functions follow in later migrations.
-- Allowed values in CHECK constraints mirror packages/shared/src/types/domain.ts.

-- ---------------------------------------------------------------------------
-- Plans and profiles
-- ---------------------------------------------------------------------------
create table public.plan_limits (
  plan text primary key check (plan ~ '^[a-z0-9_]{1,32}$'),
  label text not null,
  max_websites integer not null check (max_websites >= 0),
  max_verified_websites integer not null check (max_verified_websites >= 0),
  max_scans_per_day integer not null check (max_scans_per_day >= 0),
  max_verification_scans_per_day integer not null check (max_verification_scans_per_day >= 0),
  max_pages_per_scan integer not null check (max_pages_per_scan between 1 and 500),
  max_concurrent_scans integer not null check (max_concurrent_scans >= 1),
  min_minutes_between_scans integer not null check (min_minutes_between_scans >= 0)
);

insert into public.plan_limits
  (plan, label, max_websites, max_verified_websites, max_scans_per_day,
   max_verification_scans_per_day, max_pages_per_scan, max_concurrent_scans, min_minutes_between_scans)
values ('free', 'Free (private beta)', 3, 1, 10, 20, 25, 1, 2);

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) <= 80),
  plan text not null default 'free' references public.plan_limits (plan),
  notification_prefs jsonb not null
    default '{"scan_completed": true, "scan_failed": true, "verification_result": true}'::jsonb
    check (jsonb_typeof(notification_prefs) = 'object' and octet_length(notification_prefs::text) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Websites and domain verification
-- ---------------------------------------------------------------------------
create table public.websites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  origin text not null check (char_length(origin) <= 300 and origin ~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?$'),
  hostname text not null check (hostname ~ '^[a-z0-9.-]{1,253}$'),
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'pending', 'verified', 'failed', 'expired')),
  verification_method text check (verification_method in ('dns_txt', 'html_file', 'meta_tag')),
  verified_at timestamptz,
  respect_robots boolean not null default true,
  max_pages integer not null default 25 check (max_pages between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, origin),
  check (verification_status <> 'verified' or verified_at is not null)
);
create index websites_user_idx on public.websites (user_id, created_at desc);

create table public.domain_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  website_id uuid not null references public.websites (id) on delete cascade,
  method text not null check (method in ('dns_txt', 'html_file', 'meta_tag')),
  token text not null check (token ~ '^[a-f0-9]{64}$'),
  status text not null default 'pending'
    check (status in ('pending', 'verified', 'failed', 'expired', 'superseded')),
  attempts integer not null default 0,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  last_checked_at timestamptz,
  verified_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index domain_verifications_website_idx on public.domain_verifications (website_id, created_at desc);
create index domain_verifications_user_idx on public.domain_verifications (user_id);

-- ---------------------------------------------------------------------------
-- Scans and the job queue
-- ---------------------------------------------------------------------------
create table public.scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  website_id uuid not null references public.websites (id) on delete cascade,
  kind text not null default 'full' check (kind in ('full', 'verification')),
  target_finding_id uuid, -- FK added after public.findings exists
  status text not null default 'queued'
    check (status in ('queued', 'running', 'cancel_requested', 'cancelled', 'completed', 'partial', 'failed')),
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  progress jsonb not null default '{}'::jsonb check (jsonb_typeof(progress) = 'object'),
  summary jsonb check (summary is null or jsonb_typeof(summary) = 'object'),
  error_code text check (error_code is null or char_length(error_code) <= 60),
  error_message text check (error_message is null or char_length(error_message) <= 1000),
  requested_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index scans_user_idx on public.scans (user_id, requested_at desc);
create index scans_website_idx on public.scans (website_id, requested_at desc);
create index scans_active_idx on public.scans (website_id) where status in ('queued', 'running', 'cancel_requested');

create table public.scan_jobs (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null unique references public.scans (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'failed', 'dead', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  run_after timestamptz not null default now(),
  worker_id text check (worker_id is null or char_length(worker_id) <= 100),
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index scan_jobs_runnable_idx on public.scan_jobs (run_after, created_at) where status = 'queued';
create index scan_jobs_leases_idx on public.scan_jobs (lease_expires_at) where status = 'running';

create table public.discovered_pages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  website_id uuid not null references public.websites (id) on delete cascade,
  scan_id uuid not null references public.scans (id) on delete cascade,
  url text not null check (char_length(url) <= 2048),
  normalized_url text not null check (char_length(normalized_url) <= 2048),
  status_code integer check (status_code is null or status_code between 0 and 999),
  final_url text check (final_url is null or char_length(final_url) <= 2048),
  depth integer not null default 0 check (depth >= 0),
  title text check (title is null or char_length(title) <= 300),
  tested boolean not null default false,
  skip_reason text check (skip_reason is null or char_length(skip_reason) <= 200),
  load_ms integer check (load_ms is null or load_ms >= 0),
  findings_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (scan_id, normalized_url)
);
create index discovered_pages_user_idx on public.discovered_pages (user_id);

-- ---------------------------------------------------------------------------
-- Findings
-- ---------------------------------------------------------------------------
create table public.findings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  website_id uuid not null references public.websites (id) on delete cascade,
  first_scan_id uuid references public.scans (id) on delete set null,
  last_scan_id uuid references public.scans (id) on delete set null,
  detector text not null check (detector ~ '^[a-z0-9:_-]{1,80}$'),
  category text not null check (category in ('availability', 'javascript', 'network', 'forms_interactions',
    'responsive', 'accessibility', 'performance', 'seo', 'security', 'repository')),
  title text not null check (char_length(title) between 1 and 200),
  description text not null check (char_length(description) between 1 and 4000),
  severity text not null check (severity in ('critical', 'high', 'medium', 'low', 'info')),
  confidence text not null check (confidence in ('confirmed', 'likely', 'informational')),
  status text not null default 'open' check (status in ('open', 'acknowledged', 'in_progress',
    'fixed_pending_verification', 'resolved', 'reopened', 'ignored')),
  url text not null check (char_length(url) <= 2048 and url ~ '^https?://'),
  normalized_url text not null check (char_length(normalized_url) <= 2048),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{40}$'),
  reproduction_steps jsonb not null default '[]'::jsonb check (jsonb_typeof(reproduction_steps) = 'array'),
  expected text check (expected is null or char_length(expected) <= 1000),
  actual text check (actual is null or char_length(actual) <= 1000),
  remediation text check (remediation is null or char_length(remediation) <= 2000),
  browser text check (browser is null or char_length(browser) <= 60),
  viewport text check (viewport is null or char_length(viewport) <= 60),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  occurrence_count integer not null default 1 check (occurrence_count >= 1),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (website_id, fingerprint)
);
create index findings_user_seen_idx on public.findings (user_id, last_seen_at desc);
create index findings_user_status_idx on public.findings (user_id, status);
create index findings_user_severity_idx on public.findings (user_id, severity);
create index findings_website_status_idx on public.findings (website_id, status);
create index findings_last_scan_idx on public.findings (last_scan_id);
create index findings_first_scan_idx on public.findings (first_scan_id);

alter table public.scans
  add constraint scans_target_finding_fk
  foreign key (target_finding_id) references public.findings (id) on delete set null;
create index scans_target_finding_idx on public.scans (target_finding_id) where target_finding_id is not null;

create table public.finding_evidence (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  finding_id uuid not null references public.findings (id) on delete cascade,
  scan_id uuid references public.scans (id) on delete set null,
  kind text not null check (kind in ('screenshot', 'console', 'network', 'http', 'dom',
    'accessibility', 'performance', 'other')),
  summary text not null check (char_length(summary) between 1 and 1000),
  -- (Postgres regex repetition counts max out at 255, so length is checked separately.)
  storage_path text check (storage_path is null or
    (char_length(storage_path) between 1 and 512 and storage_path ~ '^[a-zA-Z0-9/_.-]+$')),
  redacted_details jsonb check (redacted_details is null or jsonb_typeof(redacted_details) = 'object'),
  -- clock_timestamp(), not now(): retention keeps the most recent scans by
  -- insertion order, which must hold even within one transaction.
  created_at timestamptz not null default clock_timestamp()
);
create index finding_evidence_finding_idx on public.finding_evidence (finding_id, created_at desc);
create index finding_evidence_storage_idx on public.finding_evidence (storage_path) where storage_path is not null;
create index finding_evidence_user_idx on public.finding_evidence (user_id);

create table public.finding_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  finding_id uuid not null references public.findings (id) on delete cascade,
  actor text not null check (actor in ('user', 'system')),
  event_type text not null check (event_type in ('created', 'status_changed', 'reopened',
    'verification_requested', 'verification_passed', 'verification_failed', 'verification_inconclusive')),
  from_status text,
  to_status text,
  scan_id uuid references public.scans (id) on delete set null,
  note text check (note is null or char_length(note) <= 1000),
  created_at timestamptz not null default now()
);
create index finding_events_finding_idx on public.finding_events (finding_id, created_at desc);
create index finding_events_user_idx on public.finding_events (user_id);

create table public.issue_comments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  finding_id uuid not null references public.findings (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index issue_comments_finding_idx on public.issue_comments (finding_id, created_at);
create index issue_comments_user_idx on public.issue_comments (user_id);

-- ---------------------------------------------------------------------------
-- Contacts, reports, notifications
-- ---------------------------------------------------------------------------
create table public.developer_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  website_id uuid not null references public.websites (id) on delete cascade,
  contact_type text not null check (contact_type in ('security_txt_contact', 'security_policy',
    'contact_page', 'support_page', 'repository_security_policy')),
  value text not null check (char_length(value) between 3 and 2048),
  value_kind text not null check (value_kind in ('email', 'url', 'phone')),
  source_url text not null check (char_length(source_url) <= 2048 and source_url ~ '^https?://'),
  verification_state text not null default 'unverified'
    check (verification_state in ('valid', 'expired', 'unverified', 'invalid')),
  intended_for_security boolean not null default false,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  discovered_at timestamptz not null default now(),
  unique (website_id, contact_type, value)
);
create index developer_contacts_user_idx on public.developer_contacts (user_id, discovered_at desc);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  website_id uuid not null references public.websites (id) on delete cascade,
  scan_id uuid references public.scans (id) on delete set null,
  kind text not null check (kind in ('export', 'disclosure')),
  title text not null check (char_length(title) between 1 and 120),
  finding_ids uuid[] not null default '{}' check (cardinality(finding_ids) <= 200),
  include_resolved boolean not null default false,
  contact_id uuid references public.developer_contacts (id) on delete set null,
  body_markdown text check (body_markdown is null or char_length(body_markdown) <= 20000),
  delivery_status text check (delivery_status in ('draft', 'approved', 'sent', 'delivery_failed', 'acknowledged')),
  delivery_error text check (delivery_error is null or char_length(delivery_error) <= 500),
  approved_at timestamptz,
  sent_at timestamptz,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'export' and delivery_status is null) or (kind = 'disclosure' and delivery_status is not null))
);
create index reports_user_idx on public.reports (user_id, created_at desc);
create index reports_website_idx on public.reports (website_id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('scan_completed', 'scan_partial', 'scan_failed', 'verification_passed',
    'verification_failed', 'verification_inconclusive', 'domain_verified', 'system')),
  title text not null check (char_length(title) <= 200),
  body text not null default '' check (char_length(body) <= 1000),
  link text check (link is null or link ~ '^/app(/|$)'),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;

-- Phase 2/3 placeholders: present so the schema is stable, unused by the MVP UI.
create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('github', 'slack', 'jira', 'linear', 'email')),
  status text not null default 'not_connected' check (status in ('not_connected', 'connected', 'error')),
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'), -- never secrets
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

create table public.scan_schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  website_id uuid not null unique references public.websites (id) on delete cascade,
  cadence text not null check (cadence in ('daily', 'weekly')),
  enabled boolean not null default false,
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index scan_schedules_user_idx on public.scan_schedules (user_id);

-- ---------------------------------------------------------------------------
-- Audit, rate limiting, abuse reports (not exposed through the Data API)
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete set null,
  action text not null check (char_length(action) <= 80),
  target_type text check (target_type is null or char_length(target_type) <= 40),
  target_id uuid,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);
create index audit_logs_user_idx on public.audit_logs (user_id, created_at desc);

create table public.rate_limit_events (
  id bigint generated always as identity primary key,
  bucket text not null check (char_length(bucket) <= 60),
  subject text not null check (char_length(subject) <= 128),
  created_at timestamptz not null default now()
);
create index rate_limit_events_lookup_idx on public.rate_limit_events (bucket, subject, created_at desc);

create table public.abuse_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_email text check (reporter_email is null or char_length(reporter_email) <= 254),
  target_url text check (target_url is null or char_length(target_url) <= 2048),
  description text not null check (char_length(description) between 20 and 4000),
  ip_hash text check (ip_hash is null or char_length(ip_hash) <= 128),
  status text not null default 'new' check (status in ('new', 'reviewing', 'closed')),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger websites_updated_at before update on public.websites
  for each row execute function public.set_updated_at();
create trigger scans_updated_at before update on public.scans
  for each row execute function public.set_updated_at();
create trigger scan_jobs_updated_at before update on public.scan_jobs
  for each row execute function public.set_updated_at();
create trigger findings_updated_at before update on public.findings
  for each row execute function public.set_updated_at();
create trigger issue_comments_updated_at before update on public.issue_comments
  for each row execute function public.set_updated_at();
create trigger reports_updated_at before update on public.reports
  for each row execute function public.set_updated_at();
create trigger integrations_updated_at before update on public.integrations
  for each row execute function public.set_updated_at();
create trigger scan_schedules_updated_at before update on public.scan_schedules
  for each row execute function public.set_updated_at();

-- Every new auth user gets a profile on the free plan.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Website limit per plan; verification state can never be set on insert.
create or replace function public.enforce_website_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max integer;
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtext('websites:' || new.user_id::text));
  select pl.max_websites into v_max
  from public.plan_limits pl
  where pl.plan = coalesce((select p.plan from public.profiles p where p.user_id = new.user_id), 'free');
  select count(*) into v_count from public.websites w where w.user_id = new.user_id;
  if v_count >= coalesce(v_max, 0) then
    raise exception using errcode = 'P0001', message = 'BR_PLAN_LIMIT',
      detail = format('Your plan allows up to %s websites. Remove one to add another.', coalesce(v_max, 0));
  end if;
  new.verification_status := 'unverified';
  new.verification_method := null;
  new.verified_at := null;
  return new;
end;
$$;

create trigger websites_before_insert
  before insert on public.websites
  for each row execute function public.enforce_website_insert();

-- ===== 20261222000002_rls_and_grants.sql =====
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

-- ===== 20261222000003_functions.sql =====
-- Functions. Every SECURITY DEFINER function pins search_path to '' and
-- fully qualifies names. Errors use message codes the web app understands
-- (BR_*) with a human-readable detail.
--
--   user-facing (authenticated): create_domain_verification, enqueue_scan,
--     cancel_scan, set_finding_status, set_report_delivery_status, get_usage
--   trusted server / worker (service_role only): record_verification_result,
--     consume_rate_limit, write_audit_log, claim_scan_job, heartbeat_scan_job,
--     complete_scan_job, fail_scan_job, record_discovered_pages,
--     upsert_findings, finalize_verification
--   internal helpers (br_*): not executable by any API role

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------
create or replace function public.br_raise(p_code text, p_detail text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = 'P0001', message = p_code, detail = p_detail;
end;
$$;

create or replace function public.br_require_user()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    perform public.br_raise('BR_UNAUTHENTICATED', 'Sign in to continue.');
  end if;
  return v_user;
end;
$$;

create or replace function public.br_plan_limits(p_user_id uuid)
returns public.plan_limits
language sql
stable
security definer
set search_path = ''
as $$
  select pl.*
  from public.plan_limits pl
  where pl.plan = coalesce((select p.plan from public.profiles p where p.user_id = p_user_id), 'free');
$$;

create or replace function public.br_audit(
  p_user_id uuid, p_action text, p_target_type text, p_target_id uuid, p_metadata jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
  values (p_user_id, left(p_action, 80), left(p_target_type, 40), p_target_id, coalesce(p_metadata, '{}'::jsonb));
$$;

create or replace function public.br_notify(
  p_user_id uuid, p_type text, p_title text, p_body text, p_link text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefs jsonb;
  v_key text;
begin
  select p.notification_prefs into v_prefs from public.profiles p where p.user_id = p_user_id;
  v_key := case
    when p_type in ('scan_completed', 'scan_partial') then 'scan_completed'
    when p_type = 'scan_failed' then 'scan_failed'
    when p_type like 'verification\_%' then 'verification_result'
    else null
  end;
  if v_key is not null and coalesce((v_prefs ->> v_key)::boolean, true) = false then
    return;
  end if;
  insert into public.notifications (user_id, type, title, body, link)
  values (p_user_id, p_type, left(p_title, 200), left(coalesce(p_body, ''), 1000), p_link);
end;
$$;

-- Put a finding back to its status from before "Verify fix" when the
-- verification scan could not give an answer (failed or cancelled).
create or replace function public.br_restore_verification_target(p_scan_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scan public.scans;
  v_current text;
  v_previous text;
begin
  select * into v_scan from public.scans s where s.id = p_scan_id;
  if not found or v_scan.kind <> 'verification' or v_scan.target_finding_id is null then
    return;
  end if;
  select f.status into v_current from public.findings f where f.id = v_scan.target_finding_id for update;
  if v_current is distinct from 'fixed_pending_verification' then
    return;
  end if;
  v_previous := coalesce(v_scan.config ->> 'previousStatus', 'open');
  if v_previous not in ('open', 'acknowledged', 'in_progress', 'reopened') then
    v_previous := 'open';
  end if;
  update public.findings f set status = v_previous where f.id = v_scan.target_finding_id;
  insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, scan_id, note)
  values (v_scan.user_id, v_scan.target_finding_id, 'system', 'verification_inconclusive',
          'fixed_pending_verification', v_previous, p_scan_id, left(p_reason, 1000));
  perform public.br_notify(v_scan.user_id, 'verification_inconclusive', 'Fix verification inconclusive',
    p_reason, '/app/issues/' || v_scan.target_finding_id::text);
end;
$$;

create or replace function public.br_finish_scan_failed(p_scan_id uuid, p_code text, p_message text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scan public.scans;
begin
  update public.scans s
  set status = 'failed', completed_at = now(), error_code = left(p_code, 60),
      error_message = left(p_message, 1000), progress = jsonb_build_object('phase', 'failed')
  where s.id = p_scan_id
  returning * into v_scan;
  if not found then
    return;
  end if;
  perform public.br_restore_verification_target(p_scan_id,
    'The verification scan failed, so the finding keeps its previous status. Try again later.');
  if v_scan.kind = 'full' then
    perform public.br_notify(v_scan.user_id, 'scan_failed', 'Scan failed', left(p_message, 300),
      format('/app/websites/%s/scans/%s', v_scan.website_id, v_scan.id));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Rate limiting and audit (also callable by trusted server code)
-- ---------------------------------------------------------------------------
create or replace function public.consume_rate_limit(
  p_bucket text, p_subject text, p_window_seconds integer, p_max integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtext('rl:' || p_bucket || ':' || p_subject));
  delete from public.rate_limit_events e
  where e.bucket = p_bucket and e.subject = p_subject
    and e.created_at < now() - make_interval(secs => p_window_seconds * 2);
  select count(*) into v_count
  from public.rate_limit_events e
  where e.bucket = p_bucket and e.subject = p_subject
    and e.created_at > now() - make_interval(secs => p_window_seconds);
  if v_count >= p_max then
    return false;
  end if;
  insert into public.rate_limit_events (bucket, subject) values (left(p_bucket, 60), left(p_subject, 128));
  return true;
end;
$$;

create or replace function public.write_audit_log(
  p_user_id uuid, p_action text, p_target_type text, p_target_id uuid, p_metadata jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.br_audit(p_user_id, p_action, p_target_type, p_target_id, p_metadata);
$$;

-- ---------------------------------------------------------------------------
-- Domain verification
-- ---------------------------------------------------------------------------
create or replace function public.create_domain_verification(p_website_id uuid, p_method text)
returns table (verification_id uuid, token text, method text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_user uuid := public.br_require_user();
  v_token text;
  v_id uuid;
  v_expires timestamptz := now() + interval '7 days';
begin
  if p_method not in ('dns_txt', 'html_file', 'meta_tag') then
    perform public.br_raise('BR_INVALID_INPUT', 'Unknown verification method.');
  end if;
  perform 1 from public.websites w where w.id = p_website_id and w.user_id = v_user for update;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Website not found.');
  end if;
  if not public.consume_rate_limit('verification_start', v_user::text, 3600, 20) then
    perform public.br_raise('BR_RATE_LIMITED', 'Too many verification attempts. Try again in an hour.');
  end if;

  update public.domain_verifications dv set status = 'superseded'
  where dv.website_id = p_website_id and dv.status = 'pending';

  -- 64 hex characters from two CSPRNG-backed v4 UUIDs (244 random bits).
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.domain_verifications (user_id, website_id, method, token, expires_at)
  values (v_user, p_website_id, p_method, v_token, v_expires)
  returning id into v_id;

  update public.websites w
  set verification_status = case when w.verification_status = 'verified' then 'verified' else 'pending' end
  where w.id = p_website_id;

  perform public.br_audit(v_user, 'domain_verification.started', 'website', p_website_id,
    jsonb_build_object('method', p_method));
  return query select v_id, v_token, p_method, v_expires;
end;
$$;

-- Called by the web server (secret key) after it has checked the DNS record,
-- file or meta tag itself. Users cannot call this.
create or replace function public.record_verification_result(
  p_verification_id uuid, p_success boolean, p_error text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.domain_verifications;
  v_limits public.plan_limits;
  v_verified_count integer;
begin
  select * into v from public.domain_verifications dv where dv.id = p_verification_id for update;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Verification not found.');
  end if;
  if v.status <> 'pending' then
    perform public.br_raise('BR_INVALID_STATE', 'This verification is no longer pending. Start a new one.');
  end if;

  if v.expires_at < now() then
    update public.domain_verifications dv set status = 'expired', last_checked_at = now() where dv.id = v.id;
    update public.websites w
    set verification_status = case when w.verification_status = 'verified' then 'verified' else 'expired' end
    where w.id = v.website_id;
    return 'expired';
  end if;

  if not p_success then
    update public.domain_verifications dv
    set attempts = dv.attempts + 1, last_checked_at = now(), last_error = left(p_error, 500)
    where dv.id = v.id;
    return 'pending';
  end if;

  v_limits := public.br_plan_limits(v.user_id);
  select count(*) into v_verified_count
  from public.websites w
  where w.user_id = v.user_id and w.verification_status = 'verified' and w.id <> v.website_id;
  if v_verified_count >= v_limits.max_verified_websites then
    perform public.br_raise('BR_PLAN_LIMIT', format(
      'Your plan allows %s verified website(s). Remove another verified website first.',
      v_limits.max_verified_websites));
  end if;

  update public.domain_verifications dv
  set status = 'verified', verified_at = now(), last_checked_at = now(),
      attempts = dv.attempts + 1, last_error = null
  where dv.id = v.id;
  update public.websites w
  set verification_status = 'verified', verification_method = v.method, verified_at = now()
  where w.id = v.website_id;

  perform public.br_notify(v.user_id, 'domain_verified', 'Domain verified',
    'You can now run scans on this website.', '/app/websites/' || v.website_id::text);
  perform public.br_audit(v.user_id, 'domain_verification.succeeded', 'website', v.website_id,
    jsonb_build_object('method', v.method));
  return 'verified';
end;
$$;

-- ---------------------------------------------------------------------------
-- Scans (user-facing)
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_scan(
  p_website_id uuid, p_kind text default 'full', p_target_finding_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.br_require_user();
  v_site public.websites;
  v_limits public.plan_limits;
  v_finding public.findings;
  v_count integer;
  v_last timestamptz;
  v_scan_id uuid;
begin
  if p_kind not in ('full', 'verification') then
    perform public.br_raise('BR_INVALID_INPUT', 'Unknown scan type.');
  end if;
  perform pg_advisory_xact_lock(hashtext('enqueue:' || v_user::text));

  select * into v_site from public.websites w where w.id = p_website_id and w.user_id = v_user for update;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Website not found.');
  end if;
  if v_site.verification_status <> 'verified' then
    perform public.br_raise('BR_NOT_VERIFIED', 'Verify that you control this domain before scanning it.');
  end if;
  v_limits := public.br_plan_limits(v_user);

  if exists (select 1 from public.scans s
             where s.website_id = p_website_id and s.status in ('queued', 'running', 'cancel_requested')) then
    perform public.br_raise('BR_SCAN_ACTIVE', 'A scan of this website is already in progress.');
  end if;
  select count(*) into v_count from public.scans s
  where s.user_id = v_user and s.status in ('queued', 'running', 'cancel_requested');
  if v_count >= v_limits.max_concurrent_scans then
    perform public.br_raise('BR_PLAN_LIMIT', format(
      'Your plan runs %s scan(s) at a time. Wait for the current scan to finish.', v_limits.max_concurrent_scans));
  end if;

  if p_kind = 'full' then
    select count(*) into v_count from public.scans s
    where s.user_id = v_user and s.kind = 'full' and s.requested_at > now() - interval '24 hours';
    if v_count >= v_limits.max_scans_per_day then
      perform public.br_raise('BR_PLAN_LIMIT', format(
        'Your plan allows %s scans in 24 hours. Try again later.', v_limits.max_scans_per_day));
    end if;
    select max(s.requested_at) into v_last from public.scans s
    where s.website_id = p_website_id and s.kind = 'full';
    if v_last is not null and v_last > now() - make_interval(mins => v_limits.min_minutes_between_scans) then
      perform public.br_raise('BR_TOO_SOON', format(
        'Wait at least %s minutes between scans of the same website.', v_limits.min_minutes_between_scans));
    end if;
  else
    if p_target_finding_id is null then
      perform public.br_raise('BR_INVALID_INPUT', 'Choose the finding to verify.');
    end if;
    select * into v_finding from public.findings f
    where f.id = p_target_finding_id and f.website_id = p_website_id and f.user_id = v_user
    for update;
    if not found then
      perform public.br_raise('BR_NOT_FOUND', 'Finding not found.');
    end if;
    if v_finding.status in ('resolved', 'ignored', 'fixed_pending_verification') then
      perform public.br_raise('BR_INVALID_STATE', 'Only open findings can be verified.');
    end if;
    select count(*) into v_count from public.scans s
    where s.user_id = v_user and s.kind = 'verification' and s.requested_at > now() - interval '24 hours';
    if v_count >= v_limits.max_verification_scans_per_day then
      perform public.br_raise('BR_PLAN_LIMIT', format(
        'Your plan allows %s fix verifications in 24 hours.', v_limits.max_verification_scans_per_day));
    end if;
  end if;

  insert into public.scans (user_id, website_id, kind, target_finding_id, config)
  values (v_user, p_website_id, p_kind, p_target_finding_id, jsonb_strip_nulls(jsonb_build_object(
    'origin', v_site.origin,
    'hostname', v_site.hostname,
    'maxPages', least(v_site.max_pages, v_limits.max_pages_per_scan),
    'respectRobots', v_site.respect_robots,
    'targetUrl', v_finding.url,
    'targetFingerprint', v_finding.fingerprint,
    'targetDetector', v_finding.detector,
    'targetMetadata', v_finding.metadata,
    'previousStatus', v_finding.status
  )))
  returning id into v_scan_id;

  insert into public.scan_jobs (scan_id, user_id) values (v_scan_id, v_user);

  if p_kind = 'verification' then
    update public.findings f set status = 'fixed_pending_verification' where f.id = v_finding.id;
    insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, scan_id)
    values (v_user, v_finding.id, 'user', 'verification_requested', v_finding.status,
            'fixed_pending_verification', v_scan_id);
  end if;

  perform public.br_audit(v_user, 'scan.requested', 'scan', v_scan_id,
    jsonb_build_object('kind', p_kind, 'websiteId', p_website_id));
  return v_scan_id;
end;
$$;

create or replace function public.cancel_scan(p_scan_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.br_require_user();
  v_scan public.scans;
  v_result text;
begin
  select * into v_scan from public.scans s where s.id = p_scan_id and s.user_id = v_user for update;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Scan not found.');
  end if;
  if v_scan.status = 'queued' then
    update public.scans s
    set status = 'cancelled', completed_at = now(), error_code = 'CANCELLED',
        error_message = 'Cancelled before it started.', progress = jsonb_build_object('phase', 'cancelled')
    where s.id = p_scan_id;
    update public.scan_jobs j set status = 'cancelled', lease_expires_at = null where j.scan_id = p_scan_id;
    perform public.br_restore_verification_target(p_scan_id,
      'The verification scan was cancelled, so the finding keeps its previous status.');
    v_result := 'cancelled';
  elsif v_scan.status in ('running', 'cancel_requested') then
    update public.scans s set status = 'cancel_requested' where s.id = p_scan_id;
    v_result := 'cancel_requested';
  else
    perform public.br_raise('BR_INVALID_STATE', 'This scan has already finished.');
  end if;
  perform public.br_audit(v_user, 'scan.cancel_requested', 'scan', p_scan_id, jsonb_build_object('result', v_result));
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Findings and reports (user-facing)
-- ---------------------------------------------------------------------------
create or replace function public.set_finding_status(p_finding_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.br_require_user();
  v_old text;
begin
  if p_status not in ('open', 'acknowledged', 'in_progress', 'resolved', 'ignored') then
    perform public.br_raise('BR_INVALID_INPUT', 'That status can''t be set by hand.');
  end if;
  select f.status into v_old from public.findings f where f.id = p_finding_id and f.user_id = v_user for update;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Finding not found.');
  end if;
  if v_old = 'fixed_pending_verification' and exists (
       select 1 from public.scans s
       where s.target_finding_id = p_finding_id and s.status in ('queued', 'running', 'cancel_requested')) then
    perform public.br_raise('BR_INVALID_STATE', 'A verification scan for this finding is still running.');
  end if;
  if v_old = p_status then
    return;
  end if;
  update public.findings f
  set status = p_status, resolved_at = case when p_status = 'resolved' then now() else null end
  where f.id = p_finding_id;
  insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, note)
  values (v_user, p_finding_id, 'user', 'status_changed', v_old, p_status,
          nullif(left(coalesce(p_note, ''), 1000), ''));
  perform public.br_audit(v_user, 'finding.status_changed', 'finding', p_finding_id,
    jsonb_build_object('from', v_old, 'to', p_status));
end;
$$;

-- Disclosure drafts: draft -> approved -> sent -> acknowledged | delivery_failed.
-- "sent" means the person sent it from their own email client; BugRadar never
-- sends anything itself in the MVP.
create or replace function public.set_report_delivery_status(
  p_report_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.br_require_user();
  v_report public.reports;
  v_contact public.developer_contacts;
  v_has_security boolean;
begin
  select * into v_report from public.reports r where r.id = p_report_id and r.user_id = v_user for update;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Report not found.');
  end if;
  if v_report.kind <> 'disclosure' then
    perform public.br_raise('BR_INVALID_STATE', 'Only disclosure drafts have a delivery status.');
  end if;
  if not (
       (v_report.delivery_status = 'draft' and p_status = 'approved')
    or (v_report.delivery_status = 'approved' and p_status in ('draft', 'sent'))
    or (v_report.delivery_status = 'sent' and p_status in ('acknowledged', 'delivery_failed'))
    or (v_report.delivery_status = 'delivery_failed' and p_status in ('approved', 'draft'))
  ) then
    perform public.br_raise('BR_INVALID_STATE',
      format('A report that is %s can''t be changed to %s.', v_report.delivery_status, p_status));
  end if;

  if p_status = 'approved' then
    if v_report.contact_id is null then
      perform public.br_raise('BR_INVALID_STATE', 'Choose who the draft is for before approving it.');
    end if;
    if coalesce(btrim(v_report.body_markdown), '') = '' then
      perform public.br_raise('BR_INVALID_STATE', 'The draft is empty.');
    end if;
    select * into v_contact from public.developer_contacts c
    where c.id = v_report.contact_id and c.user_id = v_user;
    select exists (
      select 1 from public.findings f
      where f.id = any (v_report.finding_ids) and f.category in ('security', 'repository')
    ) into v_has_security;
    if v_has_security and not coalesce(v_contact.intended_for_security, false) then
      perform public.br_raise('BR_FORBIDDEN',
        'Security findings can only go to a contact published for security reports.');
    end if;
  end if;

  update public.reports r
  set delivery_status = p_status,
      approved_at = case when p_status = 'approved' then now() when p_status = 'draft' then null else r.approved_at end,
      sent_at = case when p_status = 'sent' then now() else r.sent_at end,
      acknowledged_at = case when p_status = 'acknowledged' then now() else r.acknowledged_at end,
      delivery_error = case when p_status = 'delivery_failed' then left(p_note, 500) else null end
  where r.id = p_report_id;

  perform public.br_audit(v_user, 'report.delivery_status', 'report', p_report_id,
    jsonb_build_object('from', v_report.delivery_status, 'to', p_status));
end;
$$;

create or replace function public.get_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.br_require_user();
  v_limits public.plan_limits;
begin
  v_limits := public.br_plan_limits(v_user);
  return jsonb_build_object(
    'plan', v_limits.plan,
    'planLabel', v_limits.label,
    'limits', to_jsonb(v_limits) - 'plan' - 'label',
    'websites', (select count(*) from public.websites w where w.user_id = v_user),
    'verifiedWebsites', (select count(*) from public.websites w
                         where w.user_id = v_user and w.verification_status = 'verified'),
    'scansToday', (select count(*) from public.scans s
                   where s.user_id = v_user and s.kind = 'full' and s.requested_at > now() - interval '24 hours'),
    'verificationScansToday', (select count(*) from public.scans s
                   where s.user_id = v_user and s.kind = 'verification' and s.requested_at > now() - interval '24 hours'),
    'activeScans', (select count(*) from public.scans s
                    where s.user_id = v_user and s.status in ('queued', 'running', 'cancel_requested'))
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Worker queue (service_role only)
-- ---------------------------------------------------------------------------
create or replace function public.claim_scan_job(p_worker_id text, p_lease_seconds integer default 120)
returns table (job_id uuid, scan_id uuid, user_id uuid, website_id uuid, kind text,
               attempt integer, config jsonb, target_finding_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_job public.scan_jobs;
begin
  -- A worker died while a cancellation was pending: finish as cancelled.
  for v_job in
    select j.* from public.scan_jobs j join public.scans s on s.id = j.scan_id
    where j.status = 'running' and j.lease_expires_at < now() and s.status = 'cancel_requested'
    for update of j skip locked
  loop
    update public.scan_jobs j set status = 'cancelled', lease_expires_at = null where j.id = v_job.id;
    update public.scans s set status = 'cancelled', completed_at = now(), error_code = 'CANCELLED',
      progress = jsonb_build_object('phase', 'cancelled') where s.id = v_job.scan_id;
    perform public.br_restore_verification_target(v_job.scan_id,
      'The verification scan was cancelled, so the finding keeps its previous status.');
  end loop;

  -- Leases that expired on the final attempt go to the dead-letter state.
  for v_job in
    select j.* from public.scan_jobs j
    where j.status = 'running' and j.lease_expires_at < now() and j.attempts >= j.max_attempts
    for update skip locked
  loop
    update public.scan_jobs j
    set status = 'dead', lease_expires_at = null,
        last_error = coalesce(j.last_error, 'The worker stopped responding (lease expired).')
    where j.id = v_job.id;
    perform public.br_finish_scan_failed(v_job.scan_id, 'WORKER_LOST',
      'The scanner stopped responding and the retry limit was reached.');
  end loop;

  select j.* into v_job
  from public.scan_jobs j
  where (j.status = 'queued' and j.run_after <= now())
     or (j.status = 'running' and j.lease_expires_at < now() and j.attempts < j.max_attempts)
  order by j.run_after, j.created_at
  limit 1
  for update skip locked;
  if not found then
    return;
  end if;

  update public.scan_jobs j
  set status = 'running', worker_id = left(p_worker_id, 100), attempts = j.attempts + 1,
      lease_expires_at = now() + make_interval(secs => p_lease_seconds), heartbeat_at = now()
  where j.id = v_job.id;
  update public.scans s
  set status = 'running', started_at = coalesce(s.started_at, now()),
      progress = jsonb_build_object('phase', 'starting', 'attempt', v_job.attempts + 1)
  where s.id = v_job.scan_id;

  return query
    select v_job.id, s.id, s.user_id, s.website_id, s.kind, v_job.attempts + 1, s.config, s.target_finding_id
    from public.scans s where s.id = v_job.scan_id;
end;
$$;

-- Extends the lease and returns the scan's status ('cancel_requested' tells
-- the worker to stop) or 'lost' if this worker no longer owns the job.
create or replace function public.heartbeat_scan_job(
  p_job_id uuid, p_worker_id text, p_lease_seconds integer default 120, p_progress jsonb default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.scan_jobs;
  v_status text;
  v_progress jsonb := p_progress;
begin
  select * into v_job from public.scan_jobs j where j.id = p_job_id for update;
  if not found or v_job.status <> 'running' or v_job.worker_id is distinct from p_worker_id then
    return 'lost';
  end if;
  if v_progress is not null and (jsonb_typeof(v_progress) <> 'object' or length(v_progress::text) > 4000) then
    v_progress := jsonb_build_object('phase', left(v_progress ->> 'phase', 40));
  end if;
  update public.scan_jobs j
  set lease_expires_at = now() + make_interval(secs => p_lease_seconds), heartbeat_at = now()
  where j.id = p_job_id;
  update public.scans s
  set progress = coalesce(v_progress, s.progress)
  where s.id = v_job.scan_id
  returning s.status into v_status;
  return v_status;
end;
$$;

create or replace function public.complete_scan_job(
  p_job_id uuid, p_worker_id text, p_outcome text, p_summary jsonb, p_error_message text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.scan_jobs;
  v_scan public.scans;
begin
  if p_outcome not in ('completed', 'partial', 'cancelled') then
    perform public.br_raise('BR_INVALID_INPUT', 'Unknown outcome.');
  end if;
  select * into v_job from public.scan_jobs j where j.id = p_job_id for update;
  if not found or v_job.status <> 'running' or v_job.worker_id is distinct from p_worker_id then
    perform public.br_raise('BR_LEASE_LOST', 'This worker no longer owns the job.');
  end if;

  update public.scan_jobs j
  set status = case when p_outcome = 'cancelled' then 'cancelled' else 'succeeded' end,
      lease_expires_at = null, last_error = null
  where j.id = p_job_id;

  update public.scans s
  set status = p_outcome, summary = p_summary, completed_at = now(),
      error_code = case when p_outcome = 'cancelled' then 'CANCELLED' else null end,
      error_message = left(p_error_message, 1000),
      progress = jsonb_build_object('phase', case when p_outcome = 'cancelled' then 'cancelled' else 'done' end)
  where s.id = v_job.scan_id
  returning * into v_scan;

  if p_outcome = 'cancelled' then
    perform public.br_restore_verification_target(v_scan.id,
      'The verification scan was cancelled, so the finding keeps its previous status.');
  elsif v_scan.kind = 'full' then
    perform public.br_notify(
      v_scan.user_id,
      case when p_outcome = 'partial' then 'scan_partial' else 'scan_completed' end,
      case when p_outcome = 'partial' then 'Scan partially completed' else 'Scan completed' end,
      format('%s pages tested, %s new findings, %s seen again.',
        coalesce(p_summary ->> 'pagesTested', '0'), coalesce(p_summary ->> 'findingsCreated', '0'),
        coalesce(p_summary ->> 'findingsUpdated', '0')),
      format('/app/websites/%s/scans/%s', v_scan.website_id, v_scan.id));
  end if;
end;
$$;

-- Returns 'retrying', 'dead', 'cancelled' or 'lost'.
create or replace function public.fail_scan_job(
  p_job_id uuid, p_worker_id text, p_error_code text, p_error_message text, p_retryable boolean default true)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.scan_jobs;
  v_scan_status text;
begin
  select * into v_job from public.scan_jobs j where j.id = p_job_id for update;
  if not found or v_job.status <> 'running' or v_job.worker_id is distinct from p_worker_id then
    return 'lost';
  end if;
  select s.status into v_scan_status from public.scans s where s.id = v_job.scan_id for update;

  if v_scan_status = 'cancel_requested' then
    update public.scan_jobs j set status = 'cancelled', lease_expires_at = null,
      last_error = left(p_error_message, 1000) where j.id = p_job_id;
    update public.scans s set status = 'cancelled', completed_at = now(), error_code = 'CANCELLED',
      progress = jsonb_build_object('phase', 'cancelled') where s.id = v_job.scan_id;
    perform public.br_restore_verification_target(v_job.scan_id,
      'The verification scan was cancelled, so the finding keeps its previous status.');
    return 'cancelled';
  end if;

  if p_retryable and v_job.attempts < v_job.max_attempts then
    update public.scan_jobs j
    set status = 'queued', worker_id = null, lease_expires_at = null, last_error = left(p_error_message, 1000),
        run_after = now() + make_interval(secs => (30 * power(2, greatest(v_job.attempts - 1, 0)))::integer)
    where j.id = p_job_id;
    update public.scans s
    set status = 'queued',
        progress = jsonb_build_object('phase', 'retrying', 'attempt', v_job.attempts,
                                      'lastError', left(p_error_message, 300))
    where s.id = v_job.scan_id;
    return 'retrying';
  end if;

  update public.scan_jobs j set status = 'dead', lease_expires_at = null,
    last_error = left(p_error_message, 1000) where j.id = p_job_id;
  perform public.br_finish_scan_failed(v_job.scan_id, p_error_code, p_error_message);
  return 'dead';
end;
$$;

create or replace function public.record_discovered_pages(p_scan_id uuid, p_pages jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scan public.scans;
  v_count integer;
begin
  select * into v_scan from public.scans s where s.id = p_scan_id;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Scan not found.');
  end if;
  if jsonb_typeof(p_pages) <> 'array' then
    perform public.br_raise('BR_INVALID_INPUT', 'Pages must be an array.');
  end if;

  insert into public.discovered_pages
    (user_id, website_id, scan_id, url, normalized_url, status_code, final_url, depth, title,
     tested, skip_reason, load_ms, findings_count)
  select distinct on (p ->> 'normalizedUrl')
    v_scan.user_id, v_scan.website_id, p_scan_id,
    left(p ->> 'url', 2048), left(p ->> 'normalizedUrl', 2048),
    nullif(p ->> 'statusCode', '')::integer, left(p ->> 'finalUrl', 2048),
    coalesce(nullif(p ->> 'depth', '')::integer, 0), left(p ->> 'title', 300),
    coalesce((p ->> 'tested')::boolean, false), left(p ->> 'skipReason', 200),
    nullif(p ->> 'loadMs', '')::integer, coalesce(nullif(p ->> 'findingsCount', '')::integer, 0)
  from jsonb_array_elements(p_pages) with ordinality as t(p, ord)
  where p ->> 'url' is not null and p ->> 'normalizedUrl' is not null and t.ord <= 1000
  order by p ->> 'normalizedUrl', t.ord
  on conflict (scan_id, normalized_url) do update
  set status_code = excluded.status_code, final_url = excluded.final_url, title = excluded.title,
      tested = excluded.tested, skip_reason = excluded.skip_reason, load_ms = excluded.load_ms,
      findings_count = excluded.findings_count;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Insert or update findings for a scan. Deduplicates on (website_id,
-- fingerprint), reopens resolved findings that come back, stores this scan's
-- evidence and prunes evidence older than the three most recent scans.
-- Returns counts and storage paths that are no longer referenced.
create or replace function public.upsert_findings(p_scan_id uuid, p_findings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scan public.scans;
  f jsonb;
  e jsonb;
  v_id uuid;
  v_old_status text;
  v_created integer := 0;
  v_updated integer := 0;
  v_reopened integer := 0;
  v_stale text[] := '{}';
  v_paths text[];
  v_unreferenced text[];
begin
  select * into v_scan from public.scans s where s.id = p_scan_id for update;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Scan not found.');
  end if;
  if jsonb_typeof(p_findings) <> 'array' or jsonb_array_length(p_findings) > 2000 then
    perform public.br_raise('BR_INVALID_INPUT', 'Findings must be an array of at most 2000 items.');
  end if;

  for f in select value from jsonb_array_elements(p_findings) loop
    if coalesce(f ->> 'fingerprint', '') !~ '^[a-f0-9]{40}$'
       or coalesce(f ->> 'url', '') !~ '^https?://'
       or coalesce(f ->> 'severity', '') not in ('critical', 'high', 'medium', 'low', 'info')
       or coalesce(f ->> 'confidence', '') not in ('confirmed', 'likely', 'informational') then
      perform public.br_raise('BR_INVALID_INPUT', 'Invalid finding payload.');
    end if;

    v_id := null;
    select x.id, x.status into v_id, v_old_status
    from public.findings x
    where x.website_id = v_scan.website_id and x.fingerprint = f ->> 'fingerprint'
    for update;

    if v_id is null then
      insert into public.findings
        (user_id, website_id, first_scan_id, last_scan_id, detector, category, title, description,
         severity, confidence, url, normalized_url, fingerprint, reproduction_steps, expected, actual,
         remediation, browser, viewport, metadata)
      values
        (v_scan.user_id, v_scan.website_id, p_scan_id, p_scan_id, left(f ->> 'detector', 80), f ->> 'category',
         left(f ->> 'title', 200), left(f ->> 'description', 4000), f ->> 'severity', f ->> 'confidence',
         left(f ->> 'url', 2048), left(coalesce(f ->> 'normalizedUrl', f ->> 'url'), 2048), f ->> 'fingerprint',
         coalesce(f -> 'reproductionSteps', '[]'::jsonb), left(f ->> 'expected', 1000), left(f ->> 'actual', 1000),
         left(f ->> 'remediation', 2000), left(f ->> 'browser', 60), left(f ->> 'viewport', 60),
         coalesce(f -> 'metadata', '{}'::jsonb))
      returning id into v_id;
      insert into public.finding_events (user_id, finding_id, actor, event_type, to_status, scan_id)
      values (v_scan.user_id, v_id, 'system', 'created', 'open', p_scan_id);
      v_created := v_created + 1;
    else
      update public.findings x
      set title = left(f ->> 'title', 200),
          description = left(f ->> 'description', 4000),
          severity = f ->> 'severity',
          confidence = f ->> 'confidence',
          url = left(f ->> 'url', 2048),
          reproduction_steps = coalesce(f -> 'reproductionSteps', '[]'::jsonb),
          expected = left(f ->> 'expected', 1000),
          actual = left(f ->> 'actual', 1000),
          remediation = left(f ->> 'remediation', 2000),
          browser = left(f ->> 'browser', 60),
          viewport = left(f ->> 'viewport', 60),
          metadata = coalesce(f -> 'metadata', '{}'::jsonb),
          last_scan_id = p_scan_id,
          last_seen_at = now(),
          occurrence_count = x.occurrence_count + 1,
          status = case when v_old_status = 'resolved' then 'reopened' else x.status end,
          resolved_at = case when v_old_status = 'resolved' then null else x.resolved_at end
      where x.id = v_id;
      if v_old_status = 'resolved' then
        insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, scan_id, note)
        values (v_scan.user_id, v_id, 'system', 'reopened', 'resolved', 'reopened', p_scan_id,
                'Detected again by a later scan.');
        v_reopened := v_reopened + 1;
      end if;
      v_updated := v_updated + 1;
    end if;

    delete from public.finding_evidence fe where fe.finding_id = v_id and fe.scan_id = p_scan_id;
    for e in select value from jsonb_array_elements(coalesce(f -> 'evidence', '[]'::jsonb)) limit 10 loop
      insert into public.finding_evidence (user_id, finding_id, scan_id, kind, summary, storage_path, redacted_details)
      values (v_scan.user_id, v_id, p_scan_id, e ->> 'kind', left(e ->> 'summary', 1000),
              e ->> 'storagePath', e -> 'redactedDetails');
    end loop;

    with keep as (
      select fe.scan_id
      from public.finding_evidence fe
      where fe.finding_id = v_id and fe.scan_id is not null
      group by fe.scan_id
      order by max(fe.created_at) desc
      limit 3
    ), removed as (
      delete from public.finding_evidence fe
      where fe.finding_id = v_id
        and (fe.scan_id is null or fe.scan_id not in (select k.scan_id from keep k))
      returning fe.storage_path
    )
    select coalesce(array_agg(r.storage_path) filter (where r.storage_path is not null), '{}')
    into v_paths
    from removed r;
    v_stale := v_stale || v_paths;
  end loop;

  select coalesce(array_agg(distinct p), '{}') into v_unreferenced
  from unnest(v_stale) as p
  where not exists (select 1 from public.finding_evidence fe where fe.storage_path = p);

  return jsonb_build_object('created', v_created, 'updated', v_updated, 'reopened', v_reopened,
                            'stalePaths', to_jsonb(v_unreferenced));
end;
$$;

-- p_reproduced: true = still present, false = fixed, null = inconclusive.
create or replace function public.finalize_verification(p_scan_id uuid, p_reproduced boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scan public.scans;
  v_finding public.findings;
begin
  select * into v_scan from public.scans s where s.id = p_scan_id;
  if not found or v_scan.kind <> 'verification' then
    perform public.br_raise('BR_INVALID_STATE', 'Not a verification scan.');
  end if;
  if v_scan.target_finding_id is null then
    return 'missing';
  end if;
  select * into v_finding from public.findings f where f.id = v_scan.target_finding_id for update;
  if not found then
    return 'missing';
  end if;
  if v_finding.status <> 'fixed_pending_verification' then
    return 'unchanged'; -- the person changed the status while the scan ran
  end if;

  if p_reproduced is null then
    perform public.br_restore_verification_target(p_scan_id,
      'BugRadar could not load the page to check the fix, so the finding keeps its previous status.');
    return 'inconclusive';
  elsif p_reproduced then
    update public.findings f set status = 'reopened', resolved_at = null where f.id = v_finding.id;
    insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, scan_id, note)
    values (v_scan.user_id, v_finding.id, 'system', 'verification_failed', 'fixed_pending_verification',
            'reopened', p_scan_id, 'The verification scan found the issue again.');
    perform public.br_notify(v_scan.user_id, 'verification_failed', 'Fix not verified',
      'Still present: ' || left(v_finding.title, 150), '/app/issues/' || v_finding.id::text);
    return 'reopened';
  else
    update public.findings f set status = 'resolved', resolved_at = now() where f.id = v_finding.id;
    insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, scan_id, note)
    values (v_scan.user_id, v_finding.id, 'system', 'verification_passed', 'fixed_pending_verification',
            'resolved', p_scan_id, 'The verification scan did not find the issue.');
    perform public.br_notify(v_scan.user_id, 'verification_passed', 'Fix verified',
      'Resolved: ' || left(v_finding.title, 150), '/app/issues/' || v_finding.id::text);
    return 'resolved';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Audit trail for websites added and removed through the Data API.
-- ---------------------------------------------------------------------------
create or replace function public.audit_website_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.br_audit(new.user_id, 'website.created', 'website', new.id,
      jsonb_build_object('hostname', new.hostname));
    return new;
  end if;
  -- During account deletion the user row is already gone; audit_logs.user_id
  -- would fail its foreign key, and the account's own trail is anonymised anyway.
  if exists (select 1 from auth.users u where u.id = old.user_id) then
    perform public.br_audit(old.user_id, 'website.deleted', 'website', old.id,
      jsonb_build_object('hostname', old.hostname));
  end if;
  return old;
end;
$$;

create trigger websites_audit
  after insert or delete on public.websites
  for each row execute function public.audit_website_change();

-- ---------------------------------------------------------------------------
-- Execute privileges. Postgres grants EXECUTE to PUBLIC by default, so revoke
-- everything first, then grant per role.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.create_domain_verification(uuid, text) to authenticated;
grant execute on function public.enqueue_scan(uuid, text, uuid) to authenticated;
grant execute on function public.cancel_scan(uuid) to authenticated;
grant execute on function public.set_finding_status(uuid, text, text) to authenticated;
grant execute on function public.set_report_delivery_status(uuid, text, text) to authenticated;
grant execute on function public.get_usage() to authenticated;

grant execute on function public.record_verification_result(uuid, boolean, text) to service_role;
grant execute on function public.consume_rate_limit(text, text, integer, integer) to service_role;
grant execute on function public.write_audit_log(uuid, text, text, uuid, jsonb) to service_role;
grant execute on function public.claim_scan_job(text, integer) to service_role;
grant execute on function public.heartbeat_scan_job(uuid, text, integer, jsonb) to service_role;
grant execute on function public.complete_scan_job(uuid, text, text, jsonb, text) to service_role;
grant execute on function public.fail_scan_job(uuid, text, text, text, boolean) to service_role;
grant execute on function public.record_discovered_pages(uuid, jsonb) to service_role;
grant execute on function public.upsert_findings(uuid, jsonb) to service_role;
grant execute on function public.finalize_verification(uuid, boolean) to service_role;

-- ===== 20261222000004_storage.sql =====
-- Private bucket for scan evidence (screenshots and JSON details).
-- Objects live at <user_id>/<website_id>/<scan_id>/<file>. Only the worker
-- (service role, which bypasses RLS) writes; users can read their own folder,
-- which is what signed URLs from the dashboard rely on.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 5242880, array['image/jpeg', 'image/png', 'application/json'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy evidence_read_own_folder on storage.objects
  for select to authenticated
  using (
    bucket_id = 'evidence'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ===== 20261223000005_performance_security_repositories.sql =====
-- Passive security, performance and SEO checks; code checks for public
-- GitHub repositories.
--
--   new (authenticated): add_repository, remove_repository, enqueue_repository_scan
--   new (service_role): record_repository_verification, finalize_repository_scan
--   redefined: br_restore_verification_target, br_finish_scan_failed,
--     enqueue_scan, get_usage, complete_scan_job, record_discovered_pages

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------
alter table public.scans drop constraint scans_kind_check;
alter table public.scans add constraint scans_kind_check check (kind in ('full', 'verification', 'repository'));

alter table public.finding_evidence drop constraint finding_evidence_kind_check;
alter table public.finding_evidence add constraint finding_evidence_kind_check
  check (kind in ('screenshot', 'console', 'network', 'http', 'dom', 'accessibility', 'performance', 'code', 'other'));

alter table public.finding_events drop constraint finding_events_event_type_check;
alter table public.finding_events add constraint finding_events_event_type_check
  check (event_type in ('created', 'status_changed', 'reopened', 'resolved_not_seen', 'verification_requested',
    'verification_passed', 'verification_failed', 'verification_inconclusive'));

-- Lab performance metrics per tested page (score, FCP, LCP, CLS, TBT, TTFB, bytes…).
alter table public.discovered_pages add column metrics jsonb
  check (metrics is null or (jsonb_typeof(metrics) = 'object' and pg_column_size(metrics) <= 2048));

alter table public.plan_limits
  add column max_repositories integer not null default 3 check (max_repositories >= 0),
  add column max_repository_scans_per_day integer not null default 10 check (max_repository_scans_per_day >= 0);

create table public.website_repositories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  website_id uuid not null references public.websites (id) on delete cascade,
  provider text not null default 'github' check (provider = 'github'),
  owner text not null check (owner ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$'),
  name text not null check (name ~ '^[A-Za-z0-9._-]{1,100}$' and name not in ('.', '..')),
  verification_token text not null check (verification_token ~ '^[a-f0-9]{64}$'),
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'verified', 'failed')),
  verified_at timestamptz,
  last_checked_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (verification_status <> 'verified' or verified_at is not null)
);
create unique index website_repositories_unique
  on public.website_repositories (website_id, lower(owner), lower(name));
create index website_repositories_user_idx on public.website_repositories (user_id, created_at desc);
create index findings_repository_idx on public.findings (website_id, (metadata ->> 'repositoryId'))
  where category = 'repository';

create trigger website_repositories_updated_at before update on public.website_repositories
  for each row execute function public.set_updated_at();

alter table public.website_repositories enable row level security;
create policy website_repositories_select_own on public.website_repositories
  for select to authenticated using (user_id = (select auth.uid()));
-- Changes go through the functions below (ownership token, plan limits, audit).
grant select on public.website_repositories to authenticated;
grant all on public.website_repositories to service_role;

-- ---------------------------------------------------------------------------
-- Helpers (redefined)
-- ---------------------------------------------------------------------------

-- Put a finding back to its status from before "Verify fix" when the
-- verification (a website or code check) could not give an answer.
create or replace function public.br_restore_verification_target(p_scan_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scan public.scans;
  v_current text;
  v_previous text;
begin
  select * into v_scan from public.scans s where s.id = p_scan_id;
  if not found or v_scan.kind not in ('verification', 'repository') or v_scan.target_finding_id is null then
    return;
  end if;
  select f.status into v_current from public.findings f where f.id = v_scan.target_finding_id for update;
  if v_current is distinct from 'fixed_pending_verification' then
    return;
  end if;
  v_previous := coalesce(v_scan.config ->> 'previousStatus', 'open');
  if v_previous not in ('open', 'acknowledged', 'in_progress', 'reopened') then
    v_previous := 'open';
  end if;
  update public.findings f set status = v_previous where f.id = v_scan.target_finding_id;
  insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, scan_id, note)
  values (v_scan.user_id, v_scan.target_finding_id, 'system', 'verification_inconclusive',
          'fixed_pending_verification', v_previous, p_scan_id, left(p_reason, 1000));
  perform public.br_notify(v_scan.user_id, 'verification_inconclusive', 'Fix verification inconclusive',
    p_reason, '/app/issues/' || v_scan.target_finding_id::text);
end;
$$;

create or replace function public.br_finish_scan_failed(p_scan_id uuid, p_code text, p_message text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scan public.scans;
begin
  update public.scans s
  set status = 'failed', completed_at = now(), error_code = left(p_code, 60),
      error_message = left(p_message, 1000), progress = jsonb_build_object('phase', 'failed')
  where s.id = p_scan_id
  returning * into v_scan;
  if not found then
    return;
  end if;
  perform public.br_restore_verification_target(p_scan_id,
    'The check failed, so the finding keeps its previous status. Try again later.');
  if v_scan.kind in ('full', 'repository') then
    perform public.br_notify(v_scan.user_id, 'scan_failed',
      case when v_scan.kind = 'repository' then 'Code check failed' else 'Scan failed' end,
      left(p_message, 300), format('/app/websites/%s/scans/%s', v_scan.website_id, v_scan.id));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Repositories (authenticated)
-- ---------------------------------------------------------------------------
create or replace function public.add_repository(p_website_id uuid, p_owner text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.br_require_user();
  v_limits public.plan_limits;
  v_count integer;
  v_owner text := btrim(coalesce(p_owner, ''));
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\.git$', '');
  v_id uuid;
begin
  if v_owner !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$' or v_name !~ '^[A-Za-z0-9._-]{1,100}$'
     or v_name in ('.', '..') then
    perform public.br_raise('BR_INVALID_INPUT', 'Enter the repository as owner/name, for example acme/shop.');
  end if;
  perform pg_advisory_xact_lock(hashtext('repositories:' || v_user::text));
  if not exists (select 1 from public.websites w where w.id = p_website_id and w.user_id = v_user) then
    perform public.br_raise('BR_NOT_FOUND', 'Website not found.');
  end if;
  v_limits := public.br_plan_limits(v_user);
  select count(*) into v_count from public.website_repositories r where r.user_id = v_user;
  if v_count >= v_limits.max_repositories then
    perform public.br_raise('BR_PLAN_LIMIT', format(
      'Your plan connects up to %s repositories. Remove one first.', v_limits.max_repositories));
  end if;
  if exists (select 1 from public.website_repositories r
             where r.website_id = p_website_id and lower(r.owner) = lower(v_owner) and lower(r.name) = lower(v_name)) then
    perform public.br_raise('BR_INVALID_INPUT', 'That repository is already connected to this website.');
  end if;
  if not public.consume_rate_limit('repository_add', v_user::text, 3600, 20) then
    perform public.br_raise('BR_RATE_LIMITED', 'Too many repositories added recently. Try again in an hour.');
  end if;

  insert into public.website_repositories (user_id, website_id, owner, name, verification_token)
  values (v_user, p_website_id, v_owner, v_name,
          replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
  returning id into v_id;
  perform public.br_audit(v_user, 'repository.added', 'repository', v_id,
    jsonb_build_object('repository', v_owner || '/' || v_name, 'websiteId', p_website_id));
  return v_id;
end;
$$;

-- Removes the connection and its code-check findings (they describe a repository
-- BugRadar no longer checks).
create or replace function public.remove_repository(p_repository_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.br_require_user();
  v_repo public.website_repositories;
begin
  select * into v_repo from public.website_repositories r
  where r.id = p_repository_id and r.user_id = v_user for update;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Repository not found.');
  end if;
  if exists (select 1 from public.scans s
             where s.website_id = v_repo.website_id and s.kind = 'repository'
               and s.status in ('queued', 'running', 'cancel_requested')
               and s.config ->> 'repositoryId' = v_repo.id::text) then
    perform public.br_raise('BR_SCAN_ACTIVE', 'A code check of this repository is running. Cancel it or wait for it to finish.');
  end if;
  delete from public.findings f
  where f.website_id = v_repo.website_id and f.category = 'repository'
    and f.metadata ->> 'repositoryId' = v_repo.id::text;
  delete from public.website_repositories r where r.id = v_repo.id;
  perform public.br_audit(v_user, 'repository.removed', 'repository', v_repo.id,
    jsonb_build_object('repository', v_repo.owner || '/' || v_repo.name, 'websiteId', v_repo.website_id));
end;
$$;

-- Trusted server code calls this after reading bugradar-verification.txt from
-- the repository's default branch and comparing it with the token.
create or replace function public.record_repository_verification(
  p_repository_id uuid, p_verified boolean, p_error text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_repo public.website_repositories;
begin
  update public.website_repositories r
  set verification_status = case
        when p_verified then 'verified'
        when r.verification_status = 'verified' then 'verified' -- a failed re-check never revokes silently
        else 'failed' end,
      verified_at = case when p_verified then now() else r.verified_at end,
      last_checked_at = now(),
      last_error = case when p_verified then null else left(p_error, 500) end
  where r.id = p_repository_id
  returning * into v_repo;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Repository not found.');
  end if;
  perform public.br_audit(v_repo.user_id,
    case when p_verified then 'repository.verified' else 'repository.verification_failed' end,
    'repository', v_repo.id, jsonb_build_object('repository', v_repo.owner || '/' || v_repo.name));
  return v_repo.verification_status;
end;
$$;

create or replace function public.enqueue_repository_scan(
  p_repository_id uuid, p_target_finding_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.br_require_user();
  v_repo public.website_repositories;
  v_limits public.plan_limits;
  v_finding public.findings;
  v_count integer;
  v_last timestamptz;
  v_scan_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('enqueue:' || v_user::text));
  select * into v_repo from public.website_repositories r
  where r.id = p_repository_id and r.user_id = v_user for update;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Repository not found.');
  end if;
  if v_repo.verification_status <> 'verified' then
    perform public.br_raise('BR_NOT_VERIFIED',
      'Commit the verification file to the repository and check it before running a code check.');
  end if;
  v_limits := public.br_plan_limits(v_user);

  if exists (select 1 from public.scans s
             where s.website_id = v_repo.website_id and s.status in ('queued', 'running', 'cancel_requested')) then
    perform public.br_raise('BR_SCAN_ACTIVE', 'A scan of this website is already in progress.');
  end if;
  select count(*) into v_count from public.scans s
  where s.user_id = v_user and s.status in ('queued', 'running', 'cancel_requested');
  if v_count >= v_limits.max_concurrent_scans then
    perform public.br_raise('BR_PLAN_LIMIT', format(
      'Your plan runs %s scan(s) at a time. Wait for the current scan to finish.', v_limits.max_concurrent_scans));
  end if;
  select count(*) into v_count from public.scans s
  where s.user_id = v_user and s.kind = 'repository' and s.requested_at > now() - interval '24 hours';
  if v_count >= v_limits.max_repository_scans_per_day then
    perform public.br_raise('BR_PLAN_LIMIT', format(
      'Your plan allows %s code checks in 24 hours. Try again later.', v_limits.max_repository_scans_per_day));
  end if;
  select max(s.requested_at) into v_last from public.scans s
  where s.website_id = v_repo.website_id and s.kind = 'repository' and s.config ->> 'repositoryId' = v_repo.id::text;
  if p_target_finding_id is null and v_last is not null
     and v_last > now() - make_interval(mins => v_limits.min_minutes_between_scans) then
    perform public.br_raise('BR_TOO_SOON', format(
      'Wait at least %s minutes between code checks of the same repository.', v_limits.min_minutes_between_scans));
  end if;

  if p_target_finding_id is not null then
    select * into v_finding from public.findings f
    where f.id = p_target_finding_id and f.user_id = v_user and f.website_id = v_repo.website_id
      and f.category = 'repository' and f.metadata ->> 'repositoryId' = v_repo.id::text
    for update;
    if not found then
      perform public.br_raise('BR_NOT_FOUND', 'Finding not found.');
    end if;
    if v_finding.status in ('resolved', 'ignored', 'fixed_pending_verification') then
      perform public.br_raise('BR_INVALID_STATE', 'Only open findings can be verified.');
    end if;
  end if;

  insert into public.scans (user_id, website_id, kind, target_finding_id, config)
  values (v_user, v_repo.website_id, 'repository', p_target_finding_id, jsonb_strip_nulls(jsonb_build_object(
    'repositoryId', v_repo.id,
    'provider', v_repo.provider,
    'owner', v_repo.owner,
    'name', v_repo.name,
    'targetFingerprint', v_finding.fingerprint,
    'targetDetector', v_finding.detector,
    'previousStatus', v_finding.status
  )))
  returning id into v_scan_id;
  insert into public.scan_jobs (scan_id, user_id) values (v_scan_id, v_user);

  if p_target_finding_id is not null then
    update public.findings f set status = 'fixed_pending_verification' where f.id = v_finding.id;
    insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, scan_id)
    values (v_user, v_finding.id, 'user', 'verification_requested', v_finding.status,
            'fixed_pending_verification', v_scan_id);
  end if;
  perform public.br_audit(v_user, 'scan.requested', 'scan', v_scan_id,
    jsonb_build_object('kind', 'repository', 'websiteId', v_repo.website_id, 'repositoryId', v_repo.id));
  return v_scan_id;
end;
$$;

-- Code findings are re-checked by a new code check, not a page visit.
create or replace function public.enqueue_scan(
  p_website_id uuid, p_kind text default 'full', p_target_finding_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.br_require_user();
  v_site public.websites;
  v_limits public.plan_limits;
  v_finding public.findings;
  v_count integer;
  v_last timestamptz;
  v_scan_id uuid;
begin
  if p_kind not in ('full', 'verification') then
    perform public.br_raise('BR_INVALID_INPUT', 'Unknown scan type.');
  end if;
  perform pg_advisory_xact_lock(hashtext('enqueue:' || v_user::text));

  select * into v_site from public.websites w where w.id = p_website_id and w.user_id = v_user for update;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Website not found.');
  end if;
  if v_site.verification_status <> 'verified' then
    perform public.br_raise('BR_NOT_VERIFIED', 'Verify that you control this domain before scanning it.');
  end if;
  v_limits := public.br_plan_limits(v_user);

  if exists (select 1 from public.scans s
             where s.website_id = p_website_id and s.status in ('queued', 'running', 'cancel_requested')) then
    perform public.br_raise('BR_SCAN_ACTIVE', 'A scan of this website is already in progress.');
  end if;
  select count(*) into v_count from public.scans s
  where s.user_id = v_user and s.status in ('queued', 'running', 'cancel_requested');
  if v_count >= v_limits.max_concurrent_scans then
    perform public.br_raise('BR_PLAN_LIMIT', format(
      'Your plan runs %s scan(s) at a time. Wait for the current scan to finish.', v_limits.max_concurrent_scans));
  end if;

  if p_kind = 'full' then
    select count(*) into v_count from public.scans s
    where s.user_id = v_user and s.kind = 'full' and s.requested_at > now() - interval '24 hours';
    if v_count >= v_limits.max_scans_per_day then
      perform public.br_raise('BR_PLAN_LIMIT', format(
        'Your plan allows %s scans in 24 hours. Try again later.', v_limits.max_scans_per_day));
    end if;
    select max(s.requested_at) into v_last from public.scans s
    where s.website_id = p_website_id and s.kind = 'full';
    if v_last is not null and v_last > now() - make_interval(mins => v_limits.min_minutes_between_scans) then
      perform public.br_raise('BR_TOO_SOON', format(
        'Wait at least %s minutes between scans of the same website.', v_limits.min_minutes_between_scans));
    end if;
  else
    if p_target_finding_id is null then
      perform public.br_raise('BR_INVALID_INPUT', 'Choose the finding to verify.');
    end if;
    select * into v_finding from public.findings f
    where f.id = p_target_finding_id and f.website_id = p_website_id and f.user_id = v_user
    for update;
    if not found then
      perform public.br_raise('BR_NOT_FOUND', 'Finding not found.');
    end if;
    if v_finding.category = 'repository' then
      perform public.br_raise('BR_INVALID_INPUT', 'Code findings are verified by running a new code check.');
    end if;
    if v_finding.status in ('resolved', 'ignored', 'fixed_pending_verification') then
      perform public.br_raise('BR_INVALID_STATE', 'Only open findings can be verified.');
    end if;
    select count(*) into v_count from public.scans s
    where s.user_id = v_user and s.kind = 'verification' and s.requested_at > now() - interval '24 hours';
    if v_count >= v_limits.max_verification_scans_per_day then
      perform public.br_raise('BR_PLAN_LIMIT', format(
        'Your plan allows %s fix verifications in 24 hours.', v_limits.max_verification_scans_per_day));
    end if;
  end if;

  insert into public.scans (user_id, website_id, kind, target_finding_id, config)
  values (v_user, p_website_id, p_kind, p_target_finding_id, jsonb_strip_nulls(jsonb_build_object(
    'origin', v_site.origin,
    'hostname', v_site.hostname,
    'maxPages', least(v_site.max_pages, v_limits.max_pages_per_scan),
    'respectRobots', v_site.respect_robots,
    'targetUrl', v_finding.url,
    'targetFingerprint', v_finding.fingerprint,
    'targetDetector', v_finding.detector,
    'targetMetadata', v_finding.metadata,
    'previousStatus', v_finding.status
  )))
  returning id into v_scan_id;

  insert into public.scan_jobs (scan_id, user_id) values (v_scan_id, v_user);

  if p_kind = 'verification' then
    update public.findings f set status = 'fixed_pending_verification' where f.id = v_finding.id;
    insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, scan_id)
    values (v_user, v_finding.id, 'user', 'verification_requested', v_finding.status,
            'fixed_pending_verification', v_scan_id);
  end if;

  perform public.br_audit(v_user, 'scan.requested', 'scan', v_scan_id,
    jsonb_build_object('kind', p_kind, 'websiteId', p_website_id));
  return v_scan_id;
end;
$$;

create or replace function public.get_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.br_require_user();
  v_limits public.plan_limits;
begin
  v_limits := public.br_plan_limits(v_user);
  return jsonb_build_object(
    'plan', v_limits.plan,
    'planLabel', v_limits.label,
    'limits', to_jsonb(v_limits) - 'plan' - 'label',
    'websites', (select count(*) from public.websites w where w.user_id = v_user),
    'verifiedWebsites', (select count(*) from public.websites w
                         where w.user_id = v_user and w.verification_status = 'verified'),
    'repositories', (select count(*) from public.website_repositories r where r.user_id = v_user),
    'scansToday', (select count(*) from public.scans s
                   where s.user_id = v_user and s.kind = 'full' and s.requested_at > now() - interval '24 hours'),
    'verificationScansToday', (select count(*) from public.scans s
                   where s.user_id = v_user and s.kind = 'verification' and s.requested_at > now() - interval '24 hours'),
    'repositoryScansToday', (select count(*) from public.scans s
                   where s.user_id = v_user and s.kind = 'repository' and s.requested_at > now() - interval '24 hours'),
    'activeScans', (select count(*) from public.scans s
                    where s.user_id = v_user and s.status in ('queued', 'running', 'cancel_requested'))
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Worker (service_role)
-- ---------------------------------------------------------------------------
create or replace function public.complete_scan_job(
  p_job_id uuid, p_worker_id text, p_outcome text, p_summary jsonb, p_error_message text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.scan_jobs;
  v_scan public.scans;
begin
  if p_outcome not in ('completed', 'partial', 'cancelled') then
    perform public.br_raise('BR_INVALID_INPUT', 'Unknown outcome.');
  end if;
  select * into v_job from public.scan_jobs j where j.id = p_job_id for update;
  if not found or v_job.status <> 'running' or v_job.worker_id is distinct from p_worker_id then
    perform public.br_raise('BR_LEASE_LOST', 'This worker no longer owns the job.');
  end if;

  update public.scan_jobs j
  set status = case when p_outcome = 'cancelled' then 'cancelled' else 'succeeded' end,
      lease_expires_at = null, last_error = null
  where j.id = p_job_id;

  update public.scans s
  set status = p_outcome, summary = p_summary, completed_at = now(),
      error_code = case when p_outcome = 'cancelled' then 'CANCELLED' else null end,
      error_message = left(p_error_message, 1000),
      progress = jsonb_build_object('phase', case when p_outcome = 'cancelled' then 'cancelled' else 'done' end)
  where s.id = v_job.scan_id
  returning * into v_scan;

  if p_outcome = 'cancelled' then
    perform public.br_restore_verification_target(v_scan.id,
      'The check was cancelled, so the finding keeps its previous status.');
  elsif v_scan.kind = 'full' then
    perform public.br_notify(
      v_scan.user_id,
      case when p_outcome = 'partial' then 'scan_partial' else 'scan_completed' end,
      case when p_outcome = 'partial' then 'Scan partially completed' else 'Scan completed' end,
      format('%s pages tested, %s new findings, %s seen again.',
        coalesce(p_summary ->> 'pagesTested', '0'), coalesce(p_summary ->> 'findingsCreated', '0'),
        coalesce(p_summary ->> 'findingsUpdated', '0')),
      format('/app/websites/%s/scans/%s', v_scan.website_id, v_scan.id));
  elsif v_scan.kind = 'repository' and v_scan.target_finding_id is null then
    perform public.br_notify(
      v_scan.user_id,
      case when p_outcome = 'partial' then 'scan_partial' else 'scan_completed' end,
      case when p_outcome = 'partial' then 'Code check partially completed' else 'Code check completed' end,
      format('%s: %s files read, %s new findings, %s resolved.',
        coalesce(v_scan.config ->> 'owner', '') || '/' || coalesce(v_scan.config ->> 'name', ''),
        coalesce(p_summary #>> '{repository,filesScanned}', '0'), coalesce(p_summary ->> 'findingsCreated', '0'),
        coalesce(p_summary ->> 'findingsResolved', '0')),
      format('/app/websites/%s/scans/%s', v_scan.website_id, v_scan.id));
  end if;
end;
$$;

-- Same as before, plus the lab performance metrics per page.
create or replace function public.record_discovered_pages(p_scan_id uuid, p_pages jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scan public.scans;
  v_count integer;
begin
  select * into v_scan from public.scans s where s.id = p_scan_id;
  if not found then
    perform public.br_raise('BR_NOT_FOUND', 'Scan not found.');
  end if;
  if jsonb_typeof(p_pages) <> 'array' then
    perform public.br_raise('BR_INVALID_INPUT', 'Pages must be an array.');
  end if;

  insert into public.discovered_pages
    (user_id, website_id, scan_id, url, normalized_url, status_code, final_url, depth, title,
     tested, skip_reason, load_ms, findings_count, metrics)
  select distinct on (p ->> 'normalizedUrl')
    v_scan.user_id, v_scan.website_id, p_scan_id,
    left(p ->> 'url', 2048), left(p ->> 'normalizedUrl', 2048),
    nullif(p ->> 'statusCode', '')::integer, left(p ->> 'finalUrl', 2048),
    coalesce(nullif(p ->> 'depth', '')::integer, 0), left(p ->> 'title', 300),
    coalesce((p ->> 'tested')::boolean, false), left(p ->> 'skipReason', 200),
    nullif(p ->> 'loadMs', '')::integer, coalesce(nullif(p ->> 'findingsCount', '')::integer, 0),
    case when jsonb_typeof(p -> 'metrics') = 'object' and pg_column_size(p -> 'metrics') <= 2048
         then p -> 'metrics' end
  from jsonb_array_elements(p_pages) with ordinality as t(p, ord)
  where p ->> 'url' is not null and p ->> 'normalizedUrl' is not null and t.ord <= 1000
  order by p ->> 'normalizedUrl', t.ord
  on conflict (scan_id, normalized_url) do update
  set status_code = excluded.status_code, final_url = excluded.final_url, title = excluded.title,
      tested = excluded.tested, skip_reason = excluded.skip_reason, load_ms = excluded.load_ms,
      findings_count = excluded.findings_count, metrics = excluded.metrics;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- After a code check's findings are stored: resolve this repository's
-- findings the check no longer saw (only for parts that ran completely), and
-- settle a "Verify fix" request. Returns { resolved, verification }.
create or replace function public.finalize_repository_scan(
  p_scan_id uuid, p_files_complete boolean, p_dependencies_checked boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scan public.scans;
  v_finding public.findings;
  v_repo text;
  v_resolved integer := 0;
  v_verdict text := null;
  v_checked boolean;
begin
  select * into v_scan from public.scans s where s.id = p_scan_id;
  if not found or v_scan.kind <> 'repository' then
    perform public.br_raise('BR_INVALID_STATE', 'Not a code check.');
  end if;
  v_repo := v_scan.config ->> 'repositoryId';

  with gone as (
    update public.findings f
    set status = 'resolved', resolved_at = now()
    where f.website_id = v_scan.website_id and f.category = 'repository'
      and f.metadata ->> 'repositoryId' = v_repo
      and f.status in ('open', 'acknowledged', 'in_progress', 'reopened')
      and f.last_scan_id is distinct from p_scan_id
      and f.id is distinct from v_scan.target_finding_id
      and case when f.detector = 'repo-vulnerable-dependency' then p_dependencies_checked else p_files_complete end
    returning f.id, f.user_id, f.status
  ), events as (
    insert into public.finding_events (user_id, finding_id, actor, event_type, to_status, scan_id, note)
    select g.user_id, g.id, 'system', 'resolved_not_seen', 'resolved', p_scan_id,
           'The latest code check no longer found this.'
    from gone g
    returning 1
  )
  select count(*) into v_resolved from events;

  if v_scan.target_finding_id is not null then
    select * into v_finding from public.findings f where f.id = v_scan.target_finding_id for update;
    if found and v_finding.status = 'fixed_pending_verification' then
      v_checked := case when v_finding.detector = 'repo-vulnerable-dependency'
                        then p_dependencies_checked else p_files_complete end;
      if v_finding.last_scan_id = p_scan_id then
        update public.findings f set status = 'reopened', resolved_at = null where f.id = v_finding.id;
        insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, scan_id, note)
        values (v_scan.user_id, v_finding.id, 'system', 'verification_failed', 'fixed_pending_verification',
                'reopened', p_scan_id, 'The code check found the issue again.');
        perform public.br_notify(v_scan.user_id, 'verification_failed', 'Fix not verified',
          'Still present: ' || left(v_finding.title, 150), '/app/issues/' || v_finding.id::text);
        v_verdict := 'reopened';
      elsif v_checked then
        update public.findings f set status = 'resolved', resolved_at = now() where f.id = v_finding.id;
        insert into public.finding_events (user_id, finding_id, actor, event_type, from_status, to_status, scan_id, note)
        values (v_scan.user_id, v_finding.id, 'system', 'verification_passed', 'fixed_pending_verification',
                'resolved', p_scan_id, 'The code check did not find the issue.');
        perform public.br_notify(v_scan.user_id, 'verification_passed', 'Fix verified',
          'Resolved: ' || left(v_finding.title, 150), '/app/issues/' || v_finding.id::text);
        v_verdict := 'resolved';
      else
        perform public.br_restore_verification_target(p_scan_id,
          'Part of the code check could not run, so the finding keeps its previous status. Try again later.');
        v_verdict := 'inconclusive';
      end if;
    end if;
  end if;

  return jsonb_build_object('resolved', v_resolved, 'verification', v_verdict);
end;
$$;

-- ---------------------------------------------------------------------------
-- Execute privileges (new functions; redefined ones keep their grants).
-- ---------------------------------------------------------------------------
revoke execute on function public.add_repository(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.remove_repository(uuid) from public, anon, authenticated;
revoke execute on function public.enqueue_repository_scan(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.record_repository_verification(uuid, boolean, text) from public, anon, authenticated;
revoke execute on function public.finalize_repository_scan(uuid, boolean, boolean) from public, anon, authenticated;

grant execute on function public.add_repository(uuid, text, text) to authenticated;
grant execute on function public.remove_repository(uuid) to authenticated;
grant execute on function public.enqueue_repository_scan(uuid, uuid) to authenticated;
grant execute on function public.record_repository_verification(uuid, boolean, text) to service_role;
grant execute on function public.finalize_repository_scan(uuid, boolean, boolean) to service_role;
