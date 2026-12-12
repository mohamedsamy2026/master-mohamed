-- Stage 5: students may edit contact details, not role/grade/email/id.
-- Execute ONCE in the existing production project's SQL editor, after taking a backup.
create or replace function public.protect_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role')
     and not public.is_admin()
     and (
       new.role is distinct from old.role
       or new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.grade_id is distinct from old.grade_id
       or new.created_at is distinct from old.created_at
     ) then
    raise exception 'protected profile fields';
  end if;
  return new;
end;
$$;
