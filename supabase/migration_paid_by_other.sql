-- "Paid by someone else": a member may log a group expense on behalf of the member who
-- actually paid it (Splitwise-style). Run in the Supabase SQL Editor BEFORE using the new
-- app build. Re-runnable.
--
-- Model: payer_id stays "whose money it was" — every balance, settle and simplify rule keys
-- off it, so none of that changes. The new created_by records who typed it in. Edit/delete
-- is allowed to the payer OR the logger; only the payer (or each debtor, for their own
-- share) can mark shares settled, exactly as before.

-- 1) Who logged it. Back-filled to the payer for existing rows (nothing changes for them).
alter table public.group_expenses
  add column if not exists created_by uuid references public.profiles(id) on delete set null;
update public.group_expenses set created_by = payer_id where created_by is null;
alter table public.group_expenses alter column created_by set default auth.uid();

-- 2) Reserved for multi-payer bills (next step): the per-payer parts of one bill share a
--    bill_id. Unused until then; NULL means a plain single-payer expense.
alter table public.group_expenses add column if not exists bill_id uuid;
create index if not exists idx_group_expenses_bill on public.group_expenses(bill_id) where bill_id is not null;

-- 3) created_by can't be reassigned later (it decides who may edit).
create or replace function public.keep_expense_creator()
returns trigger
language plpgsql
as $$
begin
  new.created_by := old.created_by;
  return new;
end;
$$;
drop trigger if exists trg_keep_expense_creator on public.group_expenses;
create trigger trg_keep_expense_creator
  before update on public.group_expenses
  for each row execute function public.keep_expense_creator();

-- Membership test for an arbitrary user (the chosen payer must belong to the group).
create or replace function public.is_member_of(gid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.group_members where group_id = gid and user_id = uid);
$$;

-- 4) Policies.
-- Insert: you log it as yourself, you're in the group, and the payer is in the group too.
drop policy if exists expenses_insert on public.group_expenses;
create policy expenses_insert on public.group_expenses
  for insert with check (
    created_by = auth.uid()
    and public.is_group_member(group_id)
    and public.is_member_of(group_id, payer_id)
  );

-- Update / delete: the payer or the logger (still a member). A re-assigned payer must be a member.
drop policy if exists expenses_update on public.group_expenses;
create policy expenses_update on public.group_expenses
  for update
  using ((payer_id = auth.uid() or created_by = auth.uid()) and public.is_group_member(group_id))
  with check (public.is_member_of(group_id, payer_id));

drop policy if exists expenses_delete on public.group_expenses;
create policy expenses_delete on public.group_expenses
  for delete using ((payer_id = auth.uid() or created_by = auth.uid()) and public.is_group_member(group_id));

-- Splits: whoever may manage the expense writes its split rows. A new row may only start
-- 'done' for the PAYER's own share, so nobody can log an expense with someone else's
-- share pre-marked as paid (which would also lock the expense against edits).
drop policy if exists splits_insert on public.expense_splits;
create policy splits_insert on public.expense_splits
  for insert with check (
    exists (
      select 1 from public.group_expenses ge
      where ge.id = expense_splits.expense_id
        and (ge.payer_id = auth.uid() or ge.created_by = auth.uid())
        and (expense_splits.status = 'pending' or expense_splits.debtor_id = ge.payer_id)
    )
  );

drop policy if exists splits_delete on public.expense_splits;
create policy splits_delete on public.expense_splits
  for delete using (
    exists (
      select 1 from public.group_expenses ge
      where ge.id = expense_splits.expense_id
        and (ge.payer_id = auth.uid() or ge.created_by = auth.uid())
    )
  );
-- (splits_update is unchanged: a debtor marks their own share; the payer may mark any
--  share of their expense. The logger gets no settle rights over the payer's money.)
