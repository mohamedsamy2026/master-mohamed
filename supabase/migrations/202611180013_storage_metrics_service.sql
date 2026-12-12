-- storage-usage is itself protected by requireAdmin() in the Edge Function.
-- Its internal Supabase service-role client needs to call the database size
-- function without an end-user JWT. The original function denied that path.
create or replace function public.database_bytes()
returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() and auth.role() is distinct from 'service_role' then
    raise exception 'admin required';
  end if;
  return pg_database_size(current_database());
end $$;
revoke all on function public.database_bytes() from public, anon;
grant execute on function public.database_bytes() to authenticated, service_role;
