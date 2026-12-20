-- Spent-at time: record the time of day an expense happened (HH:MM; the app never stores seconds).
-- Run once in the Supabase SQL editor. Safe to re-run.
--
-- Older rows keep spent_at = NULL; the app treats the time they were last saved
-- (personal: updated_at, group: created_at) as their spent time until they're edited.
-- The app also keeps working (without times) if this hasn't been run yet.

alter table public.group_expenses    add column if not exists spent_at time;
alter table public.personal_expenses add column if not exists spent_at time;
