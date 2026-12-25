-- Undo 20261225033605_active_staff_and_record_guards. Puts back exactly what production had on 2026-12-25 before it.
-- Reopens the gaps the migration describes: use it only if the migration breaks something.

set local lock_timeout = '5s';

drop policy "events in your own name" on public.quote_events;
drop policy "active staff only" on public.quote_requests;
drop policy "active staff only" on public.quote_payments;
drop policy "active staff only" on public.quote_events;
drop policy "active staff only" on public.quote_options;
drop policy "active staff only" on public.quote_packages;
drop policy "active staff only" on public.quote_messages;
drop policy "active staff only" on public.agreements;
drop policy "active staff only" on public.agreement_versions;
drop policy "active staff only" on public.payment_receipts;
drop function public.is_active_staff();

CREATE OR REPLACE FUNCTION public.guard_quote_line_prices()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  jobs uuid[];
begin
  if auth.uid() is null or public.is_owner() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.amount is not distinct from old.amount
       and new.quote_id is not distinct from old.quote_id then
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
$function$
;

grant truncate, references, trigger, maintain on
  public.agreements, public.app_integrations, public.contractor_invites, public.fee_settlements, public.job_staff_views, public.login_attempts, public.quote_events, public.quote_messages, public.quote_options, public.quote_packages, public.quote_payments, public.staff
  to anon, authenticated;
grant truncate, references, trigger, maintain on public.quote_requests to authenticated;
grant references, trigger, maintain on
  public.agreement_versions, public.document_templates, public.document_template_versions to authenticated;
alter default privileges for role postgres in schema public
  grant truncate, references, trigger, maintain on tables to anon, authenticated;
