-- Check quote_form_drafts on the real database. Run AFTER the migration, as the SQL editor's own role (postgres),
-- the whole file at once. It ends in ROLLBACK and every write inside is undone on the spot, so nothing is kept.
-- It never inserts a quote_requests row (send_to_make would post it to an outside webhook): it borrows an existing
-- job id and staff ids, and reads ids only, no customer details. Each line is PASS, FAIL or SKIP; the last
-- statement raises if anything FAILed.

begin;

select set_config('qfd.failures', '0', true);
select set_config('qfd.job', coalesce((select id::text from public.quote_requests order by created_at desc limit 1), ''), true);
select set_config('qfd.owner', coalesce((select id::text from public.staff where role = 'owner' and active order by created_at limit 1), ''), true);
select set_config('qfd.crew', coalesce((select id::text from public.staff where role = 'contractor' and active order by created_at limit 1), ''), true);

-- ── Structure ───────────────────────────────────────────────────────────────
do $$
declare
  bad int := 0;
begin
  if to_regclass('public.quote_form_drafts') is not null then
    raise notice 'PASS  0: quote_form_drafts exists';
  else
    bad := bad + 1; raise notice 'FAIL  0: quote_form_drafts missing';
  end if;
  if (select relrowsecurity from pg_class where oid = 'public.quote_form_drafts'::regclass) then
    raise notice 'PASS  0: row level security is on';
  else
    bad := bad + 1; raise notice 'FAIL  0: row level security is off';
  end if;
  if not has_table_privilege('anon', 'public.quote_form_drafts', 'select')
     and not has_table_privilege('anon', 'public.quote_form_drafts', 'insert') then
    raise notice 'PASS  0: anon can neither read nor write';
  else
    bad := bad + 1; raise notice 'FAIL  0: anon has a privilege on quote_form_drafts';
  end if;
  if not has_table_privilege('authenticated', 'public.quote_form_drafts', 'insert')
     and not has_table_privilege('authenticated', 'public.quote_form_drafts', 'update')
     and not has_table_privilege('authenticated', 'public.quote_form_drafts', 'delete') then
    raise notice 'PASS  0: signed-in users cannot write drafts directly';
  else
    bad := bad + 1; raise notice 'FAIL  0: authenticated can write quote_form_drafts';
  end if;
  if exists (select 1 from pg_constraint where conname = 'quote_form_drafts_payload_chk') then
    raise notice 'PASS  0: payload check present';
  else
    bad := bad + 1; raise notice 'FAIL  0: payload check missing';
  end if;
  perform set_config('qfd.failures', (current_setting('qfd.failures')::int + bad)::text, true);
end;
$$;

-- ── A. The server writes; the size check holds ──────────────────────────────
do $$
declare
  bad int := 0;
  job uuid := nullif(current_setting('qfd.job'), '')::uuid;
  crew uuid := nullif(current_setting('qfd.crew'), '')::uuid;
begin
  if job is null or crew is null then
    raise notice 'SKIP  A: no job or no contractor to borrow';
    return;
  end if;
  insert into public.quote_form_drafts (quote_id, staff_id, payload) values (job, crew, '{"v":1,"price":"100"}');
  raise notice 'PASS  A: the server can store a draft';
  begin
    insert into public.quote_form_drafts (quote_id, staff_id, payload)
      values (job, nullif(current_setting('qfd.owner'), '')::uuid, '[1,2]');
    bad := bad + 1; raise notice 'FAIL  A: a non-object payload was accepted';
  exception
    when check_violation then raise notice 'PASS  A: a non-object payload is refused';
    when not_null_violation then raise notice 'SKIP  A: no owner to borrow for the payload check';
  end;
  begin
    insert into public.quote_form_drafts (quote_id, staff_id, payload)
      values (job, nullif(current_setting('qfd.owner'), '')::uuid,
              jsonb_build_object('x', (select string_agg(md5(i::text), '') from generate_series(1, 6000) i)));
    bad := bad + 1; raise notice 'FAIL  A: an oversized payload was accepted';
  exception
    when check_violation then raise notice 'PASS  A: an oversized payload is refused';
    when not_null_violation then raise notice 'SKIP  A: no owner to borrow for the size check';
  end;
  perform set_config('qfd.failures', (current_setting('qfd.failures')::int + bad)::text, true);
end;
$$;

-- ── B. A contractor signed in: reads nothing, writes nothing ────────────────
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('qfd.crew'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  bad int := 0;
  n int;
begin
  if current_setting('qfd.crew') = '' or current_setting('qfd.job') = '' then
    raise notice 'SKIP  B: no contractor or job';
    return;
  end if;
  select count(*) into n from public.quote_form_drafts;
  if n = 0 then
    raise notice 'PASS  B: a contractor reads no drafts directly, their own included';
  else
    bad := bad + 1; raise notice 'FAIL  B: a contractor read % draft(s)', n;
  end if;
  begin
    insert into public.quote_form_drafts (quote_id, staff_id, payload)
      values (current_setting('qfd.job')::uuid, current_setting('qfd.crew')::uuid, '{}');
    bad := bad + 1; raise notice 'FAIL  B: a contractor wrote a draft directly';
  exception
    when insufficient_privilege then raise notice 'PASS  B: a contractor cannot write a draft directly';
  end;
  perform set_config('qfd.failures', (current_setting('qfd.failures')::int + bad)::text, true);
end;
$$;
reset role;

-- ── C. The owner signed in: reads every draft, writes none ─────────────────
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('qfd.owner'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  bad int := 0;
  n int;
begin
  if current_setting('qfd.owner') = '' or current_setting('qfd.crew') = '' or current_setting('qfd.job') = '' then
    raise notice 'SKIP  C: no owner, contractor or job';
    return;
  end if;
  select count(*) into n from public.quote_form_drafts
    where quote_id = current_setting('qfd.job')::uuid and staff_id = current_setting('qfd.crew')::uuid;
  if n = 1 then
    raise notice 'PASS  C: the owner reads the contractor''s draft';
  else
    bad := bad + 1; raise notice 'FAIL  C: the owner read % row(s), expected 1', n;
  end if;
  begin
    delete from public.quote_form_drafts where quote_id = current_setting('qfd.job')::uuid;
    bad := bad + 1; raise notice 'FAIL  C: the owner deleted a draft directly';
  exception
    when insufficient_privilege then raise notice 'PASS  C: the owner cannot delete a draft directly (the server does)';
  end;
  perform set_config('qfd.failures', (current_setting('qfd.failures')::int + bad)::text, true);
end;
$$;
reset role;

do $$
begin
  if current_setting('qfd.failures')::int > 0 then
    raise exception '% check(s) FAILED', current_setting('qfd.failures');
  end if;
  raise notice 'ALL PASSED';
end;
$$;

rollback;
