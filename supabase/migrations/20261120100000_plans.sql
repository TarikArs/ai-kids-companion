-- Plans and daily limits (2026-11-20).
--   Every family has a plan. A plan sets how many photos, voice messages and other requests (help taps, typed
--   answers) Silia handles per family and per day (UTC day). At launch every family is on « free ».
--   « plus » ($8 / month) exists but is not on sale yet: plans.on_sale = false. Nothing in the app sells it yet.
--
-- Change limits, or put a family on a plan, here in the database (no new app build needed):
--   update public.plans set limits = '{"photo": 30, "audio": 40, "prompt": 80}' where id = 'free';
--   insert into public.household_plans (household_id, plan_id, paid_until) values ('<household uuid>', 'plus', now() + interval '1 month')
--     on conflict (household_id) do update set plan_id = excluded.plan_id, paid_until = excluded.paid_until;
--   update public.app_settings set value = 'false'::jsonb where key = 'limits_enabled';   -- turn every limit off
--
-- A limit set to null means no limit for that kind. A family without a household_plans row is on « free ».
-- Run once in the SQL Editor.

-- 1. Plans -------------------------------------------------------------------------------------------------
create table if not exists public.plans (
  id text primary key,
  name text not null,
  price_cents int not null default 0,
  currency text not null default 'USD',
  billing_interval text check (billing_interval in ('month', 'year')),
  /** Per family and per day: photo = photos read, audio = voice messages, prompt = taps for help and typed answers. */
  limits jsonb not null,
  /** false = exists but cannot be bought yet. */
  on_sale boolean not null default false,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

insert into public.plans (id, name, price_cents, currency, billing_interval, limits, on_sale, sort) values
  ('free', 'Gratuit', 0, 'USD', null, '{"photo": 15, "audio": 25, "prompt": 40}', true, 0),
  ('plus', 'Plus', 800, 'USD', 'month', '{"photo": 150, "audio": 250, "prompt": 400}', false, 1)
on conflict (id) do nothing;

-- 2. The family's plan (only the server writes it: a parent cannot change their own plan) --------------------
create table if not exists public.household_plans (
  household_id uuid primary key references public.households (id) on delete cascade,
  plan_id text not null references public.plans (id),
  /** End of the paid period; after it the family is back on « free ». null = no end (gift, test account). */
  paid_until timestamptz,
  /** Store or payment reference, filled in when payments exist. */
  external_ref text,
  updated_at timestamptz not null default now()
);

-- 3. What each family used today ------------------------------------------------------------------------------
create table if not exists public.usage_daily (
  household_id uuid not null references public.households (id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  kind text not null check (kind in ('photo', 'audio', 'prompt')),
  used int not null default 0,
  primary key (household_id, day, kind)
);

-- 4. Switches -------------------------------------------------------------------------------------------------
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.app_settings (key, value) values ('limits_enabled', 'true'::jsonb) on conflict (key) do nothing;

-- 5. Who can read what: parents see the plans, their own plan and their own usage; nobody writes from the app.
alter table public.plans enable row level security;
alter table public.household_plans enable row level security;
alter table public.usage_daily enable row level security;
alter table public.app_settings enable row level security;

drop policy if exists plans_read on public.plans;
create policy plans_read on public.plans for select to authenticated using (true);
drop policy if exists household_plans_read on public.household_plans;
create policy household_plans_read on public.household_plans for select to authenticated using (public.is_household_member(household_id));
drop policy if exists usage_daily_read on public.usage_daily;
create policy usage_daily_read on public.usage_daily for select to authenticated using (public.is_household_member(household_id));

-- 6. The family's plan right now (paid period over = free) --------------------------------------------------------
create or replace function public.household_plan(p_household uuid)
returns table (plan_id text, name text, limits jsonb, paid_until timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.name, p.limits, hp.paid_until
  from public.plans p
  left join public.household_plans hp on hp.household_id = p_household
  where p.id = case when hp.plan_id is not null and (hp.paid_until is null or hp.paid_until > now()) then hp.plan_id else 'free' end
    -- a parent sees only their own family's plan; the server (no signed-in user) sees any
    and (auth.uid() is null or public.is_household_member(p_household));
$$;
revoke all on function public.household_plan(uuid) from public, anon;
grant execute on function public.household_plan(uuid) to authenticated, service_role;

-- 7. Use one request of a kind, if the family still has some today (atomic: two devices at once cannot both pass
--    the last one). Returns allowed, used (after this one), the limit (null = none) and the plan.
create or replace function public.use_quota(p_household uuid, p_kind text, p_amount int default 1)
returns table (allowed boolean, used int, day_limit int, plan_id text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_plan text;
  v_limits jsonb;
  v_limit int;
  v_used int;
  v_on boolean;
  v_day date := (now() at time zone 'utc')::date;
begin
  if p_kind not in ('photo', 'audio', 'prompt') then raise exception 'unknown kind %', p_kind; end if;
  select coalesce((select value::text::boolean from public.app_settings where key = 'limits_enabled'), true) into v_on;
  select hp.plan_id, hp.limits into v_plan, v_limits from public.household_plan(p_household) hp;
  v_limit := case when v_on and v_limits ? p_kind and jsonb_typeof(v_limits -> p_kind) = 'number' then (v_limits ->> p_kind)::int end;

  insert into public.usage_daily as u (household_id, day, kind, used) values (p_household, v_day, p_kind, 0)
  on conflict (household_id, day, kind) do nothing;
  -- lock the row: the check and the increment happen together
  select u.used into v_used from public.usage_daily u where u.household_id = p_household and u.day = v_day and u.kind = p_kind for update;

  if v_limit is not null and v_used + p_amount > v_limit then
    return query select false, v_used, v_limit, v_plan;
    return;
  end if;
  update public.usage_daily u set used = u.used + p_amount where u.household_id = p_household and u.day = v_day and u.kind = p_kind;
  return query select true, v_used + p_amount, v_limit, v_plan;
end;
$$;
revoke all on function public.use_quota(uuid, text, int) from public, anon, authenticated;
grant execute on function public.use_quota(uuid, text, int) to service_role;

-- 8. Old usage rows are not needed long (the privacy policy keeps technical data 30 days) ---------------------------
-- purge-old can delete usage_daily rows older than 30 days; small table, safe to keep meanwhile.
