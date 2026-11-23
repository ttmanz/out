-- Push notifications for private club chats. A new message creates one 'club_chat_message' notification
-- for every OTHER person in the chat who can still open it (the existing universal trigger then pushes it).
-- Older unread alerts for the same chat are replaced, so the Alerts list shows one line per chat while each
-- new message still produces its own push.
-- Nobody gets an alert from someone they have blocked, or who has blocked them.

create or replace function public.notify_on_club_chat_message()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  r record;
begin
  for r in
    select cm.user_id
    from club_chat_members cm
    where cm.chat_id = new.chat_id
      and cm.user_id <> new.sender_id
      and public.can_access_club_chat(new.chat_id, cm.user_id)
      and not public.members_blocked_either_way(new.sender_id, cm.user_id)
  loop
    delete from notifications
     where user_id = r.user_id and type = 'club_chat_message'
       and reference_id = new.chat_id and read = false;
    insert into notifications (user_id, type, actor_id, reference_id, reference_type, reference_text, read, created_at)
    values (r.user_id, 'club_chat_message', new.sender_id, new.chat_id, 'club_chat', left(new.content, 140), false, now());
  end loop;
  return new;
end;
$$;

drop trigger if exists trg_notify_on_club_chat_message on public.club_chat_messages;
create trigger trg_notify_on_club_chat_message after insert on public.club_chat_messages
  for each row execute function public.notify_on_club_chat_message();
