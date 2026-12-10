-- Feature + Venue Plan: a Paid feature is unlocked by a subscription ONLY.
-- The first version of the mode also accepted a one-off feature unlock; remove that so a
-- member who wants a Paid feature has to subscribe (any active member or venue plan).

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
    return exists (                                  -- any active subscription (member or venue plan)
      select 1 from profiles p
      join subscription_plans sp on sp.id = p.subscription_plan
      where p.id = p_user and p.subscription_expires_at > now()
    );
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
      raise exception 'This is a paid feature - subscribe to use it'
        using errcode = 'P0001';
    end if;
    raise exception 'This feature needs the % level or higher',
      (select min_tier from feature_access where feature_key = TG_ARGV[1])
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
