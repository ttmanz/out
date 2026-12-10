-- New subscription mode: "Feature + Venue Plan" (mode = 'feature_venue_plan').
--
--   Members : free, except the features an admin marks "Paid" (Admin -> Access Control ->
--             Paid / Premium Features). To use a paid feature a member needs an active member
--             subscription (monthly / 6-month / yearly) or a one-off unlock of that feature.
--             Everything not marked Paid stays free.
--   Venues  : a free trial (subscription_settings.venue_trial_days, default 30 days from signup),
--             then a paid Venue plan (monthly / 6-month / yearly) to use the venue tools.
--             An unpaid venue still works like a member for everything else.
--
-- It is the member side of 'free_except' plus the venue side of 'venue_plan'. Like Levels and
-- Venue Plan it is enforced here on the server, not only hidden in the app.
--
-- Adding the mode changes nothing by itself: the live mode stays whatever it is today until an
-- admin picks this one.

-- 1. Allow the new mode -------------------------------------------------------------------

alter table public.subscription_settings drop constraint subscription_settings_mode_check;
alter table public.subscription_settings add constraint subscription_settings_mode_check
  check (mode in ('free', 'levels', 'venue_plan', 'feature_venue_plan', 'free_until', 'free_except', 'free_except_venue'));

-- 2. Venue tools: same trial-then-pay rule as 'venue_plan' ---------------------------------

create or replace function public.venue_has_access(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when coalesce((select mode from subscription_settings where id = 'global'), 'free')
         not in ('venue_plan', 'feature_venue_plan') then true
    else coalesce((
      select case
        when p.is_admin or p.is_staff then true
        when p.account_type is distinct from 'venue_owner' then true
        when p.subscription_expires_at > now()
             and exists (select 1 from subscription_plans sp where sp.id = p.subscription_plan) then true
        when p.created_at + make_interval(days => (select venue_trial_days from subscription_settings where id = 'global')) > now() then true
        else false
      end
      from profiles p where p.id = p_user_id
    ), false)
  end;
$$;

-- 3. Paid features: the database refuses content in a paid feature without a plan/unlock ----

create or replace function public.feature_allowed(p_user uuid, p_feature text)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_mode text;
  v_bypass boolean;
  v_min text;
  v_paid boolean;
begin
  v_mode := coalesce((select mode from subscription_settings where id = 'global'), 'free');

  if v_mode not in ('levels', 'feature_venue_plan') then
    return true;
  end if;

  select (is_admin or is_staff) into v_bypass from profiles where id = p_user;
  if coalesce(v_bypass, false) then
    return true;
  end if;

  if v_mode = 'feature_venue_plan' then
    select is_paid into v_paid from feature_access where feature_key = p_feature;
    if not found or not coalesce(v_paid, false) then
      return true;                                   -- not a paid feature
    end if;
    if exists (                                      -- any active subscription (member or venue)
      select 1 from profiles p
      join subscription_plans sp on sp.id = p.subscription_plan
      where p.id = p_user and p.subscription_expires_at > now()
    ) then
      return true;
    end if;
    return exists (select 1 from user_feature_unlocks where user_id = p_user and feature_key = p_feature);
  end if;

  -- 'levels'
  select min_tier into v_min from feature_access where feature_key = p_feature;
  if not found then
    return true;
  end if;

  return tier_rank(member_tier(p_user)) >= tier_rank(v_min);
end;
$$;

revoke all on function public.feature_allowed(uuid, text) from public, anon;
grant execute on function public.feature_allowed(uuid, text) to authenticated;

create or replace function public.enforce_feature_level()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_author uuid;
begin
  v_author := (to_jsonb(new) ->> TG_ARGV[0])::uuid;
  if not feature_allowed(v_author, TG_ARGV[1]) then
    if coalesce((select mode from subscription_settings where id = 'global'), 'free') = 'feature_venue_plan' then
      raise exception 'This is a paid feature - subscribe or unlock it to use it'
        using errcode = 'P0001';
    end if;
    raise exception 'This feature needs the % level or higher',
      (select min_tier from feature_access where feature_key = TG_ARGV[1])
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- 4. Which plans are listed follows the mode: members see the original member plans, venues the venue plans

create or replace function public.sync_plan_visibility(p_mode text)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.subscription_plans
     set is_active = case
       when p_mode = 'levels'             then (tier_key is not null and audience = 'member')
       when p_mode = 'venue_plan'         then (audience = 'venue')
       when p_mode = 'feature_venue_plan' then (audience = 'venue' or (tier_key is null and audience = 'member'))
       else                                    (tier_key is null and audience = 'member')
     end;
$$;

revoke all on function public.sync_plan_visibility(text) from public, anon, authenticated;
