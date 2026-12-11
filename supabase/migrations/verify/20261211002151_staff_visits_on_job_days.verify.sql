-- Check staff_visits_on_job_days on the real database. Run AFTER the migration, the whole file at once. Read-only,
-- ends in ROLLBACK. The last statement raises if anything FAILed.

begin;

do $$
declare
  bad int := 0;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'staff'
              and column_name = 'visits_on_job_days' and data_type = 'boolean' and is_nullable = 'NO'
              and column_default = 'false') then
    raise notice 'PASS  0: staff.visits_on_job_days exists, boolean, not null, default false';
  else
    bad := bad + 1; raise notice 'FAIL  0: staff.visits_on_job_days missing or the wrong shape';
  end if;
  if exists (select 1 from public.staff where visits_on_job_days) then
    raise notice 'NOTE  0: % staff row(s) have it on', (select count(*) from public.staff where visits_on_job_days);
  else
    raise notice 'PASS  0: off for everyone until they turn it on';
  end if;
  if bad > 0 then raise exception '% check(s) FAILED', bad; end if;
  raise notice 'ALL PASSED';
end;
$$;

rollback;
