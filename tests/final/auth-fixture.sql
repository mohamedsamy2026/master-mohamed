\set ON_ERROR_STOP on
-- PostgreSQL-only test substitutes. This is not a Supabase Auth installation.
-- Platform-only functions and event triggers are intentionally absent.
do $$
begin
  if current_database() !~ '^alghazi_dev_[a-z0-9_]+$' then raise exception 'disposable fixture database required'; end if;
  if not exists(select from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select from pg_roles where rolname='supabase_admin') then create role supabase_admin nologin; end if;
  if not exists(select from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb not null default '{}'::jsonb,banned_until timestamptz);
create function auth.uid() returns uuid language sql stable set search_path='' as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create function auth.role() returns text language sql stable set search_path='' as $$
  select nullif(current_setting('request.jwt.claim.role',true),'')
$$;
grant usage on schema auth to anon,authenticated,service_role;
