-- Undo quote_form_drafts. Any quote someone has typed but not sent or saved is lost here (the phones keep their own
-- copy until it is sent). Deploy the app without the feature first: the current code reads and writes this table.

set local lock_timeout = '5s';

drop policy if exists "owner reads quote drafts" on public.quote_form_drafts;
drop table if exists public.quote_form_drafts;
