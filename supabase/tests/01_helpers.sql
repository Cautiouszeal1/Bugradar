-- Test helpers (plain SQL assertions, so no pgTAP extension is needed).
create schema if not exists tests;
grant usage on schema tests to anon, authenticated, service_role;

create or replace function tests.assert(p_condition boolean, p_message text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'TEST FAILED: %', p_message;
  end if;
end $$;

-- Runs p_sql and requires it to fail with a message LIKE p_expected or the
-- SQLSTATE p_expected.
create or replace function tests.expect_error(p_sql text, p_expected text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm like p_expected or sqlstate = p_expected then
      return;
    end if;
    raise exception 'TEST FAILED: expected % but got % (%) for: %', p_expected, sqlstate, sqlerrm, p_sql;
  end;
  raise exception 'TEST FAILED: expected % but the statement succeeded: %', p_expected, p_sql;
end $$;

-- Number of rows an UPDATE/DELETE actually touched (0 when RLS hides the row).
create or replace function tests.affected(p_sql text)
returns integer language plpgsql as $$
declare
  v integer;
begin
  execute p_sql;
  get diagnostics v = row_count;
  return v;
end $$;

create or replace function tests.as_user(p_user uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create or replace function tests.as_service()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'service_role', true);
end $$;

create or replace function tests.as_anon()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'anon', true);
end $$;

-- Setup helper (call as the migration owner): a verified website.
create or replace function tests.make_verified_site(p_user uuid, p_origin text)
returns uuid language plpgsql as $$
declare
  v_id uuid;
begin
  insert into public.websites (user_id, name, origin, hostname)
  values (p_user, split_part(p_origin, '//', 2), p_origin, split_part(split_part(p_origin, '//', 2), ':', 1))
  returning id into v_id;
  update public.websites set verification_status = 'verified', verified_at = now(), verification_method = 'html_file'
  where id = v_id;
  return v_id;
end $$;

-- A finding payload as the worker would send it.
create or replace function tests.finding(p_fingerprint_seed text, p_url text, p_category text default 'javascript',
  p_storage_path text default null)
returns jsonb language sql as $$
  select jsonb_build_object(
    'detector', 'uncaught-exception',
    'category', p_category,
    'title', 'Uncaught error ' || p_fingerprint_seed,
    'description', 'Something failed',
    'severity', 'medium',
    'confidence', 'confirmed',
    'url', p_url,
    'normalizedUrl', p_url,
    'fingerprint', left(encode(sha256(convert_to(p_fingerprint_seed, 'UTF8')), 'hex'), 40),
    'reproductionSteps', jsonb_build_array('Open ' || p_url),
    'evidence', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'kind', case when p_storage_path is null then 'console' else 'screenshot' end,
      'summary', 'evidence for ' || p_fingerprint_seed,
      'storagePath', p_storage_path)))
  )
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;
