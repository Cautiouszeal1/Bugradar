-- RLS isolation, column-level grants and function privileges.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000000a', 'a@example.test'),
  ('00000000-0000-4000-8000-00000000000b', 'b@example.test');

select tests.assert((select count(*) from public.profiles) = 2, 'profiles created by trigger');

-- User A registers a website through the Data API (direct insert).
select tests.as_user('00000000-0000-4000-8000-00000000000a');
insert into public.websites (user_id, name, origin, hostname)
values ('00000000-0000-4000-8000-00000000000a', 'A site', 'https://a-site.com', 'a-site.com');
select tests.assert((select count(*) from public.websites) = 1, 'A sees own website');
select tests.assert((select verification_status from public.websites limit 1) = 'unverified', 'new site unverified');

-- Cannot set verification state, cannot insert for someone else.
select tests.expect_error($q$insert into public.websites (user_id, name, origin, hostname, verification_status)
  values ('00000000-0000-4000-8000-00000000000a', 'x', 'https://x-site.com', 'x-site.com', 'verified')$q$, '42501');
select tests.expect_error($q$insert into public.websites (user_id, name, origin, hostname)
  values ('00000000-0000-4000-8000-00000000000b', 'x', 'https://x-site.com', 'x-site.com')$q$, '42501');
select tests.expect_error($q$update public.websites set verification_status = 'verified'$q$, '42501');
select tests.assert(tests.affected($q$update public.websites set name = 'Renamed'$q$) = 1, 'A can rename own site');

-- Scanning requires verification.
select tests.expect_error($q$select public.enqueue_scan((select id from public.websites limit 1))$q$, 'BR_NOT_VERIFIED');

-- Start verification; only the trusted server may record the result.
select tests.assert(
  (select token ~ '^[a-f0-9]{64}$' from public.create_domain_verification((select id from public.websites limit 1), 'html_file')),
  'verification token is 64 hex chars');
select tests.expect_error($q$select public.record_verification_result(
  (select id from public.domain_verifications limit 1), true)$q$, '42501');
reset role;

-- IDs of A's rows, readable by every role so B can try to attack them.
create temporary table ids (name text primary key, id uuid) on commit drop;
grant select on ids to anon, authenticated, service_role;
insert into ids select 'a_site', id from public.websites where origin = 'https://a-site.com';

-- User B sees nothing of A's and cannot touch it.
select tests.as_user('00000000-0000-4000-8000-00000000000b');
select tests.assert((select count(*) from public.websites) = 0, 'B cannot see A websites');
select tests.assert((select count(*) from public.domain_verifications) = 0, 'B cannot see A verifications');
select tests.assert(tests.affected(format($q$update public.websites set name = 'hijack' where id = %L$q$,
  (select id from ids where name = 'a_site'))) = 0, 'B cannot update A site');
select tests.assert(tests.affected(format($q$delete from public.websites where id = %L$q$,
  (select id from ids where name = 'a_site'))) = 0, 'B cannot delete A site');
select tests.expect_error(format('select public.create_domain_verification(%L, %L)',
  (select id from ids where name = 'a_site'), 'dns_txt'), 'BR_NOT_FOUND');
reset role;

-- Trusted server records a successful check.
select tests.as_service();
select tests.assert(
  public.record_verification_result((select id from public.domain_verifications where status = 'pending' limit 1), true) = 'verified',
  'service role marks domain verified');
reset role;

select tests.as_user('00000000-0000-4000-8000-00000000000a');
select tests.assert((select verification_status from public.websites limit 1) = 'verified', 'site now verified');
select tests.assert(public.enqueue_scan((select id from public.websites limit 1)) is not null, 'A can enqueue a scan');
select tests.expect_error($q$select public.enqueue_scan((select id from public.websites limit 1))$q$, 'BR_SCAN_ACTIVE');
select tests.assert((select count(*) from public.scans) = 1, 'A sees own scan');
-- Internal tables and direct writes are off limits.
select tests.expect_error($q$select * from public.scan_jobs$q$, '42501');
select tests.expect_error($q$insert into public.scans (user_id, website_id) values
  ('00000000-0000-4000-8000-00000000000a', (select id from public.websites limit 1))$q$, '42501');
select tests.expect_error($q$update public.scans set status = 'completed'$q$, '42501');
select tests.expect_error($q$select public.claim_scan_job('evil')$q$, '42501');
select tests.expect_error($q$select public.upsert_findings((select id from public.scans limit 1), '[]'::jsonb)$q$, '42501');
select tests.expect_error($q$select * from public.rate_limit_events$q$, '42501');
select tests.expect_error($q$select * from public.abuse_reports$q$, '42501');
-- Profile: own display name yes, plan no.
select tests.assert(tests.affected($q$update public.profiles set display_name = 'Ada'$q$) = 1, 'A updates display name');
select tests.expect_error($q$update public.profiles set plan = 'free'$q$, '42501');
reset role;

insert into ids select 'a_scan', id from public.scans limit 1;
select tests.as_user('00000000-0000-4000-8000-00000000000b');
select tests.assert((select count(*) from public.scans) = 0, 'B cannot see A scans');
select tests.assert((select count(*) from public.profiles) = 1, 'B sees only own profile');
select tests.expect_error(format('select public.cancel_scan(%L)', (select id from ids where name = 'a_scan')), 'BR_NOT_FOUND');
select tests.expect_error(format('select public.enqueue_scan(%L)', (select id from ids where name = 'a_site')), 'BR_NOT_FOUND');
reset role;

-- Anonymous visitors get nothing.
select tests.as_anon();
select tests.expect_error($q$select * from public.websites$q$, '42501');
select tests.expect_error($q$select public.get_usage()$q$, '42501');
reset role;

-- Plan limits: 3 websites, 1 verified.
select tests.as_user('00000000-0000-4000-8000-00000000000a');
insert into public.websites (user_id, name, origin, hostname) values
  ('00000000-0000-4000-8000-00000000000a', 'Two', 'https://two-site.com', 'two-site.com'),
  ('00000000-0000-4000-8000-00000000000a', 'Three', 'https://three-site.com', 'three-site.com');
select tests.expect_error($q$insert into public.websites (user_id, name, origin, hostname)
  values ('00000000-0000-4000-8000-00000000000a', 'Four', 'https://four-site.com', 'four-site.com')$q$, 'BR_PLAN_LIMIT');
select public.create_domain_verification((select id from public.websites where origin = 'https://two-site.com'), 'dns_txt');
select tests.assert((public.get_usage() ->> 'websites')::int = 3, 'usage counts websites');
reset role;
select tests.as_service();
select tests.expect_error(format('select public.record_verification_result(%L, true)',
  (select id from public.domain_verifications where status = 'pending' limit 1)), 'BR_PLAN_LIMIT');
reset role;

-- Evidence storage: users read only their own folder.
insert into storage.objects (bucket_id, name) values
  ('evidence', '00000000-0000-4000-8000-00000000000a/w/s/one.jpg'),
  ('evidence', '00000000-0000-4000-8000-00000000000b/w/s/two.jpg');
select tests.as_user('00000000-0000-4000-8000-00000000000a');
select tests.assert((select count(*) from storage.objects) = 1, 'A reads only own evidence objects');
select tests.assert((select name from storage.objects limit 1) like '00000000-0000-4000-8000-00000000000a/%', 'object path is A''s');
reset role;

-- Findings, comments, notifications, reports.
select tests.as_service();
select public.upsert_findings((select id from public.scans limit 1),
  jsonb_build_array(tests.finding('f1', 'https://a-site.com/'), tests.finding('sec', 'https://a-site.com/', 'security')));
reset role;
insert into public.developer_contacts (user_id, website_id, contact_type, value, value_kind, source_url, intended_for_security)
select '00000000-0000-4000-8000-00000000000a', w.id, 'contact_page', 'https://a-site.com/contact', 'url', 'https://a-site.com/', false
from public.websites w where w.origin = 'https://a-site.com';

select tests.as_user('00000000-0000-4000-8000-00000000000a');
select tests.assert((select count(*) from public.findings) = 2, 'A sees own findings');
select tests.expect_error($q$update public.findings set status = 'resolved'$q$, '42501');
select tests.expect_error($q$insert into public.findings (user_id, website_id, detector, category, title, description,
  severity, confidence, url, normalized_url, fingerprint) values ('00000000-0000-4000-8000-00000000000a',
  (select id from public.websites limit 1), 'x', 'javascript', 't', 'd', 'low', 'likely', 'https://a-site.com/',
  'https://a-site.com/', repeat('a', 40))$q$, '42501');
insert into public.issue_comments (user_id, finding_id, body)
values ('00000000-0000-4000-8000-00000000000a', (select id from public.findings limit 1), 'Looking into it');
select tests.assert((select count(*) from public.notifications) >= 1, 'A has notifications');
select tests.assert(tests.affected($q$update public.notifications set read_at = now()$q$) >= 1, 'A marks notifications read');
select tests.expect_error($q$update public.notifications set title = 'x'$q$, '42501');

-- Disclosure drafts: valid draft, then the security-contact rule.
insert into public.reports (user_id, website_id, kind, title, finding_ids, contact_id, body_markdown, delivery_status)
select '00000000-0000-4000-8000-00000000000a', w.id, 'disclosure', 'Draft',
  array(select id from public.findings), (select id from public.developer_contacts limit 1), 'Hello', 'draft'
from public.websites w where w.origin = 'https://a-site.com';
select tests.expect_error(format('select public.set_report_delivery_status(%L, %L)',
  (select id from public.reports limit 1), 'approved'), 'BR_FORBIDDEN');
select tests.expect_error(format('select public.set_report_delivery_status(%L, %L)',
  (select id from public.reports limit 1), 'sent'), 'BR_INVALID_STATE');
select tests.expect_error($q$insert into public.reports (user_id, website_id, kind, title, delivery_status)
  select '00000000-0000-4000-8000-00000000000a', id, 'disclosure', 'Pre-approved', 'approved'
  from public.websites limit 1$q$, '42501');
reset role;

insert into ids select 'a_finding', id from public.findings limit 1;
select tests.as_user('00000000-0000-4000-8000-00000000000b');
select tests.expect_error(format('select public.set_finding_status(%L, %L)',
  (select id from ids where name = 'a_finding'), 'ignored'), 'BR_NOT_FOUND');
select tests.assert((select count(*) from public.findings) = 0, 'B cannot see A findings');
select tests.assert((select count(*) from public.finding_evidence) = 0, 'B cannot see A evidence');
select tests.assert((select count(*) from public.issue_comments) = 0, 'B cannot see A comments');
select tests.assert((select count(*) from public.reports) = 0, 'B cannot see A reports');
select tests.assert((select count(*) from public.developer_contacts) = 0, 'B cannot see A contacts');
select tests.assert((select count(*) from public.notifications) = 0, 'B cannot see A notifications');
select tests.assert((select count(*) from storage.objects) = 1, 'B reads only own evidence objects');
-- B cannot attach comments or reports to A's data.
select tests.expect_error(format($q$insert into public.issue_comments (user_id, finding_id, body)
  values ('00000000-0000-4000-8000-00000000000b', %L, 'spam')$q$,
  (select id from ids where name = 'a_finding')), '42501');
reset role;

rollback;
select 'ok: 10_rls_and_permissions' as result;
