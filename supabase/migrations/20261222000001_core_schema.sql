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
