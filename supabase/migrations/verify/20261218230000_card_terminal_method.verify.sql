-- Check card_terminal_method on the real database. Run AFTER the migration. Read-only, ends in ROLLBACK.
-- Raises if either constraint fails to allow 'card_terminal'.

begin;

do $$
declare
  bad int := 0;
begin
  if exists (select 1 from pg_constraint where conname = 'qp_chk' and conrelid = 'public.quote_payments'::regclass
              and pg_get_constraintdef(oid) like '%''card_terminal''::text%') then
    raise notice 'PASS  1: quote_payments.qp_chk allows card_terminal';
  else
    bad := bad + 1; raise notice 'FAIL  1: quote_payments.qp_chk does not allow card_terminal';
  end if;
  if exists (select 1 from pg_constraint where conname = 'payment_receipts_chk' and conrelid = 'public.payment_receipts'::regclass
              and pg_get_constraintdef(oid) like '%''card_terminal''::text%') then
    raise notice 'PASS  2: payment_receipts_chk allows card_terminal';
  else
    bad := bad + 1; raise notice 'FAIL  2: payment_receipts_chk does not allow card_terminal';
  end if;
  if bad > 0 then raise exception '% check(s) FAILED', bad; end if;
  raise notice 'ALL PASSED';
end;
$$;

rollback;
