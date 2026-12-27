-- Simplified-debt payments are now recorded as one 'transfer' settlement per payment
-- (counted in the group nets) instead of flipping every pending share to 'done'.
-- Run in the Supabase SQL Editor BEFORE using the new app build. Re-runnable.
do $$ begin
  alter table public.settlements drop constraint if exists settlements_kind_check;
  alter table public.settlements
    add constraint settlements_kind_check check (kind in ('manual','simplified','transfer'));
end $$;
