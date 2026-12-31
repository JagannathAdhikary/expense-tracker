-- Simplify-debts lock. Run in the Supabase SQL Editor. Re-runnable.
--
-- Payments settled from the simplified view are stored as settlements of kind
-- 'transfer'. Only the simplified view counts them; the pair-by-pair view (Simplify
-- off) reads pending shares alone and would drop them, over-stating what the payers
-- owe. So a group with any transfer must keep simplify_debts = true. The app refuses
-- the toggle too (src/simplifyGuard.js); this trigger also covers older cached builds.

create or replace function public.guard_simplify_off()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.simplify_debts and not new.simplify_debts
     and exists (select 1 from public.settlements s where s.group_id = new.id and s.kind = 'transfer') then
    raise exception 'simplify_locked: this group has payments settled through simplified debts'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_simplify_off on public.groups;
create trigger trg_guard_simplify_off
  before update of simplify_debts on public.groups
  for each row execute function public.guard_simplify_off();
