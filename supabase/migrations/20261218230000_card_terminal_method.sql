-- A card payment taken outside the online pay link is recorded by hand, like cash.
--
-- `card` means an online Stripe payment (fee_cents, Stripe ids, refunds through Stripe). A card taken on the
-- contractor's own terminal (Square), or a charge the owner creates by hand outside the app, is none of that, so it
-- gets its own recorded method, `card_terminal`, shown as "Card" (and the Stripe one as "Card (online)"). Until now
-- the crew couldn't record these and the owner entered them as "Other".
--
-- quote_payments.qp_chk and payment_receipts_chk list the allowed methods; both now accept 'card_terminal'.
-- Everything else in each constraint is unchanged. fee_settlements.fs_chk is left alone: a settlement is the
-- contractor paying the office, never a card payment from a customer.
--
-- Undo: supabase/migrations/undo/20261218230000_card_terminal_method.undo.sql
-- Verify: supabase/migrations/verify/20261218230000_card_terminal_method.verify.sql

set local lock_timeout = '5s';

alter table public.quote_payments drop constraint qp_chk;
alter table public.quote_payments add constraint qp_chk CHECK (((method = ANY (ARRAY['card'::text, 'cash'::text, 'card_terminal'::text, 'venmo'::text, 'zelle'::text, 'check'::text, 'other'::text])) AND (status = ANY (ARRAY['pending'::text, 'paid'::text, 'failed'::text, 'refunded'::text, 'voided'::text])) AND (amount_cents > 0) AND (amount_cents <= 100000000) AND (fee_cents >= 0) AND (fee_cents < amount_cents) AND (refunded_cents >= 0) AND (refunded_cents <= amount_cents) AND ((note IS NULL) OR (char_length(note) <= 500))));

alter table public.payment_receipts drop constraint payment_receipts_chk;
alter table public.payment_receipts add constraint payment_receipts_chk CHECK (((receipt_number > 0) AND (token ~ '^[0-9a-f]{32}$'::text) AND (amount_cents > 0) AND (amount_cents <= 100000000) AND (method = ANY (ARRAY['card'::text, 'cash'::text, 'card_terminal'::text, 'venmo'::text, 'zelle'::text, 'check'::text, 'other'::text])) AND ((char_length(customer_name) >= 1) AND (char_length(customer_name) <= 200)) AND ((char_length(paid_to_name) >= 1) AND (char_length(paid_to_name) <= 200)) AND ((payment_note IS NULL) OR (char_length(payment_note) <= 500)) AND ((void_reason IS NULL) OR ((char_length(void_reason) >= 3) AND (char_length(void_reason) <= 300))) AND ((voided_at IS NULL) = (void_reason IS NULL))));
