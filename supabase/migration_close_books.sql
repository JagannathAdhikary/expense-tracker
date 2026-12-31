-- Close the books of a fully-settled simplified group. Run in the Supabase SQL Editor.
-- Re-runnable.
--
-- In a simplified group, payments are 'transfer' settlements and no share is flipped,
-- so shares stay 'pending' after their debt is paid. Once EVERY balance in the group is
-- exactly 0, this function (called by the app after a settle) marks all pending shares
-- done and turns the transfers into history ('transfer_closed', not counted). Balances
-- stay 0 in both views, expenses read as settled, and Simplify can be turned off again.
--
-- Safe by construction: the balance check and both updates run in ONE statement (one
-- snapshot), touching only the rows that were checked; it does nothing unless every net
-- is exactly 0, at least one transfer exists, and everyone involved is still a member.

do $$ begin
  alter table public.settlements drop constraint if exists settlements_kind_check;
  alter table public.settlements
    add constraint settlements_kind_check check (kind in ('manual','simplified','transfer','transfer_closed'));
end $$;

create or replace function public.close_group_books(gid uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ok boolean;
  v_splits int;
  v_transfers int;
begin
  if auth.uid() is null or not exists (select 1 from public.group_members where group_id = gid and user_id = auth.uid()) then
    raise exception 'not_a_member' using errcode = 'insufficient_privilege';
  end if;
  -- One close at a time per group; retired (read-only) groups are left alone.
  perform 1 from public.groups where id = gid and retired_at is null for update;
  if not found then
    return jsonb_build_object('closed', false, 'reason', 'retired_or_missing');
  end if;

  with sp as (
    select es.id, es.debtor_id, ge.payer_id, es.share_amount
    from public.expense_splits es
    join public.group_expenses ge on ge.id = es.expense_id
    where ge.group_id = gid and es.status = 'pending' and es.debtor_id <> ge.payer_id
  ),
  tr as (
    select id, from_user, to_user, amount from public.settlements where group_id = gid and kind = 'transfer'
  ),
  people as (
    select debtor_id as u from sp union select payer_id from sp
    union select from_user from tr union select to_user from tr
  ),
  nets as (
    select p.u,
        coalesce((select sum(share_amount) from sp where debtor_id = p.u), 0)
      - coalesce((select sum(share_amount) from sp where payer_id  = p.u), 0)
      - coalesce((select sum(amount) from tr where from_user = p.u), 0)
      + coalesce((select sum(amount) from tr where to_user   = p.u), 0) as net
    from people p
  ),
  chk as (
    select exists (select 1 from tr)
       and not exists (select 1 from nets where net <> 0)
       and not exists (select 1 from people where u not in (select user_id from public.group_members where group_id = gid)) as ok
  ),
  u1 as (
    update public.expense_splits set status = 'done', settled_at = now()
    where id in (select id from sp) and status = 'pending' and (select ok from chk)
    returning 1
  ),
  u2 as (
    update public.settlements set kind = 'transfer_closed'
    where id in (select id from tr) and kind = 'transfer' and (select ok from chk)
    returning 1
  )
  select (select ok from chk), (select count(*) from u1), (select count(*) from u2)
    into v_ok, v_splits, v_transfers;

  return jsonb_build_object('closed', coalesce(v_ok, false), 'splits', v_splits, 'transfers', v_transfers);
end;
$$;

revoke all on function public.close_group_books(uuid) from public;
grant execute on function public.close_group_books(uuid) to authenticated;
