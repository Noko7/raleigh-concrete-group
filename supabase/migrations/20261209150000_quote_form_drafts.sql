-- Undo: undo/20261209150000_quote_form_drafts.undo.sql. Check: verify/20261209150000_quote_form_drafts.verify.sql.
--
-- What someone has typed into a quote that hasn't gone out yet, saved a couple of seconds after they stop typing,
-- so a phone that loses signal, a browser that reloads the tab, or a dead battery doesn't cost the crew the quote
-- they wrote in the customer's driveway. The phone also keeps its own copy (localStorage); this row is the copy
-- that survives the phone, and the one the office can see ("Mike started this quote, not sent").
--
--   1. quote_form_drafts: one row per job per writer. `payload` is the form as typed (price, the six sections,
--      line items, options), checked and capped by the server (src/lib/crm/quote-form-draft.ts) before it is
--      stored. It is never shown to the customer and never becomes the quote by itself: the writer still presses
--      Send. Deleted when that writer's quote is sent or saved; the job's deletion takes it too.
--   2. Server only for writes: RLS on, no insert/update/delete for anon or authenticated. The server checks the
--      writer can load the job, then writes as service_role, as bump_job_staff_view does for job_staff_views.
--      The owner reads every row (the job page shows the draft); a contractor reads their own through the server.

set local lock_timeout = '5s';

-- ── 1. The drafts ──────────────────────────────────────────────────────────
create table public.quote_form_drafts (
  quote_id uuid not null,
  staff_id uuid not null,
  payload jsonb not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint quote_form_drafts_pkey PRIMARY KEY (quote_id, staff_id),
  constraint quote_form_drafts_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES quote_requests(id) ON DELETE CASCADE,
  constraint quote_form_drafts_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE,
  -- The server caps it well below this; the check stops anything that gets past it.
  constraint quote_form_drafts_payload_chk CHECK (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 131072)
);

-- ── 2. Who may touch it ─────────────────────────────────────────────────────
alter table public.quote_form_drafts enable row level security;
revoke all on table public.quote_form_drafts from anon, authenticated;
grant select on public.quote_form_drafts to authenticated;
grant select, insert, update, delete on public.quote_form_drafts to service_role;

create policy "owner reads quote drafts" on public.quote_form_drafts as permissive for select to authenticated
  using (is_owner());
