-- Stage 12: optional DB-side synchronization, NOT APPLIED.
-- Requires DBA/security review before running in production.
-- On a confirmed auth.users email change, synchronize the profile display column.
-- This script is not necessary for simply requesting an auth email change.
create or replace function public.sync_profile_email_after_auth_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function public.sync_profile_email_after_auth_change() from public, anon, authenticated;
drop trigger if exists sync_profile_email_after_auth_change on auth.users;
create trigger sync_profile_email_after_auth_change
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.sync_profile_email_after_auth_change();
