-- Server-side app settings so values like the story lifetime can be changed without a new app build.
-- Today the app hard-codes STORY_EXPIRY_DAYS = 5. A future build will read 'story_expiry_days'
-- from here (falling back to 5), so the lifetime can then be changed with a one-line update.
-- Builds already in the stores ignore this table and keep using 5 days.

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

drop policy if exists app_settings_read on public.app_settings;
create policy app_settings_read on public.app_settings
  for select to anon, authenticated using (true);

drop policy if exists app_settings_admin_write on public.app_settings;
create policy app_settings_admin_write on public.app_settings
  for all to authenticated
  using (coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()), false))
  with check (coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()), false));

insert into public.app_settings (key, value) values ('story_expiry_days', '5'::jsonb)
on conflict (key) do nothing;

notify pgrst, 'reload schema';

-- The nightly job that really deletes stories (03:00) used a fixed 5 days. Make it read the setting
-- so the lifetime is changed in ONE place (app_settings.story_expiry_days). Falls back to 5.
select cron.schedule(
  'purge-expired-stories',
  '0 3 * * *',
  $job$
  DELETE FROM stories
  WHERE created_at < now() - make_interval(days => coalesce(
    (select (value #>> '{}')::int from app_settings where key = 'story_expiry_days'), 5))
  $job$
);

-- Stories are now purged (rows AND photo/video files) by the hourly cleanup-giveaways-clips function,
-- reading the same setting. The old row-only job would leave the files behind, so it is removed.
-- (Replaces the purge-expired-stories schedule created just above.)
select cron.unschedule('purge-expired-stories');
