-- Check approval_credit on the real database. Run AFTER the migration, as the SQL editor's own role (postgres), the
-- whole file at once. It ends in ROLLBACK and every write inside is undone, so nothing is kept. It never inserts a
-- quote_requests row (send_to_make would post it to an outside webhook). It works on a TEST job only (is_test) and
-- reads ids only. Each line is PASS, FAIL or SKIP; the last statement raises if anything FAILed.

begin;

select set_config('ac.failures', '0', true);

-- ── Structure ───────────────────────────────────────────────────────────────
do $$
declare
  bad int := 0;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'quote_requests'
              and column_name = 'approval_credit_cents' and data_type = 'integer' and is_nullable = 'YES') then
    raise notice 'PASS  0: quote_requests.approval_credit_cents exists, integer, nullable';
  else
    bad := bad + 1; raise notice 'FAIL  0: approval_credit_cents missing or the wrong type';
  end if;
  if exists (select 1 from pg_constraint where conname = 'qr_approval_credit_chk' and conrelid = 'public.quote_requests'::regclass)
     and exists (select 1 from pg_constraint where conname = 'qr_approval_credit_flag_chk' and conrelid = 'public.quote_requests'::regclass) then
    raise notice 'PASS  0: both approval credit checks present';
  else
    bad := bad + 1; raise notice 'FAIL  0: an approval credit check is missing';
  end if;
  if exists (select 1 from pg_trigger where tgname = 'qr_guard_approval_credit' and tgrelid = 'public.quote_requests'::regclass and tgenabled = 'O')
     and exists (select 1 from pg_trigger where tgname = 'qr_guard_money_columns' and tgrelid = 'public.quote_requests'::regclass and tgenabled = 'O') then
    raise notice 'PASS  0: qr_guard_approval_credit and qr_guard_money_columns installed and enabled';
  else
    bad := bad + 1; raise notice 'FAIL  0: a guard trigger is missing or disabled';
  end if;
  if not has_function_privilege('anon', 'public.guard_quote_approval_credit()', 'execute')
     and not has_function_privilege('authenticated', 'public.guard_quote_approval_credit()', 'execute') then
    raise notice 'PASS  0: guard_quote_approval_credit() not executable by anon or authenticated';
  else
    bad := bad + 1; raise notice 'FAIL  0: guard_quote_approval_credit() is executable by anon or authenticated';
  end if;
  if not exists (select 1 from public.quote_requests where discount_accepted and approval_credit_cents is null) then
    raise notice 'PASS  0: every job that took the credit has it recorded';
  else
    bad := bad + 1; raise notice 'FAIL  0: a job with discount_accepted has no approval_credit_cents';
  end if;
  perform set_config('ac.failures', (current_setting('ac.failures')::int + bad)::text, true);
end;
$$;

-- ── Fixture: a test job ─────────────────────────────────────────────────────
select set_config('ac.job', coalesce((
  select q.id::text from public.quote_requests q where q.is_test order by q.updated_at desc limit 1), ''), true);

-- ── A. Change lines must add up to the new total plus the credit ───────────
do $$
declare
  job uuid := nullif(current_setting('ac.job'), '')::uuid;
  bad int := 0;
  r jsonb;
  opts int;
begin
  if job is null then
    raise notice 'SKIP  A: no test job';
    return;
  end if;
  -- A job that took the $150 credit, with a pending change: lines $1,000 + $200 = $1,200, new total $1,050.
  update public.quote_requests set discount_accepted = true, approval_credit_cents = 15000, quote_amount = 850,
         change_note = 'verify', change_amount = 1050, change_requested_at = now(), change_requested_by = null,
         change_lines = '[{"title":"Job","description":null,"amount":1000},{"title":"Extra","description":null,"amount":200}]'::jsonb,
         change_deposit_cents = null
   where id = job;
  r := public.apply_change_response_core(job, true);
  select count(*) into opts from public.quote_options where quote_id = job;
  if r->>'status' = 'ok' and (select quote_amount from public.quote_requests where id = job) = 1050 and opts = 2 then
    raise notice 'PASS  A: lines of $1,200 less the $150 credit approve a $1,050 total, and replace the lines';
  else
    bad := bad + 1; raise notice 'FAIL  A: %', r;
  end if;
  -- The same lines against a total that forgets the credit are refused.
  update public.quote_requests set change_note = 'verify', change_amount = 1200, change_requested_at = now(),
         change_lines = '[{"title":"Job","description":null,"amount":1000},{"title":"Extra","description":null,"amount":200}]'::jsonb
   where id = job;
  begin
    perform public.apply_change_response_core(job, true);
    bad := bad + 1; raise notice 'FAIL  A: lines that drop the credit were accepted';
  exception
    when raise_exception then raise notice 'PASS  A: lines that drop the credit are refused';
  end;
  -- A job with no credit: lines equal the total, as before.
  update public.quote_requests set approval_credit_cents = null, discount_accepted = false, change_note = 'verify',
         change_amount = 1200, change_requested_at = now(),
         change_lines = '[{"title":"Job","description":null,"amount":1000},{"title":"Extra","description":null,"amount":200}]'::jsonb
   where id = job;
  r := public.apply_change_response_core(job, true);
  if r->>'status' = 'ok' then raise notice 'PASS  A: with no credit, lines equal to the total approve as before';
  else bad := bad + 1; raise notice 'FAIL  A: %', r; end if;
  -- A credit without the flag is refused.
  begin
    update public.quote_requests set approval_credit_cents = 15000, discount_accepted = false where id = job;
    bad := bad + 1; raise notice 'FAIL  A: a credit without discount_accepted was accepted';
  exception
    when check_violation then raise notice 'PASS  A: qr_approval_credit_flag_chk refuses a credit without the flag';
  end;
  perform set_config('ac.failures', (current_setting('ac.failures')::int + bad)::text, true);
end;
$$;

-- ── B. A contractor can't set or clear the credit ──────────────────────────
-- A job assigned to an active contractor (test jobs first), not lost or archived, so RLS lets them see and update it
-- (a contractor can't see a lost job) and only the guard can refuse.
select set_config('ac.job2', coalesce((
  select q.id::text from public.quote_requests q
    join public.staff s on s.id = q.assigned_to and s.role = 'contractor' and s.active
   where q.archived_at is null and q.status <> 'lost' order by q.is_test desc, q.updated_at desc limit 1), ''), true);
select set_config('ac.crew', coalesce((
  select q.assigned_to::text from public.quote_requests q where q.id::text = current_setting('ac.job2')), ''), true);
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('ac.crew'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  job uuid := nullif(current_setting('ac.job2'), '')::uuid;
  bad int := 0;
  n bigint;
begin
  if job is null then
    raise notice 'SKIP  B: no job assigned to an active contractor';
    return;
  end if;
  begin
    update public.quote_requests set approval_credit_cents = case when approval_credit_cents is null then 15000 else null end where id = job;
    get diagnostics n = row_count;
    bad := bad + 1; raise notice 'FAIL  B: the contractor''s update of the credit went through (% row)', n;
  exception
    when insufficient_privilege then
      if sqlerrm = 'the approval credit is recorded when the customer approves' then
        raise notice 'PASS  B: the contractor cannot change the credit';
      else
        bad := bad + 1; raise notice 'FAIL  B: refused, but not by the guard: %', sqlerrm;
      end if;
  end;
  perform set_config('ac.failures', (current_setting('ac.failures')::int + bad)::text, true);
end;
$$;
reset role;

do $$
begin
  if current_setting('ac.failures')::int > 0 then
    raise exception '% check(s) FAILED', current_setting('ac.failures');
  end if;
  raise notice 'ALL PASSED';
end;
$$;

rollback;
