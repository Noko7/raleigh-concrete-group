-- The $150 approval credit, recorded as money instead of only a yes/no flag.
--
-- A customer who is about to decline is offered $150 off to approve (DECLINE_CREDIT). Until now the job kept only
-- discount_accepted, and the credit itself lived nowhere but inside quote_amount. So nothing showed it, and a change
-- order built from the job's line items (which are the prices before the credit) quietly dropped it: approving one
-- raised the customer's total by the credit as well as by the change.
--
-- approval_credit_cents is the credit actually taken off (the whole $150, or less when the job was under $150). It is
-- set by the server when the customer approves, cleared with discount_accepted when a quote is reopened, and nobody
-- else changes it. The rule it keeps: a job's line items are the prices before the credit, so whenever a job has line
-- items, they add up to quote_amount plus the credit.
--
--   apply_change_response_core   a change order's lines must now add up to the new total plus the credit (before:
--                                the new total), so a change order carries the credit forward.
--   guard_quote_approval_credit  a contractor can't set or clear the credit. Its own small trigger, like
--                                guard_quote_cc_phone, so guard_quote_money_columns isn't rewritten.
--
-- Backfill: every job with discount_accepted gets the $150 it was given. On 2026-12-05 these are five test jobs, all
-- priced above $150, so the full credit applied to each.

set local lock_timeout = '5s';

alter table public.quote_requests
  add column approval_credit_cents integer,
  add constraint qr_approval_credit_chk check (approval_credit_cents is null or approval_credit_cents between 1 and 1000000),
  add constraint qr_approval_credit_flag_chk check (approval_credit_cents is null or discount_accepted);

update public.quote_requests set approval_credit_cents = 15000 where discount_accepted and approval_credit_cents is null;

create or replace function public.guard_quote_approval_credit()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  if auth.uid() is null or public.is_owner() then
    return new;
  end if;
  if new.approval_credit_cents is distinct from old.approval_credit_cents then
    raise exception 'the approval credit is recorded when the customer approves' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function public.guard_quote_approval_credit() from public;

create trigger qr_guard_approval_credit before update of approval_credit_cents on public.quote_requests
  for each row execute function public.guard_quote_approval_credit();

-- As before, except the lines are checked against the new total PLUS the job's approval credit.
CREATE OR REPLACE FUNCTION public.apply_change_response_core(p_id uuid, p_accept boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  q public.quote_requests;
  v_from numeric; v_to numeric; v_note text; v_lines jsonb; v_old jsonb; v_sum numeric;
  v_deposit integer; v_paid bigint;
begin
  select * into q from public.quote_requests where id = p_id for update;
  if not found or q.change_requested_at is null or q.change_amount is null then
    return jsonb_build_object('status', 'none');
  end if;
  v_from := q.quote_amount; v_to := q.change_amount; v_note := q.change_note; v_lines := q.change_lines;
  v_deposit := q.change_deposit_cents;
  select coalesce(jsonb_agg(jsonb_build_object('title', o.title, 'description', o.description, 'amount', o.amount,
           'required', o.required, 'customer_response', o.customer_response) order by o.sort_order, o.created_at), '[]'::jsonb)
    into v_old from public.quote_options o where o.quote_id = p_id;
  if p_accept and v_lines is not null then
    if jsonb_array_length(v_lines) > 0 then
      select coalesce(sum((l->>'amount')::numeric), 0) into v_sum from jsonb_array_elements(v_lines) l;
      -- Line items are the prices before the approval credit; the total is after it.
      if round(v_sum - coalesce(q.approval_credit_cents, 0) / 100.0, 2) <> round(v_to, 2) then
        raise exception 'change lines (%) less the approval credit (%) do not add up to the new total (%)',
          v_sum, coalesce(q.approval_credit_cents, 0) / 100.0, v_to;
      end if;
    end if;
    delete from public.quote_options where quote_id = p_id;
    insert into public.quote_options (quote_id, title, description, amount, required, sort_order, customer_response, responded_at)
    select p_id, l->>'title', nullif(l->>'description', ''), (l->>'amount')::numeric, true, (t.ord - 1)::int, 'accepted', now()
    from jsonb_array_elements(v_lines) with ordinality as t(l, ord);
  end if;
  select coalesce(sum(p.amount_cents - p.refunded_cents), 0) into v_paid
    from public.quote_payments p where p.quote_id = p_id and p.status in ('paid', 'refunded');
  update public.quote_requests set
    quote_amount = case when p_accept then v_to else quote_amount end,
    deposit_target_cents = case when p_accept and v_deposit is not null then (v_paid + v_deposit)::int else deposit_target_cents end,
    change_note = null, change_amount = null, change_requested_at = null, change_requested_by = null,
    change_lines = null, change_deposit_cents = null
  where id = p_id returning * into q;
  return jsonb_build_object('status', 'ok', 'quote', to_jsonb(q), 'from', v_from, 'to', v_to, 'note', v_note,
    'old_lines', v_old, 'new_lines', v_lines, 'deposit_cents', case when p_accept then v_deposit else null end,
    'paid_cents', v_paid);
end;
$function$;
