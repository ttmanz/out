-- Clubs: shared photo gallery + private chats between 2-5 club members.
--
-- Gallery  : club_photos. Visible/postable by approved members + the club admin (same rule as club_posts).
-- Chats    : club_chats / club_chat_members / club_chat_messages. A member starts a chat with 1-4 other
--            members of the SAME club (2-5 people in total). Only the people in a chat can read it - not the
--            club admin and not other members. Site admins cannot read it either; a participant can report
--            a message (the report carries an excerpt) and admins act on the report.
--            Access also requires the person to still be an approved member/admin of the club, so being
--            removed or blocked from the club closes their access to its chats at once.
-- Moderation (App Store 1.2): reports accepted for both; blocked members' photos/messages are hidden from
--            the blocker via the existing restrictive hide_blocked_authors pattern.

-- ---------------------------------------------------------------------------------------------------
-- Reports can target the new content
-- ---------------------------------------------------------------------------------------------------
alter table reports drop constraint if exists reports_target_type_check;
alter table reports add constraint reports_target_type_check check (target_type in
  ('member', 'happening', 'story', 'spur', 'open_chat', 'group_post',
   'market_listing', 'event', 'activity_event', 'club_photo', 'club_chat_message'));

-- ---------------------------------------------------------------------------------------------------
-- Helpers (security definer so policies can use them without recursion)
-- ---------------------------------------------------------------------------------------------------
create or replace function public.is_club_participant(p_club uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from clubs c where c.id = p_club and c.admin_id = p_user)
      or exists (select 1 from club_members m
                 where m.club_id = p_club and m.user_id = p_user and m.status = 'approved');
$$;

create or replace function public.is_site_admin(p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select is_admin from profiles where id = p_user), false);
$$;

-- ---------------------------------------------------------------------------------------------------
-- Gallery
-- ---------------------------------------------------------------------------------------------------
create table if not exists public.club_photos (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  photo_url text not null,
  caption text check (caption is null or char_length(caption) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists club_photos_club_idx on public.club_photos (club_id, created_at desc);
alter table public.club_photos enable row level security;

drop policy if exists "members read club photos" on public.club_photos;
create policy "members read club photos" on public.club_photos for select to authenticated
  using (public.is_club_participant(club_id, auth.uid()) or public.is_site_admin(auth.uid()));

drop policy if exists "members add club photos" on public.club_photos;
create policy "members add club photos" on public.club_photos for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.is_club_participant(club_id, auth.uid())
    and not exists (select 1 from clubs c where c.id = club_id and c.status = 'suspended')
  );

drop policy if exists "owner club admin or site admin delete club photos" on public.club_photos;
create policy "owner club admin or site admin delete club photos" on public.club_photos for delete to authenticated
  using (
    user_id = auth.uid()
    or public.is_site_admin(auth.uid())
    or exists (select 1 from clubs c where c.id = club_id and c.admin_id = auth.uid())
  );

drop policy if exists hide_blocked_authors on public.club_photos;
create policy hide_blocked_authors on public.club_photos as restrictive for select to authenticated
  using (not public.blocked_by_me(user_id));

-- ---------------------------------------------------------------------------------------------------
-- Private chats
-- ---------------------------------------------------------------------------------------------------
create table if not exists public.club_chats (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  name text check (name is null or char_length(name) <= 60),
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  last_message_content text
);
create index if not exists club_chats_club_idx on public.club_chats (club_id, last_message_at desc);

create table if not exists public.club_chat_members (
  chat_id uuid not null references public.club_chats(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (chat_id, user_id)
);
create index if not exists club_chat_members_user_idx on public.club_chat_members (user_id);

create table if not exists public.club_chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.club_chats(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists club_chat_messages_chat_idx on public.club_chat_messages (chat_id, created_at);

alter table public.club_chats enable row level security;
alter table public.club_chat_members enable row level security;
alter table public.club_chat_messages enable row level security;

-- Can this user currently open this chat? In the chat AND still a participant of its club.
create or replace function public.can_access_club_chat(p_chat uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
    from club_chat_members cm
    join club_chats ch on ch.id = cm.chat_id
    where cm.chat_id = p_chat and cm.user_id = p_user
      and public.is_club_participant(ch.club_id, p_user)
  );
$$;
grant execute on function public.can_access_club_chat(uuid, uuid) to authenticated;

-- Reading
drop policy if exists "participants read chats" on public.club_chats;
create policy "participants read chats" on public.club_chats for select to authenticated
  using (public.can_access_club_chat(id, auth.uid()));

drop policy if exists "participants read chat members" on public.club_chat_members;
create policy "participants read chat members" on public.club_chat_members for select to authenticated
  using (public.can_access_club_chat(chat_id, auth.uid()));

drop policy if exists "participants read chat messages" on public.club_chat_messages;
create policy "participants read chat messages" on public.club_chat_messages for select to authenticated
  using (public.can_access_club_chat(chat_id, auth.uid()));

-- Writing messages (own, in a chat you can open)
drop policy if exists "participants send chat messages" on public.club_chat_messages;
create policy "participants send chat messages" on public.club_chat_messages for insert to authenticated
  with check (sender_id = auth.uid() and public.can_access_club_chat(chat_id, auth.uid()));

drop policy if exists "delete own chat messages" on public.club_chat_messages;
create policy "delete own chat messages" on public.club_chat_messages for delete to authenticated
  using (sender_id = auth.uid());

-- Leaving a chat = deleting your own membership row. (Creating chats and adding people go through the
-- functions below so the 2-5 limit and club-membership rules cannot be bypassed.)
drop policy if exists "leave chat" on public.club_chat_members;
create policy "leave chat" on public.club_chat_members for delete to authenticated
  using (user_id = auth.uid());

-- Blocked members' messages are hidden from the blocker (App Store 1.2)
drop policy if exists hide_blocked_authors on public.club_chat_messages;
create policy hide_blocked_authors on public.club_chat_messages as restrictive for select to authenticated
  using (not public.blocked_by_me(sender_id));

-- No direct inserts/updates on chats or members from the client: only via the functions below.

-- Keep the chat list preview fresh
create or replace function public.touch_club_chat()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  update club_chats
     set last_message_at = new.created_at,
         last_message_content = left(new.content, 120)
   where id = new.chat_id;
  return new;
end;
$$;
drop trigger if exists trg_touch_club_chat on public.club_chat_messages;
create trigger trg_touch_club_chat after insert on public.club_chat_messages
  for each row execute function public.touch_club_chat();

-- A chat with nobody left is removed
create or replace function public.cleanup_empty_club_chat()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from club_chat_members where chat_id = old.chat_id) then
    delete from club_chats where id = old.chat_id;
  end if;
  return old;
end;
$$;
drop trigger if exists trg_cleanup_empty_club_chat on public.club_chat_members;
create trigger trg_cleanup_empty_club_chat after delete on public.club_chat_members
  for each row execute function public.cleanup_empty_club_chat();

-- Is there a block between these two people, in either direction?
create or replace function public.members_blocked_either_way(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from member_blocks
    where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)
  );
$$;

-- Start a private chat: the caller plus 1-4 other participants of the same club (2-5 in total).
create or replace function public.create_club_chat(p_club uuid, p_name text, p_members uuid[])
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  others uuid[];
  u uuid;
  new_id uuid;
begin
  if me is null then raise exception 'not signed in'; end if;
  if not public.is_club_participant(p_club, me) then raise exception 'You are not a member of this club'; end if;
  if exists (select 1 from clubs where id = p_club and status = 'suspended') then
    raise exception 'This club is suspended';
  end if;

  select coalesce(array_agg(distinct x), '{}') into others
    from unnest(coalesce(p_members, '{}')) as x where x <> me;
  if coalesce(array_length(others, 1), 0) < 1 then raise exception 'Pick at least one other member'; end if;
  if array_length(others, 1) > 4 then raise exception 'A private chat can have at most 5 people'; end if;

  foreach u in array others loop
    if not public.is_club_participant(p_club, u) then
      raise exception 'Everyone in the chat must be a member of the club';
    end if;
    if public.members_blocked_either_way(me, u) then
      raise exception 'You cannot start a chat with this member';
    end if;
  end loop;

  insert into club_chats (club_id, created_by, name)
    values (p_club, me, nullif(btrim(coalesce(p_name, '')), ''))
    returning id into new_id;
  insert into club_chat_members (chat_id, user_id) values (new_id, me);
  foreach u in array others loop
    insert into club_chat_members (chat_id, user_id) values (new_id, u);
  end loop;
  return new_id;
end;
$$;
grant execute on function public.create_club_chat(uuid, text, uuid[]) to authenticated;

-- The person who started the chat can add one more participant (never more than 5 in total).
create or replace function public.add_club_chat_member(p_chat uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_club uuid;
begin
  select club_id into v_club from club_chats where id = p_chat and created_by = me;
  if v_club is null then raise exception 'Only the person who started the chat can add people'; end if;
  if not public.can_access_club_chat(p_chat, me) then raise exception 'No access'; end if;
  if not public.is_club_participant(v_club, p_user) then raise exception 'Everyone in the chat must be a member of the club'; end if;
  if public.members_blocked_either_way(me, p_user) then raise exception 'You cannot add this member'; end if;
  if (select count(*) from club_chat_members where chat_id = p_chat) >= 5 then
    raise exception 'A private chat can have at most 5 people';
  end if;
  insert into club_chat_members (chat_id, user_id) values (p_chat, p_user) on conflict do nothing;
end;
$$;
grant execute on function public.add_club_chat_member(uuid, uuid) to authenticated;

-- Live updates for open chats
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'club_chat_messages') then
    alter publication supabase_realtime add table public.club_chat_messages;
  end if;
end $$;

notify pgrst, 'reload schema';
