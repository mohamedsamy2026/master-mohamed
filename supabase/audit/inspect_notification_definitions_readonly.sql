-- Review this output privately before sharing. Replace any embedded sensitive
-- literal with its existing configuration/Vault reference before sharing SQL.
-- This reads only allowlisted notification/payment routines and lease metadata.
-- It does not query Vault, Cron commands, table rows, or runtime error messages.
begin transaction read only;
set local statement_timeout = '10s';

with routines(signature) as (values
  ('public.claim_notification_jobs(integer)'),
  ('public.finish_notification_job(uuid,uuid,boolean,text)'),
  ('public.acquire_notification_worker()'),
  ('public.release_notification_worker(uuid)')
), lease as (
  select to_regclass('public.notification_worker_lease') as oid
), payments(signature) as (values
  ('public.create_subscription_request_with_sender_phone(uuid,text,text,text,text)'),
  ('public.create_book_request_with_sender_phone(uuid,text,text,text)')
)
select jsonb_build_object(
  'routines',(select jsonb_object_agg(signature,pg_get_functiondef(to_regprocedure(signature))) from routines),
  'payment_routines',(select jsonb_object_agg(signature,pg_get_functiondef(to_regprocedure(signature))) from payments),
  'lease_columns',(select coalesce(jsonb_agg(jsonb_build_object(
    'name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull,
    'default',pg_get_expr(d.adbin,d.adrelid)) order by a.attnum),'[]')
    from lease l join pg_attribute a on a.attrelid=l.oid
    left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where a.attnum>0 and not a.attisdropped),
  'lease_constraints',(select coalesce(jsonb_object_agg(c.conname,pg_get_constraintdef(c.oid)),'{}')
    from lease l join pg_constraint c on c.conrelid=l.oid),
  'lease_indexes',(select coalesce(jsonb_agg(pg_get_indexdef(i.indexrelid) order by i.indexrelid),'[]')
    from lease l join pg_index i on i.indrelid=l.oid),
  'lease_policies',(select coalesce(jsonb_agg(jsonb_build_object('name',p.polname,'command',p.polcmd,
    'permissive',p.polpermissive,'roles',(select jsonb_agg(case when role_oid=0 then 'PUBLIC'
      else pg_get_userbyid(role_oid) end order by role_oid) from unnest(p.polroles) role_oid),
    'using',pg_get_expr(p.polqual,p.polrelid),
    'with_check',pg_get_expr(p.polwithcheck,p.polrelid)) order by p.polname),'[]')
    from lease l join pg_policy p on p.polrelid=l.oid),
  'lease_privileges',(select coalesce(jsonb_agg(jsonb_build_object(
    'role',case when a.grantee=0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,
    'privilege',a.privilege_type,'grantable',a.is_grantable) order by a.grantee,a.privilege_type),'[]')
    from lease l join pg_class c on c.oid=l.oid
    cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a)
) as notification_definitions;
commit;
