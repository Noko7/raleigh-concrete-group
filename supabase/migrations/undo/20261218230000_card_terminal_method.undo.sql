-- Undo 20261218230000_card_terminal_method: the two constraints go back to the old method list.
-- This FAILS if any quote_payments or payment_receipts row already has method = 'card_terminal'. In that case,
-- first change those rows (the owner decides: usually to 'other', or to 'cash' if that is closer), in both tables,
-- then run this. Deploy the app without the Card option first, or the crew's form will hit the old check.

set local lock_timeout = '5s';

alter table public.quote_payments drop constraint qp_chk;
alter table public.quote_payments add constraint qp_chk CHECK (((method = ANY (ARRAY['card'::text, 'cash'::text, 'venmo'::text, 'zelle'::text, 'check'::text, 'other'::text])) AND (status = ANY (ARRAY['pending'::text, 'paid'::text, 'failed'::text, 'refunded'::text, 'voided'::text])) AND (amount_cents > 0) AND (amount_cents <= 100000000) AND (fee_cents >= 0) AND (fee_cents < amount_cents) AND (refunded_cents >= 0) AND (refunded_cents <= amount_cents) AND ((note IS NULL) OR (char_length(note) <= 500))));

alter table public.payment_receipts drop constraint payment_receipts_chk;
alter table public.payment_receipts add constraint payment_receipts_chk CHECK (((receipt_number > 0) AND (token ~ '^[0-9a-f]{32}$'::text) AND (amount_cents > 0) AND (amount_cents <= 100000000) AND (method = ANY (ARRAY['card'::text, 'cash'::text, 'venmo'::text, 'zelle'::text, 'check'::text, 'other'::text])) AND ((char_length(customer_name) >= 1) AND (char_length(customer_name) <= 200)) AND ((char_length(paid_to_name) >= 1) AND (char_length(paid_to_name) <= 200)) AND ((payment_note IS NULL) OR (char_length(payment_note) <= 500)) AND ((void_reason IS NULL) OR ((char_length(void_reason) >= 3) AND (char_length(void_reason) <= 300))) AND ((voided_at IS NULL) = (void_reason IS NULL))));
