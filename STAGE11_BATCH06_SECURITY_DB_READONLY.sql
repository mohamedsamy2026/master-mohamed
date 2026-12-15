-- AL GHAZI / Stage 11.9 - READ ONLY - Supabase SQL Editor
-- Does NOT read any student rows, credentials, auth tokens, or service secrets.
-- Paste into Supabase SQL Editor only when asked to validate live RLS metadata.

-- 1) RLS enabled and browser access on every public table.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls,
       has_table_privilege('anon', c.oid, 'SELECT') as anon_select_granted,
       has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select_granted,
       has_table_privilege('authenticated', c.oid, 'UPDATE') as authenticated_update_granted
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind in ('r','p')
order by c.relname;

-- 2) Policy names and applicable roles - no row data.
select schemaname, tablename, policyname, cmd, roles
from pg_catalog.pg_policies
where schemaname='public'
order by tablename, policyname;

-- 3) SECURITY DEFINER functions and their browser execute grants.
-- Review any unexpected can_anon_execute=true carefully (not an automatic vulnerability).
select n.nspname as schema_name, p.proname as function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       has_function_privilege('anon', p.oid, 'EXECUTE') as can_anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as can_authenticated_execute
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.prosecdef
order by p.proname;

-- 4) Internal tables must not be writable/readable by browser roles.
select t.name as internal_table,
       to_regclass('public.'||t.name) is not null as exists_in_database,
       case when to_regclass('public.'||t.name) is null then null
            else has_table_privilege('anon', to_regclass('public.'||t.name), 'SELECT') end as anon_can_read,
       case when to_regclass('public.'||t.name) is null then null
            else has_table_privilege('authenticated', to_regclass('public.'||t.name), 'SELECT') end as authenticated_can_read
from (values ('phone_login_limits'),('notification_outbox'),('notification_worker_status'),('storage_usage_cache')) t(name);
