-- Job queue: claiming, heartbeats, cancellation, retries, dead letter, leases.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000000a', 'a@example.test'),
  ('00000000-0000-4000-8000-00000000000b', 'b@example.test');
select tests.make_verified_site('00000000-0000-4000-8000-00000000000a', 'https://a-site.com');
select tests.make_verified_site('00000000-0000-4000-8000-00000000000b', 'https://b-site.com');

select tests.as_user('00000000-0000-4000-8000-00000000000a');
select public.enqueue_scan((select id from public.websites limit 1));
reset role;
select tests.as_user('00000000-0000-4000-8000-00000000000b');
select public.enqueue_scan((select id from public.websites limit 1));
reset role;
-- Make A's job the oldest so claim order is deterministic.
update public.scan_jobs set run_after = now() - interval '1 minute', created_at = now() - interval '1 minute'
where user_id = '00000000-0000-4000-8000-00000000000a';

select tests.as_service();
create temporary table claimed (worker text, job_id uuid, scan_id uuid, attempt integer) on commit drop;
insert into claimed select 'w1', job_id, scan_id, attempt from public.claim_scan_job('w1', 60);
insert into claimed select 'w2', job_id, scan_id, attempt from public.claim_scan_job('w2', 60);
select tests.assert((select count(*) from public.claim_scan_job('w3', 60)) = 0, 'no third job to claim');
select tests.assert((select count(distinct job_id) from claimed) = 2, 'two workers got two different jobs');
select tests.assert((select attempt from claimed where worker = 'w1') = 1, 'first attempt');
select tests.assert((select s.user_id from claimed c join public.scans s on s.id = c.scan_id where c.worker = 'w1')
  = '00000000-0000-4000-8000-00000000000a', 'oldest job claimed first');
select tests.assert((select count(*) from public.scans where status = 'running') = 2, 'scans marked running');

-- Heartbeats extend the lease only for the owning worker.
select tests.assert(public.heartbeat_scan_job((select job_id from claimed where worker = 'w1'), 'w1', 60,
  '{"phase": "crawling", "pagesTested": 3}'::jsonb) = 'running', 'owner heartbeat ok');
select tests.assert(public.heartbeat_scan_job((select job_id from claimed where worker = 'w1'), 'w2', 60, null) = 'lost',
  'other worker cannot heartbeat');
select tests.assert((select progress ->> 'pagesTested' from public.scans s join claimed c on c.scan_id = s.id
  where c.worker = 'w1') = '3', 'progress stored');
reset role;

-- Cancellation reaches the worker through the heartbeat.
select tests.as_user('00000000-0000-4000-8000-00000000000a');
select tests.assert(public.cancel_scan((select id from public.scans limit 1)) = 'cancel_requested', 'running scan -> cancel_requested');
reset role;
select tests.as_service();
select tests.assert(public.heartbeat_scan_job((select job_id from claimed where worker = 'w1'), 'w1', 60, null)
  = 'cancel_requested', 'worker sees cancellation');
select tests.expect_error(format('select public.complete_scan_job(%L, %L, %L, %L::jsonb)',
  (select job_id from claimed where worker = 'w1'), 'w2', 'cancelled', '{}'), 'BR_LEASE_LOST');
select public.complete_scan_job((select job_id from claimed where worker = 'w1'), 'w1', 'cancelled',
  '{"pagesTested": 3}'::jsonb);
select tests.assert((select status from public.scans s join claimed c on c.scan_id = s.id where c.worker = 'w1')
  = 'cancelled', 'scan cancelled');

-- Retries with backoff, then dead letter.
select tests.assert(public.fail_scan_job((select job_id from claimed where worker = 'w2'), 'w2', 'BROWSER', 'boom', true)
  = 'retrying', 'first failure retries');
select tests.assert((select status from public.scans s join claimed c on c.scan_id = s.id where c.worker = 'w2')
  = 'queued', 'scan back in queue');
select tests.assert((select run_after > now() from public.scan_jobs j join claimed c on c.job_id = j.id
  where c.worker = 'w2'), 'retry is delayed');
select tests.assert((select count(*) from public.claim_scan_job('w4', 60)) = 0, 'delayed job not claimable yet');
reset role;
update public.scan_jobs set run_after = now() - interval '1 second';
select tests.as_service();
select tests.assert((select attempt from public.claim_scan_job('w4', 60)) = 2, 'second attempt');
select tests.assert(public.fail_scan_job((select job_id from claimed where worker = 'w2'), 'w4', 'BROWSER', 'boom', true)
  = 'retrying', 'second failure retries');
reset role;
update public.scan_jobs set run_after = now() - interval '1 second';
select tests.as_service();
select tests.assert((select attempt from public.claim_scan_job('w5', 60)) = 3, 'third attempt');
select tests.assert(public.fail_scan_job((select job_id from claimed where worker = 'w2'), 'w5', 'BROWSER', 'boom', true)
  = 'dead', 'third failure is dead-lettered');
select tests.assert((select status from public.scans s join claimed c on c.scan_id = s.id where c.worker = 'w2')
  = 'failed', 'scan failed after retries');
select tests.assert((select count(*) from public.notifications where type = 'scan_failed'
  and user_id = '00000000-0000-4000-8000-00000000000b') = 1, 'failure notification sent');
reset role;

-- Expired lease: another worker takes over; on the last attempt it is dead-lettered.
update public.scans set requested_at = now() - interval '1 hour';
select tests.as_user('00000000-0000-4000-8000-00000000000a');
select public.enqueue_scan((select id from public.websites limit 1));
reset role;
select tests.as_service();
create temporary table lease (job_id uuid, attempt integer) on commit drop;
insert into lease select job_id, attempt from public.claim_scan_job('w6', 60);
reset role;
update public.scan_jobs set lease_expires_at = now() - interval '1 second' where id = (select job_id from lease);
select tests.as_service();
select tests.assert((select attempt from public.claim_scan_job('w7', 60)) = 2, 'expired lease reclaimed by another worker');
select tests.assert(public.heartbeat_scan_job((select job_id from lease), 'w6', 60, null) = 'lost',
  'original worker lost the job');
reset role;
update public.scan_jobs set lease_expires_at = now() - interval '1 second', attempts = 3 where id = (select job_id from lease);
select tests.as_service();
select tests.assert((select count(*) from public.claim_scan_job('w8', 60)) = 0, 'nothing left to claim');
select tests.assert((select status from public.scan_jobs where id = (select job_id from lease)) = 'dead', 'job dead-lettered');
select tests.assert((select error_code from public.scans s join public.scan_jobs j on j.scan_id = s.id
  where j.id = (select job_id from lease)) = 'WORKER_LOST', 'scan marked WORKER_LOST');
reset role;

-- Queued scans cancel immediately and are never claimed.
update public.scans set requested_at = now() - interval '1 hour';
select tests.as_user('00000000-0000-4000-8000-00000000000a');
select tests.assert(public.cancel_scan(public.enqueue_scan((select id from public.websites limit 1))) = 'cancelled',
  'queued scan cancelled at once');
reset role;
select tests.as_service();
select tests.assert((select count(*) from public.claim_scan_job('w9', 60)) = 0, 'cancelled job is not claimable');
reset role;

-- Daily quota and the minimum interval between scans of one site.
select tests.as_user('00000000-0000-4000-8000-00000000000a');
select tests.expect_error($q$select public.enqueue_scan((select id from public.websites limit 1))$q$, 'BR_TOO_SOON');
reset role;

rollback;
select 'ok: 20_queue' as result;
