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
