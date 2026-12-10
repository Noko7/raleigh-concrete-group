-- Undo 20261210233000_staff_visits_on_job_days: the setting goes, and a work day blocks quote visits again for
-- everyone. Bookings already made that overlap stay as they are. Deploy the app without the setting first, or
-- saving working hours fails until then.

set local lock_timeout = '5s';

alter table public.staff drop column if exists visits_on_job_days;
