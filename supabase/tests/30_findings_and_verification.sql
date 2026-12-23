-- Finding deduplication, evidence retention, reopening and fix verification.
begin;

insert into auth.users (id, email) values ('00000000-0000-4000-8000-00000000000a', 'a@example.test');
select tests.make_verified_site('00000000-0000-4000-8000-00000000000a', 'https://a-site.com');

-- Helper: run one full scan as the worker and return its id.
create temporary table runs (n integer, scan_id uuid, job_id uuid) on commit drop;
grant all on runs to anon, authenticated, service_role;
create or replace function pg_temp.new_scan(p_n integer) returns uuid language plpgsql as $$
declare v_scan uuid; v_job uuid;
begin
  update public.scans set requested_at = now() - interval '1 hour';
  perform tests.as_user('00000000-0000-4000-8000-00000000000a');
  v_scan := public.enqueue_scan((select id from public.websites limit 1));
  perform tests.as_service();
  select job_id into v_job from public.claim_scan_job('w', 60);
  reset role;
  insert into runs values (p_n, v_scan, v_job);
  return v_scan;
end $$;
create or replace function pg_temp.finish(p_n integer) returns void language plpgsql as $$
begin
  perform tests.as_service();
  perform public.complete_scan_job((select job_id from runs where n = p_n), 'w', 'completed', '{}'::jsonb);
  reset role;
end $$;

select pg_temp.new_scan(1);
select tests.as_service();
select tests.assert((public.upsert_findings((select scan_id from runs where n = 1), jsonb_build_array(
    tests.finding('f1', 'https://a-site.com/', 'javascript', 'u/w/s1/shared.jpg'),
    tests.finding('f2', 'https://a-site.com/about', 'javascript', 'u/w/s1/shared.jpg')
  )) ->> 'created')::int = 2, 'two findings created');
-- Re-sending the same scan's findings updates instead of duplicating.
select tests.assert((public.upsert_findings((select scan_id from runs where n = 1), jsonb_build_array(
    tests.finding('f1', 'https://a-site.com/', 'javascript', 'u/w/s1/shared.jpg'))) ->> 'updated')::int = 1,
  'same fingerprint updates');
select tests.assert((select count(*) from public.findings) = 2, 'no duplicate findings');
select tests.assert((select count(*) from public.finding_evidence where finding_id =
  (select id from public.findings where title like '%f1')) = 1, 'evidence for a scan is replaced, not duplicated');
select tests.expect_error(format('select public.upsert_findings(%L, %L::jsonb)',
  (select scan_id from runs where n = 1), '[{"fingerprint": "nope", "url": "https://a-site.com/"}]'), 'BR_INVALID_INPUT');
select tests.assert(public.record_discovered_pages((select scan_id from runs where n = 1),
  '[{"url": "https://a-site.com/", "normalizedUrl": "https://a-site.com/", "tested": true, "statusCode": 200},
    {"url": "https://a-site.com/#x", "normalizedUrl": "https://a-site.com/", "tested": true},
    {"url": "https://a-site.com/about", "normalizedUrl": "https://a-site.com/about", "tested": false, "skipReason": "robots"}]'::jsonb)
  = 2, 'discovered pages deduplicated by normalized URL');
reset role;
select pg_temp.finish(1);

-- Scans 2-4 see f1 again; evidence is kept for the three most recent scans only.
create temporary table stale (n integer, paths jsonb) on commit drop;
grant all on stale to anon, authenticated, service_role;
do $$
declare i integer;
begin
  for i in 2..4 loop
    perform pg_temp.new_scan(i);
    perform tests.as_service();
    insert into stale values (i, public.upsert_findings((select scan_id from runs where n = i), jsonb_build_array(
      tests.finding('f1', 'https://a-site.com/', 'javascript', format('u/w/s%s/f1.jpg', i)))) -> 'stalePaths');
    reset role;
    perform pg_temp.finish(i);
  end loop;
end $$;
select tests.assert((select occurrence_count from public.findings where title like '%f1') = 5, 'occurrence count tracks detections');
select tests.assert((select count(distinct scan_id) from public.finding_evidence where finding_id =
  (select id from public.findings where title like '%f1')) = 3, 'evidence kept for three most recent scans');
select tests.assert((select paths from stale where n = 4) = '[]'::jsonb,
  'shared screenshot still referenced by f2 is not reported as stale');
select tests.assert((select first_scan_id from public.findings where title like '%f1') = (select scan_id from runs where n = 1)
  and (select last_scan_id from public.findings where title like '%f1') = (select scan_id from runs where n = 4),
  'first/last scan tracked');

-- A resolved finding that comes back is reopened automatically.
select tests.as_user('00000000-0000-4000-8000-00000000000a');
select public.set_finding_status((select id from public.findings where title like '%f2'), 'resolved', 'Fixed in v2');
select tests.expect_error(format('select public.set_finding_status(%L, %L)',
  (select id from public.findings where title like '%f2'), 'reopened'), 'BR_INVALID_INPUT');
reset role;
select pg_temp.new_scan(5);
select tests.as_service();
select tests.assert((public.upsert_findings((select scan_id from runs where n = 5), jsonb_build_array(
  tests.finding('f2', 'https://a-site.com/about'))) ->> 'reopened')::int = 1, 'resolved finding reopened');
reset role;
select pg_temp.finish(5);
select tests.assert((select status from public.findings where title like '%f2') = 'reopened', 'status is reopened');
select tests.assert((select count(*) from public.finding_events where event_type = 'reopened') = 1, 'reopen event logged');

-- Verify fix: not reproduced -> resolved.
update public.scans set requested_at = now() - interval '1 hour';
select tests.as_user('00000000-0000-4000-8000-00000000000a');
create temporary table vs (n integer, scan_id uuid) on commit drop;
grant all on vs to anon, authenticated, service_role;
insert into vs values (1, public.enqueue_scan((select id from public.websites limit 1), 'verification',
  (select id from public.findings where title like '%f1')));
select tests.assert((select status from public.findings where title like '%f1') = 'fixed_pending_verification',
  'Verify fix sets fixed_pending_verification');
select tests.expect_error(format('select public.set_finding_status(%L, %L)',
  (select id from public.findings where title like '%f1'), 'open'), 'BR_INVALID_STATE');
reset role;
select tests.as_service();
select tests.assert((select kind from public.claim_scan_job('w', 60)) = 'verification', 'verification job claimed');
select tests.assert(public.finalize_verification((select scan_id from vs where n = 1), false) = 'resolved', 'fix verified');
reset role;
select tests.assert((select status from public.findings where title like '%f1') = 'resolved', 'finding resolved');
select tests.assert((select count(*) from public.notifications where type = 'verification_passed') = 1, 'verification notification');
select tests.as_service();
select public.complete_scan_job((select j.id from public.scan_jobs j where j.scan_id = (select scan_id from vs where n = 1)),
  'w', 'completed', '{}'::jsonb);
reset role;

-- Verify fix: reproduced -> reopened.
select tests.as_user('00000000-0000-4000-8000-00000000000a');
select public.set_finding_status((select id from public.findings where title like '%f1'), 'in_progress');
insert into vs values (2, public.enqueue_scan((select id from public.websites limit 1), 'verification',
  (select id from public.findings where title like '%f1')));
reset role;
select tests.as_service();
select public.claim_scan_job('w', 60);
select tests.assert(public.finalize_verification((select scan_id from vs where n = 2), true) = 'reopened', 'still present');
select public.complete_scan_job((select j.id from public.scan_jobs j where j.scan_id = (select scan_id from vs where n = 2)),
  'w', 'completed', '{}'::jsonb);
reset role;
select tests.assert((select status from public.findings where title like '%f1') = 'reopened', 'finding reopened');

-- Verify fix: page could not be checked -> previous status restored.
select tests.as_user('00000000-0000-4000-8000-00000000000a');
select public.set_finding_status((select id from public.findings where title like '%f1'), 'acknowledged');
insert into vs values (3, public.enqueue_scan((select id from public.websites limit 1), 'verification',
  (select id from public.findings where title like '%f1')));
reset role;
select tests.as_service();
select public.claim_scan_job('w', 60);
select tests.assert(public.finalize_verification((select scan_id from vs where n = 3), null) = 'inconclusive', 'inconclusive');
reset role;
select tests.assert((select status from public.findings where title like '%f1') = 'acknowledged', 'previous status restored');

-- A verification scan that fails also restores the previous status.
select tests.as_service();
select tests.assert(public.fail_scan_job((select j.id from public.scan_jobs j where j.scan_id = (select scan_id from vs where n = 3)),
  'w', 'NAV', 'x', false) = 'dead', 'non-retryable failure');
reset role;
select tests.assert((select status from public.scans where id = (select scan_id from vs where n = 3)) = 'failed', 'scan failed');

rollback;
select 'ok: 30_findings_and_verification' as result;
