-- Raleigh Concrete Group - per-person "my crew works the job while I do quote visits"
-- Undo: undo/20261211002151_staff_visits_on_job_days.undo.sql. Check: verify/20261211002151_staff_visits_on_job_days.verify.sql.
--
-- staff.visits_on_job_days: when on, a booked work day and a quote visit on the same date no longer block each
-- other on that person's calendar (src/lib/crm/queries/scheduling.ts). Visits still need an hour between them, and
-- the one-job-per-day cap for the business is untouched. Off by default, so nobody's calendar changes until they
-- tick it in CRM -> Settings -> Working hours. Written by the server (service role) for the signed-in person only.

set local lock_timeout = '5s';

alter table public.staff add column visits_on_job_days boolean default false not null;
