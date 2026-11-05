-- App Store guideline 1.2: blocking a user must also notify the developer. Every new member block
-- now files a report (reason 'other', details 'Blocked by user'), so it lands in the Admin reports
-- queue and notifies every admin through the existing notify_admins_on_report trigger.

create or replace function report_on_member_block()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
begin
  insert into reports (reporter_id, target_type, target_id, reported_user_id, reason, details)
  values (new.blocker_id, 'member', new.blocked_id, new.blocked_id, 'other', 'Blocked by user');
  return new;
exception when others then
  -- never stop a member from blocking someone because the notification failed
  return new;
end;
$$;

drop trigger if exists trg_report_on_member_block on member_blocks;
create trigger trg_report_on_member_block after insert on member_blocks
  for each row execute function report_on_member_block();

notify pgrst, 'reload schema';
