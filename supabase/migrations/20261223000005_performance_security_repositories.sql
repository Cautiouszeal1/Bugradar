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
