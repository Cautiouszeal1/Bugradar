-- Code checks for repositories, resolution of findings that disappear, fix
-- verification through a code check, and per-page performance metrics.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000c1', 'c1@example.test'),
  ('00000000-0000-4000-8000-0000000000c2', 'c2@example.test');
select tests.make_verified_site('00000000-0000-4000-8000-0000000000c1', 'https://c1-site.com');
select tests.make_verified_site('00000000-0000-4000-8000-0000000000c2', 'https://c2-site.com');

create temporary table ids (k text primary key, v uuid) on commit drop;
grant all on ids to anon, authenticated, service_role;
insert into ids select 'site1', id from public.websites where origin = 'https://c1-site.com';
insert into ids select 'site2', id from public.websites where origin = 'https://c2-site.com';

-- A repository finding payload as the worker would send it.
create or replace function tests.repo_finding(p_seed text, p_detector text, p_repo uuid) returns jsonb
language sql as $$
  select jsonb_build_object(
    'detector', p_detector, 'category', 'repository', 'title', 'Code finding ' || p_seed,
    'description', 'Found in a file', 'severity', 'high', 'confidence', 'likely',
    'url', 'https://github.com/acme/shop/blob/HEAD/' || p_seed, 'normalizedUrl', 'https://github.com/acme/shop/blob/HEAD/' || p_seed,
    'fingerprint', left(encode(sha256(convert_to(p_seed, 'UTF8')), 'hex'), 40),
    'reproductionSteps', jsonb_build_array('Open ' || p_seed),
    'metadata', jsonb_build_object('repositoryId', p_repo, 'path', p_seed),
    'evidence', jsonb_build_array(jsonb_build_object('kind', 'code', 'summary', p_seed || ':1')))
$$;
-- Claim the next job as the worker and return its id.
create or replace function pg_temp.claim() returns uuid language plpgsql as $$
declare v uuid;
begin
  perform tests.as_service();
  select job_id into v from public.claim_scan_job('w', 60);
  reset role;
  return v;
end $$;
create or replace function pg_temp.repo_scan(p_finding uuid default null) returns uuid language plpgsql as $$
declare v uuid;
begin
  update public.scans set requested_at = now() - interval '1 hour';
  perform tests.as_user('00000000-0000-4000-8000-0000000000c1');
  v := public.enqueue_repository_scan((select ids.v from ids where k = 'repo'), p_finding);
  reset role;
  return v;
end $$;

-- 1. Connecting repositories -------------------------------------------------
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
select tests.expect_error($q$select public.add_repository((select v from ids where k = 'site1'), 'acme', '../etc')$q$,
  'BR_INVALID_INPUT');
insert into ids values ('repo', public.add_repository((select v from ids where k = 'site1'), ' acme ', 'shop.git'));
select tests.assert((select owner || '/' || name from public.website_repositories) = 'acme/shop',
  'owner trimmed and .git dropped');
select tests.assert((select verification_token ~ '^[a-f0-9]{64}$' and verification_status = 'pending'
                     from public.website_repositories), 'pending with a 64-hex token');
select tests.expect_error($q$select public.add_repository((select v from ids where k = 'site1'), 'ACME', 'Shop')$q$,
  'BR_INVALID_INPUT');
select tests.expect_error($q$select public.add_repository((select v from ids where k = 'site2'), 'acme', 'other')$q$,
  'BR_NOT_FOUND');
select public.add_repository((select v from ids where k = 'site1'), 'acme', 'two');
select public.add_repository((select v from ids where k = 'site1'), 'acme', 'three');
select tests.expect_error($q$select public.add_repository((select v from ids where k = 'site1'), 'acme', 'four')$q$,
  'BR_PLAN_LIMIT');
select tests.expect_error($q$insert into public.website_repositories (user_id, website_id, owner, name, verification_token)
  values ('00000000-0000-4000-8000-0000000000c1', (select v from ids where k = 'site1'), 'a', 'b', repeat('a', 64))$q$, '42501');
select tests.expect_error($q$update public.website_repositories set verification_status = 'verified', verified_at = now()$q$, '42501');
select tests.expect_error($q$select public.record_repository_verification((select v from ids where k = 'repo'), true)$q$, '42501');
select tests.expect_error($q$select public.enqueue_repository_scan((select v from ids where k = 'repo'))$q$, 'BR_NOT_VERIFIED');
select tests.assert((public.get_usage() ->> 'repositories')::int = 3, 'usage counts repositories');
reset role;

select tests.as_user('00000000-0000-4000-8000-0000000000c2');
select tests.assert((select count(*) from public.website_repositories) = 0, 'other users see no repositories');
select tests.expect_error($q$select public.enqueue_repository_scan((select v from ids where k = 'repo'))$q$, 'BR_NOT_FOUND');
select tests.expect_error($q$select public.remove_repository((select v from ids where k = 'repo'))$q$, 'BR_NOT_FOUND');
reset role;

select tests.as_service();
select tests.assert(public.record_repository_verification((select v from ids where k = 'repo'), false,
  'File not found') = 'failed', 'failed check recorded');
select tests.assert(public.record_repository_verification((select v from ids where k = 'repo'), true) = 'verified',
  'ownership verified');
reset role;
select tests.assert((select last_error is null and verified_at is not null from public.website_repositories
                     where id = (select v from ids where k = 'repo')), 'verified state stored');

-- 2. A code check: findings, completion notice ---------------------------------
insert into ids values ('scan1', pg_temp.repo_scan());
select tests.assert((select kind = 'repository' and config ->> 'owner' = 'acme' and config ->> 'repositoryId' = (select v from ids where k = 'repo')::text
                     from public.scans where id = (select v from ids where k = 'scan1')), 'repository scan queued with its config');
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
select tests.expect_error($q$select public.enqueue_repository_scan((select v from ids where k = 'repo'))$q$, 'BR_SCAN_ACTIVE');
select tests.expect_error($q$select public.remove_repository((select v from ids where k = 'repo'))$q$, 'BR_SCAN_ACTIVE');
reset role;
insert into ids values ('job1', pg_temp.claim());
select tests.as_service();
select public.upsert_findings((select v from ids where k = 'scan1'), jsonb_build_array(
  tests.repo_finding('secret.js', 'repo-secret', (select v from ids where k = 'repo')),
  tests.repo_finding('render.js', 'repo-code:dangerous-html', (select v from ids where k = 'repo')),
  tests.repo_finding('package-lock.json', 'repo-vulnerable-dependency', (select v from ids where k = 'repo'))));
select tests.assert((public.finalize_repository_scan((select v from ids where k = 'scan1'), true, true) ->> 'resolved')::int = 0,
  'nothing to resolve on the first check');
select public.complete_scan_job((select v from ids where k = 'job1'), 'w', 'completed',
  '{"findingsCreated": 3, "findingsResolved": 0, "repository": {"filesScanned": 12}}'::jsonb);
reset role;
select tests.assert((select count(*) from public.finding_evidence where kind = 'code') = 3, 'code evidence stored');
select tests.assert((select body from public.notifications where title = 'Code check completed')
  = 'acme/shop: 12 files read, 3 new findings, 0 resolved.', 'completion notice for the code check');

-- 3. Findings that disappear are resolved, but only for parts that ran completely.
insert into ids values ('scan2', pg_temp.repo_scan());
insert into ids values ('job2', pg_temp.claim());
select tests.as_service();
select public.upsert_findings((select v from ids where k = 'scan2'), jsonb_build_array(
  tests.repo_finding('render.js', 'repo-code:dangerous-html', (select v from ids where k = 'repo'))));
select tests.assert((public.finalize_repository_scan((select v from ids where k = 'scan2'), true, false) ->> 'resolved')::int = 1,
  'secret resolved; dependency kept because the database was unreachable');
select public.complete_scan_job((select v from ids where k = 'job2'), 'w', 'partial', '{}'::jsonb);
reset role;
select tests.assert((select status from public.findings where detector = 'repo-secret') = 'resolved', 'secret resolved');
select tests.assert((select status from public.findings where detector = 'repo-vulnerable-dependency') = 'open',
  'dependency still open');
select tests.assert((select count(*) from public.finding_events where event_type = 'resolved_not_seen') = 1,
  'resolution recorded in the history');

-- 4. Verify fix through a code check ----------------------------------------------
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
select tests.expect_error(format('select public.enqueue_scan(%L, %L, %L)', (select v from ids where k = 'site1'),
  'verification', (select id from public.findings where detector = 'repo-code:dangerous-html')), 'BR_INVALID_INPUT');
reset role;
insert into ids values ('scan3', pg_temp.repo_scan((select id from public.findings where detector = 'repo-code:dangerous-html')));
select tests.assert((select status from public.findings where detector = 'repo-code:dangerous-html')
  = 'fixed_pending_verification', 'pending while the code check runs');
insert into ids values ('job3', pg_temp.claim());
select tests.as_service();
select public.upsert_findings((select v from ids where k = 'scan3'), jsonb_build_array(
  tests.repo_finding('render.js', 'repo-code:dangerous-html', (select v from ids where k = 'repo'))));
select tests.assert(public.finalize_repository_scan((select v from ids where k = 'scan3'), true, true) ->> 'verification'
  = 'reopened', 'still present: reopened');
select public.complete_scan_job((select v from ids where k = 'job3'), 'w', 'completed', '{}'::jsonb);
reset role;

-- Inconclusive when the files couldn't all be read.
insert into ids values ('scan4', pg_temp.repo_scan((select id from public.findings where detector = 'repo-code:dangerous-html')));
insert into ids values ('job4', pg_temp.claim());
select tests.as_service();
select tests.assert(public.finalize_repository_scan((select v from ids where k = 'scan4'), false, false) ->> 'verification'
  = 'inconclusive', 'no verdict from an incomplete check');
select public.complete_scan_job((select v from ids where k = 'job4'), 'w', 'partial', '{}'::jsonb);
reset role;
select tests.assert((select status from public.findings where detector = 'repo-code:dangerous-html') = 'reopened',
  'previous status restored');

-- Cancelling a verification restores the status too.
insert into ids values ('scan5', pg_temp.repo_scan((select id from public.findings where detector = 'repo-code:dangerous-html')));
insert into ids values ('job5', pg_temp.claim());
select tests.as_service();
select public.complete_scan_job((select v from ids where k = 'job5'), 'w', 'cancelled', '{}'::jsonb);
reset role;
select tests.assert((select status from public.findings where detector = 'repo-code:dangerous-html') = 'reopened',
  'cancelled verification restores the status');

-- Fixed: the check no longer sees it.
insert into ids values ('scan6', pg_temp.repo_scan((select id from public.findings where detector = 'repo-code:dangerous-html')));
insert into ids values ('job6', pg_temp.claim());
select tests.as_service();
select tests.assert(public.finalize_repository_scan((select v from ids where k = 'scan6'), true, true) ->> 'verification'
  = 'resolved', 'gone: resolved');
select public.complete_scan_job((select v from ids where k = 'job6'), 'w', 'completed', '{}'::jsonb);
select tests.expect_error(format('select public.finalize_repository_scan(%L, true, true)',
  (select id from public.scans where kind <> 'repository' limit 1)), 'BR_INVALID_STATE');
reset role;
select tests.assert((select count(*) from public.notifications where title = 'Fix verified') = 1, 'fix verified notice');
select tests.assert((select count(*) from public.notifications where title = 'Code check completed') = 1,
  'verification checks do not send a second completion notice');
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
select tests.assert((public.get_usage() ->> 'repositoryScansToday')::int = 6, 'usage counts code checks');
reset role;

-- 5. Performance metrics per page ---------------------------------------------------
update public.scans set requested_at = now() - interval '1 hour';
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
insert into ids values ('scan7', public.enqueue_scan((select v from ids where k = 'site1')));
reset role;
select pg_temp.claim();
select tests.as_service();
select public.record_discovered_pages((select v from ids where k = 'scan7'), jsonb_build_array(
  jsonb_build_object('url', 'https://c1-site.com/', 'normalizedUrl', 'https://c1-site.com/', 'tested', true,
    'metrics', jsonb_build_object('score', 72, 'lcpMs', 3100, 'cls', 0.12)),
  jsonb_build_object('url', 'https://c1-site.com/big', 'normalizedUrl', 'https://c1-site.com/big', 'tested', true,
    'metrics', jsonb_build_object('junk', repeat('x', 5000))),
  jsonb_build_object('url', 'https://c1-site.com/none', 'normalizedUrl', 'https://c1-site.com/none', 'tested', true)));
reset role;
select tests.assert((select metrics ->> 'lcpMs' from public.discovered_pages where url = 'https://c1-site.com/') = '3100',
  'metrics stored');
select tests.assert((select metrics is null from public.discovered_pages where url = 'https://c1-site.com/big'),
  'oversized metrics dropped');

-- 6. Removing a repository deletes its code findings ---------------------------
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
select public.remove_repository((select v from ids where k = 'repo'));
select tests.assert((select count(*) from public.findings where category = 'repository') = 0, 'code findings removed');
select tests.assert((select count(*) from public.website_repositories) = 2, 'other repositories kept');
reset role;
select tests.assert((select count(*) from public.audit_logs where action like 'repository.%') >= 6, 'repository actions audited');

rollback;
