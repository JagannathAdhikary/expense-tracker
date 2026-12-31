-- Group-money integrity guards. Run in the Supabase SQL Editor. Re-runnable.
--
-- Enforces in the database what the app already does, so older cached app builds or
-- direct API calls can't corrupt balances:
--   1. No per-expense settling in a simplified group (would double-count a transfer).
--   2. No leaving a group while you still have unsettled shares there.
--   3. A share's amount / expense / debtor can't be changed in place.
--   4. A settlement must be recorded by one of its two parties, both members; a
--      simplified payment ('transfer') only by its payer, and only in a simplified group.
--   5. A retired group is read-only for money (labels stay editable).
--   6. An expense is locked once money moved against it: a non-payer share settled, or
--      (simplified group) a payment recorded after it was created. Description /
--      category / payment method / date stay editable.
--
-- Only app users ('authenticated' / 'anon') are checked: the SQL editor, the
-- service role and SECURITY DEFINER functions (e.g. close_group_books) pass through.
-- Deletes cascading from a group / profile deletion pass through (pg_trigger_depth).
-- The trigger functions run as the caller (no SECURITY DEFINER), so current_user is
-- the real role; the helpers below are definer-owned read-only checks.

create or replace function public.expense_locked(eid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
           select 1 from public.expense_splits s join public.group_expenses ge on ge.id = s.expense_id
           where s.expense_id = eid and s.debtor_id <> ge.payer_id and s.status = 'done')
      or (exists (
           select 1 from public.expense_splits s join public.group_expenses ge on ge.id = s.expense_id
           where s.expense_id = eid and s.debtor_id <> ge.payer_id)
          and exists (
           select 1 from public.group_expenses ge join public.settlements t on t.group_id = ge.group_id
           where ge.id = eid and t.kind in ('transfer','transfer_closed') and t.created_at > ge.created_at));
$$;

create or replace function public.group_is_retired(gid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.groups where id = gid and retired_at is not null);
$$;

-- 5 + 6: expenses --------------------------------------------------------------
create or replace function public.guard_expense()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then
    if pg_trigger_depth() > 1 then return old; end if; -- cascading from a group / profile delete
    if public.group_is_retired(old.group_id) then
      raise exception 'This group is retired — reactivate it to make changes.' using errcode = 'check_violation';
    end if;
    if public.expense_locked(old.id) then
      raise exception 'Payments have been made against this expense, so it can no longer be deleted.' using errcode = 'check_violation';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if public.group_is_retired(new.group_id) then
      raise exception 'This group is retired — reactivate it to make changes.' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  -- UPDATE: money-affecting columns only; labels / date always pass.
  if (new.amount, new.payer_id, new.split_mode, new.group_id) is distinct from (old.amount, old.payer_id, old.split_mode, old.group_id) then
    if public.group_is_retired(old.group_id) then
      raise exception 'This group is retired — reactivate it to make changes.' using errcode = 'check_violation';
    end if;
    if public.expense_locked(old.id) then
      raise exception 'Payments have been made against this expense — only its description, category, payment method and date can change.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_guard_expense on public.group_expenses;
create trigger trg_guard_expense
  before insert or update or delete on public.group_expenses
  for each row execute function public.guard_expense();

-- 1 + 3 + 5 + 6: shares --------------------------------------------------------
create or replace function public.guard_split()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_gid uuid;
  v_payer uuid;
  v_simplified boolean;
begin
  if current_user not in ('authenticated', 'anon') then return coalesce(new, old); end if;
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if; -- cascade
  select ge.group_id, ge.payer_id, g.simplify_debts into v_gid, v_payer, v_simplified
  from public.group_expenses ge join public.groups g on g.id = ge.group_id
  where ge.id = coalesce(new.expense_id, old.expense_id);
  if not found then return coalesce(new, old); end if;

  if tg_op in ('INSERT', 'DELETE') then
    if public.group_is_retired(v_gid) then
      raise exception 'This group is retired — reactivate it to make changes.' using errcode = 'check_violation';
    end if;
    if public.expense_locked(coalesce(new.expense_id, old.expense_id)) then
      raise exception 'Payments have been made against this expense, so its split can no longer change.' using errcode = 'check_violation';
    end if;
    return coalesce(new, old);
  end if;

  -- UPDATE
  if new.share_amount is distinct from old.share_amount
     or new.expense_id is distinct from old.expense_id
     or new.debtor_id is distinct from old.debtor_id then
    raise exception 'A share’s amount can only change by editing the expense.' using errcode = 'check_violation';
  end if;
  if new.status is distinct from old.status then
    if public.group_is_retired(v_gid) then
      raise exception 'This group is retired — reactivate it to make changes.' using errcode = 'check_violation';
    end if;
    if old.status = 'done' then
      raise exception 'A settled share can’t be reopened.' using errcode = 'check_violation';
    end if;
    if v_simplified and new.debtor_id <> v_payer then
      raise exception 'This group uses simplified debts — settle from the “You owe” card.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_guard_split on public.expense_splits;
create trigger trg_guard_split
  before insert or update or delete on public.expense_splits
  for each row execute function public.guard_split();

-- 4 + 5: settlements -----------------------------------------------------------
drop policy if exists settlements_insert on public.settlements;
create policy settlements_insert on public.settlements
  for insert with check (
    created_by = auth.uid()
    and public.is_group_member(group_id)
    and auth.uid() in (from_user, to_user)
    and from_user <> to_user
    and public.is_member_of(group_id, from_user)
    and public.is_member_of(group_id, to_user)
    and kind in ('manual', 'transfer')
    and (kind <> 'transfer' or from_user = auth.uid())
  );

create or replace function public.guard_settlement()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if public.group_is_retired(new.group_id) then
    raise exception 'This group is retired — reactivate it to make changes.' using errcode = 'check_violation';
  end if;
  if new.kind = 'transfer' and not exists (select 1 from public.groups where id = new.group_id and simplify_debts) then
    raise exception 'Simplify is off in this group — reopen it and settle again.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_guard_settlement on public.settlements;
create trigger trg_guard_settlement
  before insert on public.settlements
  for each row execute function public.guard_settlement();

-- 2: leaving ---------------------------------------------------------------------
create or replace function public.guard_leave()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') or pg_trigger_depth() > 1 then return old; end if;
  if exists (
       select 1 from public.expense_splits s join public.group_expenses ge on ge.id = s.expense_id
       where ge.group_id = old.group_id and s.status = 'pending' and s.share_amount > 0
         and s.debtor_id <> ge.payer_id and (s.debtor_id = old.user_id or ge.payer_id = old.user_id))
     or exists (
       select 1 from public.settlements t
       where t.group_id = old.group_id and t.kind = 'transfer' and old.user_id in (t.from_user, t.to_user)) then
    raise exception 'Settle up first — you still have unsettled shares in this group.' using errcode = 'check_violation';
  end if;
  return old;
end;
$$;
drop trigger if exists trg_guard_leave on public.group_members;
create trigger trg_guard_leave
  before delete on public.group_members
  for each row execute function public.guard_leave();
