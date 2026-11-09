-- App Store guideline 1.2: blocking a member must remove their content from the blocker's feed
-- instantly. Until now a block only hid the member from search. This adds a restrictive SELECT
-- policy to every content table so rows authored by someone the signed-in member has blocked are
-- never returned (feeds, replies, lists). It is evaluated on the server, so every app build
-- gets it immediately. Admins are exempt so moderation can still see everything.

create or replace function public.blocked_by_me(author uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select author is not null
    and exists (
      select 1 from member_blocks mb
      where mb.blocker_id = auth.uid() and mb.blocked_id = author
    )
    and not coalesce((select p.is_admin from profiles p where p.id = auth.uid()), false);
$$;

grant execute on function public.blocked_by_me(uuid) to authenticated, anon;

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('stories', 'user_id'),
      ('story_replies', 'user_id'),
      ('happenings', 'user_id'),
      ('happening_replies', 'user_id'),
      ('spur_posts', 'user_id'),
      ('spur_replies', 'user_id'),
      ('open_chat_posts', 'user_id'),
      ('open_chat_replies', 'user_id'),
      ('market_listings', 'user_id'),
      ('market_listing_replies', 'user_id'),
      ('daily_clips', 'user_id'),
      ('events', 'created_by'),
      ('event_replies', 'user_id'),
      ('activity_events', 'created_by'),
      ('activity_event_replies', 'user_id'),
      ('club_posts', 'user_id'),
      ('club_post_replies', 'user_id'),
      ('group_posts', 'user_id'),
      ('group_post_replies', 'user_id'),
      ('giveaways', 'created_by')
    ) as v(tbl, col)
  loop
    execute format('drop policy if exists hide_blocked_authors on public.%I', t.tbl);
    execute format(
      'create policy hide_blocked_authors on public.%I as restrictive for select to authenticated using (not public.blocked_by_me(%I))',
      t.tbl, t.col);
  end loop;
end $$;

notify pgrst, 'reload schema';
