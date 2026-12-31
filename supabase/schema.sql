-- ============================================================================
-- Expense Tracker — group splitting schema
-- Run this in the Supabase SQL Editor (Dashboard → SQL → New query → Run).
-- Safe to re-run: uses "if not exists" / "or replace" and drops policies first.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- One row per authenticated user, mirroring auth.users. Populated by a trigger.
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  email        text,
  display_name text,
  avatar_url   text,
  sync_enabled boolean not null default false,   -- server-authoritative personal-sync switch
  upi_id       text,                              -- PRIMARY VPA (name@provider) co-members pay to
  upi_ids      text[] not null default '{}',      -- all the user's VPAs; upi_id is one of these
  phone        text,                              -- mobile number (format-validated only; not OTP-verified)
  created_at   timestamptz not null default now()
);
-- For projects created before these columns were added:
alter table public.profiles add column if not exists sync_enabled boolean not null default false;
alter table public.profiles add column if not exists upi_id text;
alter table public.profiles add column if not exists upi_ids text[] not null default '{}';
alter table public.profiles add column if not exists phone text;

create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  invite_code text not null unique,           -- short shareable code to join
  icon        text,                            -- emoji shown as the group's icon
  color       text,                            -- hex tile background for the icon
  retired_at  timestamptz,                     -- when the group was retired (null = active)
  simplify_debts boolean not null default false, -- group-wide: minimize the number of repayments
  is_direct   boolean not null default false,   -- hidden "direct split" container (friends, not a real group)
  created_by  uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now()
);
-- For projects created before group icon/color were added:
alter table public.groups add column if not exists icon text;
alter table public.groups add column if not exists color text;
-- For projects created before group retiring (archive) was added:
alter table public.groups add column if not exists retired_at timestamptz;
-- For projects created before group photos were added (URL of an uploaded image):
alter table public.groups add column if not exists photo_url text;
-- For projects created before group-wide debt simplification was added:
alter table public.groups add column if not exists simplify_debts boolean not null default false;
-- For projects created before direct (group-less) splits were added:
alter table public.groups add column if not exists is_direct boolean not null default false;

create table if not exists public.group_members (
  group_id  uuid not null references public.groups(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade,
  role      text not null default 'member',   -- 'owner' | 'member'
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table if not exists public.group_expenses (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.groups(id) on delete cascade,
  payer_id    uuid not null references public.profiles(id) on delete cascade,
  amount      numeric(12,2) not null check (amount > 0),
  description text,
  category    text,
  pay         text,
  spent_on    date not null default current_date,
  split_mode  text not null default 'equal' check (split_mode in ('equal','amount','percent','shares')),
  -- Who logged it (may differ from payer_id when added on someone's behalf). Immutable.
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  -- Groups the per-payer parts of one multi-payer bill (NULL = a plain expense).
  bill_id     uuid,
  created_at  timestamptz not null default now()
);
-- For projects created before payment method was added:
alter table public.group_expenses add column if not exists pay text;
-- Time of day the expense happened (HH:MM, local to the spender; no seconds). NULL on older rows —
-- the app then treats when the row was saved as the spent time. See migration_spent_at.sql.
alter table public.group_expenses add column if not exists spent_at time;

-- Group chat: one text message per row. Immutable in v1 (no edit/delete policy).
create table if not exists public.group_messages (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups(id) on delete cascade,
  sender_id  uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists group_messages_group_created on public.group_messages(group_id, created_at);

create table if not exists public.expense_splits (
  id           uuid primary key default gen_random_uuid(),
  expense_id   uuid not null references public.group_expenses(id) on delete cascade,
  debtor_id    uuid not null references public.profiles(id) on delete cascade,
  share_amount numeric(12,2) not null check (share_amount >= 0),
  status       text not null default 'pending' check (status in ('pending','done')),
  settled_at   timestamptz,
  -- Per-user personalization of a group expense (does not affect other members):
  cat          text,
  pay          text,
  note         text,
  unique (expense_id, debtor_id)
);
-- For projects created before personalization was added:
alter table public.expense_splits add column if not exists cat text;
alter table public.expense_splits add column if not exists pay text;
alter table public.expense_splits add column if not exists note text;

-- Settlement log: records a real "Settle up" payment that discharges the net debt
-- between two members. Debts themselves are NOT stored here — they are computed
-- live by netting pending expense_splits in both directions (see netBetween in
-- src/split.js), so opposing expenses cancel automatically and deleting an expense
-- reverts the net for free. A settlement only records money actually paid back.
-- Direction: `from_user` (who owed) paid `to_user` (who was owed).
create table if not exists public.settlements (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups(id) on delete cascade,
  from_user  uuid not null references public.profiles(id) on delete cascade,
  to_user    uuid not null references public.profiles(id) on delete cascade,
  amount     numeric(12,2) not null check (amount > 0),
  kind       text not null default 'manual' check (kind in ('manual','simplified','transfer','transfer_closed')),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists idx_settlements_group on public.settlements(group_id);

create index if not exists idx_group_members_user on public.group_members(user_id);
create index if not exists idx_group_expenses_group on public.group_expenses(group_id);
create index if not exists idx_expense_splits_debtor on public.expense_splits(debtor_id);
create index if not exists idx_expense_splits_expense on public.expense_splits(expense_id);

-- ---------------------------------------------------------------------------
-- Membership helper (SECURITY DEFINER avoids RLS recursion on group_members)
-- ---------------------------------------------------------------------------
create or replace function public.is_group_member(gid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.group_members
    where group_id = gid and user_id = auth.uid()
  );
$$;

-- Find a registered user by EXACT mobile number (last 10 digits), for adding to a
-- group. SECURITY DEFINER so it can read profiles without exposing the whole table
-- to the client — it only ever returns a single exact match, so the directory
-- can't be browsed/enumerated. Returns nothing if no one has that number.
create or replace function public.find_user_by_phone(p_phone text)
returns table(id uuid, display_name text, avatar_url text)
language sql
security definer
set search_path = public
stable
as $$
  select p.id, p.display_name, p.avatar_url
  from public.profiles p
  where p.phone is not null
    and length(regexp_replace(p_phone, '\D', '', 'g')) >= 10
    and right(regexp_replace(p.phone, '\D', '', 'g'), 10) = right(regexp_replace(p_phone, '\D', '', 'g'), 10)
    and p.id <> auth.uid()
  limit 1;
$$;
revoke all on function public.find_user_by_phone(text) from public, anon;
grant execute on function public.find_user_by_phone(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Auto-create a profile row when a new auth user signs up
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', new.email),
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Row-Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles       enable row level security;
alter table public.groups         enable row level security;
alter table public.group_members  enable row level security;
alter table public.group_expenses enable row level security;
alter table public.expense_splits enable row level security;
alter table public.settlements    enable row level security;
alter table public.group_messages enable row level security;

-- profiles ------------------------------------------------------------------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select using (
    id = auth.uid()
    -- co-members can see each other (needed to render names/avatars in a group)
    or exists (
      select 1 from public.group_members gm1
      join public.group_members gm2 on gm1.group_id = gm2.group_id
      where gm1.user_id = auth.uid() and gm2.user_id = profiles.id
    )
  );

drop policy if exists profiles_upsert on public.profiles;
create policy profiles_upsert on public.profiles
  for insert with check (id = auth.uid());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update using (id = auth.uid());

-- groups --------------------------------------------------------------------
drop policy if exists groups_select on public.groups;
create policy groups_select on public.groups
  for select using (public.is_group_member(id) or created_by = auth.uid());

drop policy if exists groups_insert on public.groups;
create policy groups_insert on public.groups
  for insert with check (created_by = auth.uid());

-- Any member may update the group (e.g. its icon/color). Renaming/other edits
-- are still member-level; deletion remains creator-only.
drop policy if exists groups_update on public.groups;
create policy groups_update on public.groups
  for update using (public.is_group_member(id) or created_by = auth.uid());

-- Only the creator/owner may delete the group (cascades to members/expenses/splits).
drop policy if exists groups_delete on public.groups;
create policy groups_delete on public.groups
  for delete using (created_by = auth.uid());

-- Allow looking up a group by invite code in order to join (read the row to get its id).
drop policy if exists groups_select_by_code on public.groups;
create policy groups_select_by_code on public.groups
  for select using (true);
-- NOTE: the above makes group rows discoverable; invite_code is a secret handle.
-- If you prefer stricter behavior, remove groups_select_by_code and use an RPC to join.

-- group_members -------------------------------------------------------------
drop policy if exists members_select on public.group_members;
create policy members_select on public.group_members
  for select using (public.is_group_member(group_id));

-- A user may add THEMSELVES (join by code), and any existing member may add
-- others to a group they belong to (add-by-friend). The added user_id must be a
-- real profile (FK enforces that); the search UI only surfaces the adder's friends.
drop policy if exists members_insert_self on public.group_members;
drop policy if exists members_insert on public.group_members;
create policy members_insert on public.group_members
  for insert with check (user_id = auth.uid() or public.is_group_member(group_id));

drop policy if exists members_delete_self on public.group_members;
create policy members_delete_self on public.group_members
  for delete using (user_id = auth.uid());

-- group_expenses ------------------------------------------------------------
drop policy if exists expenses_select on public.group_expenses;
create policy expenses_select on public.group_expenses
  for select using (public.is_group_member(group_id));

-- Any member may log an expense (as themselves, created_by) for any member payer — see
-- migration_paid_by_other.sql. The payer or the logger may edit / delete it.
create or replace function public.is_member_of(gid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.group_members where group_id = gid and user_id = uid);
$$;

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
create index if not exists idx_group_expenses_bill on public.group_expenses(bill_id) where bill_id is not null;

-- Simplify-debts lock (migration_simplify_guard.sql): a group with payments settled
-- through simplified debts (settlements.kind = 'transfer') must keep simplify_debts on,
-- since only the simplified view counts those payments.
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

-- Close the books of a fully-settled simplified group (migration_close_books.sql):
-- when every balance is exactly 0, pending shares -> done, transfers -> 'transfer_closed'.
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

drop policy if exists expenses_insert on public.group_expenses;
create policy expenses_insert on public.group_expenses
  for insert with check (
    created_by = auth.uid()
    and public.is_group_member(group_id)
    and public.is_member_of(group_id, payer_id)
  );

drop policy if exists expenses_update on public.group_expenses;
create policy expenses_update on public.group_expenses
  for update
  using ((payer_id = auth.uid() or created_by = auth.uid()) and public.is_group_member(group_id))
  with check (public.is_member_of(group_id, payer_id));

drop policy if exists expenses_delete on public.group_expenses;
create policy expenses_delete on public.group_expenses
  for delete using ((payer_id = auth.uid() or created_by = auth.uid()) and public.is_group_member(group_id));

-- group_messages ------------------------------------------------------------
-- Any member of the group may read the chat; only a member posting as themselves
-- may write. Immutable in v1 — no update/delete policy (so nobody can edit/remove).
drop policy if exists messages_select on public.group_messages;
create policy messages_select on public.group_messages
  for select using (public.is_group_member(group_id));

drop policy if exists messages_insert on public.group_messages;
create policy messages_insert on public.group_messages
  for insert with check (sender_id = auth.uid() and public.is_group_member(group_id));

-- expense_splits ------------------------------------------------------------
drop policy if exists splits_select on public.expense_splits;
create policy splits_select on public.expense_splits
  for select using (
    exists (
      select 1 from public.group_expenses ge
      where ge.id = expense_splits.expense_id and public.is_group_member(ge.group_id)
    )
  );

-- Whoever may manage the expense (payer or logger) creates its split rows. Only the
-- payer's own share may start 'done' — no one can pre-mark someone else's share paid.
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

-- A debtor may update THEIR OWN split (mark done); the payer may update any split in
-- their expense (e.g. corrections). Neither can touch other members' shares otherwise.
drop policy if exists splits_update on public.expense_splits;
create policy splits_update on public.expense_splits
  for update using (
    debtor_id = auth.uid()
    or exists (
      select 1 from public.group_expenses ge
      where ge.id = expense_splits.expense_id and ge.payer_id = auth.uid()
    )
  );

-- The payer or logger may delete the expense's splits (needed when re-splitting on edit).
drop policy if exists splits_delete on public.expense_splits;
create policy splits_delete on public.expense_splits
  for delete using (
    exists (
      select 1 from public.group_expenses ge
      where ge.id = expense_splits.expense_id
        and (ge.payer_id = auth.uid() or ge.created_by = auth.uid())
    )
  );

-- settlements ---------------------------------------------------------------
drop policy if exists settlements_select on public.settlements;
create policy settlements_select on public.settlements
  for select using (public.is_group_member(group_id));


-- A settlement is deletable only by whoever recorded it (to undo a mistaken settle-up).
drop policy if exists settlements_delete on public.settlements;
create policy settlements_delete on public.settlements
  for delete using (created_by = auth.uid());

-- ---------------------------------------------------------------------------
-- Group-money integrity guards (= migration_integrity.sql).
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

-- ---------------------------------------------------------------------------
-- Realtime: broadcast changes so members see settlements live.
-- Guarded so re-applying the schema doesn't error on already-published tables.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['group_expenses','expense_splits','settlements','groups','group_members','group_messages'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ============================================================================
-- Personal expense cloud sync (optional, per-user).
-- Each row mirrors a local record; `id` is the app's numeric record id, unique
-- per user. Soft-deletes via `deleted` so removals propagate across devices;
-- `updated_at` drives last-write-wins merging.
-- ============================================================================
create table if not exists public.personal_expenses (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  id         bigint not null,               -- app record id (Date.now()-based)
  amt        numeric(12,2) not null,
  cat        text,
  pay        text,
  descr      text,
  spent_on   date not null,
  deleted    boolean not null default false,
  updated_at bigint not null,               -- client ms timestamp for LWW
  primary key (user_id, id)
);

alter table public.personal_expenses add column if not exists spent_at time; -- time of day (HH:MM); NULL on older rows
alter table public.personal_expenses enable row level security;

drop policy if exists personal_all on public.personal_expenses;
create policy personal_all on public.personal_expenses
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ============================================================================
-- Web Push subscriptions. One row per browser/device a user opted in from. The
-- notify-expense Edge Function reads these with the service_role key (bypasses
-- RLS) to push to a group's other members; users only touch their own rows.
-- ============================================================================
create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists idx_push_subs_user on public.push_subscriptions(user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists push_subs_all on public.push_subscriptions;
create policy push_subs_all on public.push_subscriptions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
