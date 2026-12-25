-- Raleigh Concrete Group - deactivated staff lose the database, and an approved quote's lines keep their wording
-- Undo: undo/20261225033605_active_staff_and_record_guards.undo.sql.
-- Check: verify/20261225033605_active_staff_and_record_guards.verify.sql (ends in ROLLBACK).
--
-- From the December 2026 security audit. Contractors can reach PostgREST directly with their own access token,
-- so what RLS allows is what they can do, whatever the screens offer.
--
--   1. Deactivating someone closed the CRM but not the database: the contractor policies ask "is this job mine",
--      never "is my account active". One RESTRICTIVE policy per table now requires an active staff row on top of
--      the existing policies, which are unchanged. The server (service role) skips RLS, as before.
--   2. After a customer approved, a contractor could still reword the lines they bought or flip an answer already
--      on file. Prices were locked; the words were not. The first yes/no on a line is still allowed, because
--      recordOfflineAcceptance (responses.ts) stamps the lines just after it marks the job approved.
--   3. A contractor could write an activity-log entry in somebody else's name.
--   4. anon and authenticated held TRUNCATE, REFERENCES, TRIGGER and MAINTAIN by default. PostgREST never uses
--      them, and TRUNCATE ignores RLS.

set local lock_timeout = '5s';

-- ── 1. Active staff only ────────────────────────────────────────────────────
create function public.is_active_staff()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select exists (select 1 from public.staff s where s.id = auth.uid() and s.active);
$function$;
revoke all on function public.is_active_staff() from public;
grant execute on function public.is_active_staff() to authenticated, service_role;

create policy "active staff only" on public.quote_requests as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));
create policy "active staff only" on public.quote_payments as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));
create policy "active staff only" on public.quote_events as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));
create policy "active staff only" on public.quote_options as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));
create policy "active staff only" on public.quote_packages as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));
create policy "active staff only" on public.quote_messages as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));
create policy "active staff only" on public.agreements as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));
create policy "active staff only" on public.agreement_versions as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));
create policy "active staff only" on public.payment_receipts as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));

-- ── 2. The approved lines keep their wording and answers ────────────────────
create or replace function public.guard_quote_line_prices()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  jobs uuid[];
  repriced boolean := true;
begin
  if auth.uid() is null or public.is_owner() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    repriced := new.amount is distinct from old.amount
                or new.quote_id is distinct from old.quote_id;

    -- Accepted only: a declined quote being reopened is reworded before its row is. to_jsonb because this
    -- function also serves quote_packages, which has no "required" column.
    if (new.title is distinct from old.title
        or new.description is distinct from old.description
        or (to_jsonb(new) -> 'required') is distinct from (to_jsonb(old) -> 'required')
        or (old.customer_response is not null
            and new.customer_response is distinct from old.customer_response))
       and exists (select 1 from public.quote_requests q
                    where q.id = old.quote_id and q.customer_response = 'accepted') then
      raise exception 'the customer has approved these lines; send a change order for them to approve'
        using errcode = '42501';
    end if;

    if not repriced then
      return new;
    end if;
    jobs := array[old.quote_id, new.quote_id];
  elsif tg_op = 'INSERT' then
    jobs := array[new.quote_id];
  else
    jobs := array[old.quote_id];
  end if;

  if exists (
    select 1 from public.quote_requests q
     where q.id = any(jobs)
       and (q.customer_response = 'accepted'
            or (q.customer_response = 'declined' and q.status = 'lost'))
  ) then
    raise exception 'the customer has approved this price; send a change order for them to approve'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;

-- ── 3. Log entries in your own name ─────────────────────────────────────────
-- The app always sends the signed-in person's id (addEvent). System entries (actor null) use the service role.
create policy "events in your own name" on public.quote_events as restrictive for insert to authenticated
  with check (actor = (select auth.uid()));

-- ── 4. Table rights nobody uses ─────────────────────────────────────────────
revoke truncate, references, trigger, maintain on all tables in schema public from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger, maintain on tables from anon, authenticated;
