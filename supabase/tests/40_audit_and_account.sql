-- Audit trail, preference limits, reports' delivery rules and account deletion.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000c1', 'c@example.test'),
  ('00000000-0000-4000-8000-0000000000d1', 'd@example.test');

-- Adding a website through the Data API is audited.
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
insert into public.websites (user_id, name, origin, hostname)
values ('00000000-0000-4000-8000-0000000000c1', 'c-site', 'https://c-site.com', 'c-site.com');
reset role;
select tests.assert((select count(*) from public.audit_logs
  where user_id = '00000000-0000-4000-8000-0000000000c1' and action = 'website.created'
    and metadata ->> 'hostname' = 'c-site.com') = 1, 'website.created audited');

-- Users can read their own audit trail but not write to it.
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
select tests.assert((select count(*) from public.audit_logs) >= 1, 'own audit rows readable');
select tests.expect_error($$insert into public.audit_logs (user_id, action) values (auth.uid(), 'forged')$$, '42501');
reset role;

-- Deleting a website is audited too.
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
delete from public.websites where hostname = 'c-site.com';
reset role;
select tests.assert((select count(*) from public.audit_logs
  where user_id = '00000000-0000-4000-8000-0000000000c1' and action = 'website.deleted') = 1, 'website.deleted audited');

-- Notification preferences: users may change their own, within a size cap.
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
select tests.assert(tests.affected($$update public.profiles set notification_prefs = '{"scan_completed": false}'::jsonb$$) = 1,
  'prefs update allowed');
select tests.expect_error(
  $$update public.profiles set notification_prefs = jsonb_build_object('x', repeat('a', 2000))$$, '23514');
select tests.expect_error($$update public.profiles set plan = 'pro'$$, '42501');
reset role;

-- Manual status changes are audited.
select tests.make_verified_site('00000000-0000-4000-8000-0000000000c1', 'https://c2-site.com');
create temporary table ctx (scan_id uuid, job_id uuid, finding_id uuid) on commit drop;
grant all on ctx to anon, authenticated, service_role;
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
insert into ctx (scan_id) select public.enqueue_scan((select id from public.websites where hostname = 'c2-site.com'));
select tests.as_service();
update ctx set job_id = (select job_id from public.claim_scan_job('w', 60));
select public.upsert_findings((select scan_id from ctx), jsonb_build_array(tests.finding('c1', 'https://c2-site.com/')));
reset role;
update ctx set finding_id = (select id from public.findings limit 1);
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
select public.set_finding_status((select finding_id from ctx), 'acknowledged', 'Looking into it');
reset role;
select tests.assert((select count(*) from public.audit_logs where action = 'finding.status_changed'
  and metadata ->> 'to' = 'acknowledged') = 1, 'status change audited');

-- Disclosure drafts: an export can't carry a delivery status, and another
-- user can't attach someone else's findings.
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
select tests.expect_error(format($$insert into public.reports (user_id, website_id, kind, title, delivery_status)
  values (auth.uid(), %L, 'export', 'x', 'draft')$$, (select id from public.websites where hostname = 'c2-site.com')), '23514');
reset role;
select tests.as_user('00000000-0000-4000-8000-0000000000d1');
select tests.expect_error(format($$insert into public.reports (user_id, website_id, kind, title, finding_ids, delivery_status)
  values (auth.uid(), %L, 'disclosure', 'x', array[%L]::uuid[], 'draft')$$,
  (select id from public.websites where hostname = 'c2-site.com'), (select finding_id from ctx)), '42501');
reset role;

-- A draft can't be approved without a contact, and can't skip straight to sent.
select tests.as_user('00000000-0000-4000-8000-0000000000c1');
insert into public.reports (user_id, website_id, kind, title, finding_ids, body_markdown, delivery_status)
values (auth.uid(), (select id from public.websites where hostname = 'c2-site.com'), 'disclosure', 'Draft',
  array[(select finding_id from ctx)], 'Hello', 'draft');
select tests.expect_error($$select public.set_report_delivery_status((select id from public.reports limit 1), 'approved')$$,
  'BR_INVALID_STATE');
select tests.expect_error($$select public.set_report_delivery_status((select id from public.reports limit 1), 'sent')$$,
  'BR_INVALID_STATE');
-- Users can't set delivery columns directly.
select tests.expect_error($$update public.reports set delivery_status = 'sent'$$, '42501');
reset role;

-- Deleting the account removes everything it owns, keeps an anonymised audit
-- trail, and the website audit trigger doesn't block the cascade.
select tests.assert((select count(*) from public.websites where user_id = '00000000-0000-4000-8000-0000000000c1') = 1,
  'one website before deletion');
delete from auth.users where id = '00000000-0000-4000-8000-0000000000c1';
select tests.assert((select count(*) from public.websites where user_id = '00000000-0000-4000-8000-0000000000c1') = 0,
  'websites removed with the account');
select tests.assert((select count(*) from public.findings where user_id = '00000000-0000-4000-8000-0000000000c1') = 0,
  'findings removed with the account');
select tests.assert((select count(*) from public.reports where user_id = '00000000-0000-4000-8000-0000000000c1') = 0,
  'reports removed with the account');
select tests.assert((select count(*) from public.profiles where user_id = '00000000-0000-4000-8000-0000000000c1') = 0,
  'profile removed with the account');
select tests.assert((select count(*) from public.audit_logs where user_id is null and action = 'website.created') >= 1,
  'audit trail kept, anonymised');
select tests.assert((select count(*) from public.audit_logs where action = 'website.deleted'
  and metadata ->> 'hostname' = 'c2-site.com') = 0, 'cascade deletion is not logged as a user action');

rollback;
select 'ok: 40_audit_and_account' as result;
