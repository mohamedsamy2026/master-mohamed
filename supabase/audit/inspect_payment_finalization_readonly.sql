-- Run in the SQL editor. Returns catalog metadata and aggregate counts only.
begin transaction read only;
set local statement_timeout = '15s';

with routes(kind,legacy,wrapper) as (values
  ('subscription',to_regprocedure('public.create_subscription_request(uuid,text,text,text)'),
   to_regprocedure('public.create_subscription_request_with_sender_phone(uuid,text,text,text,text)')),
  ('book',to_regprocedure('public.create_book_request(uuid,text,text)'),
   to_regprocedure('public.create_book_request_with_sender_phone(uuid,text,text,text)'))
), procedures as (
  select r.kind,l.oid is not null as legacy_present,w.oid is not null as wrapper_present,
    pg_get_userbyid(l.proowner) as legacy_owner,pg_get_userbyid(w.proowner) as wrapper_owner,
    l.prosecdef as legacy_security_definer,w.prosecdef as wrapper_security_definer,
    pg_has_role(w.proowner,l.proowner,'USAGE') as wrapper_inherits_helper_owner,
    has_function_privilege(w.proowner,l.oid,'EXECUTE') as wrapper_can_execute_legacy,
    exists(select from aclexplode(coalesce(l.proacl,acldefault('f',l.proowner))) a
      where a.grantee=0 and a.privilege_type='EXECUTE') as legacy_public_execute,
    has_function_privilege('anon',l.oid,'EXECUTE') as legacy_anon_execute,
    has_function_privilege('authenticated',l.oid,'EXECUTE') as legacy_authenticated_execute,
    has_function_privilege('anon',w.oid,'EXECUTE') as wrapper_anon_execute,
    has_function_privilege('authenticated',w.oid,'EXECUTE') as wrapper_authenticated_execute,
    md5(replace(w.prosrc,E'\r\n',E'\n'))=case r.kind
      when 'subscription' then '66893df4f389b2c793ef9010b3c3a2ea'
      when 'book' then '85c753d0a35d8c167dc507566b1854cb' end as wrapper_matches_capture
  from routes r left join pg_proc l on l.oid=r.legacy left join pg_proc w on w.oid=r.wrapper
), phone_counts as (
  select 'public.subscription_requests'::regclass as relation,
    'subscription_requests_sender_phone_format' as constraint_name,
    count(*) filter (where sender_phone is null) as historical_nulls,
    count(*) filter (where sender_phone !~ '^01[0125][0-9]{8}$') as invalid_non_nulls
  from public.subscription_requests
  union all
  select 'public.book_purchase_requests'::regclass,'book_purchase_requests_sender_phone_format',
    count(*) filter (where sender_phone is null),count(*) filter (where sender_phone !~ '^01[0125][0-9]{8}$')
  from public.book_purchase_requests
), constraints as (
  select relation::text as table_name,constraint_name,historical_nulls,invalid_non_nulls,
    c.oid is not null as constraint_present,c.convalidated as validated,
    coalesce(regexp_replace(pg_get_expr(c.conbin,c.conrelid),'[()[:space:]]','','g') =
      $pattern$sender_phoneISNULLORsender_phone~'^01[0125][0-9]{8}$'::text$pattern$,false) as matches_format
  from phone_counts d left join pg_constraint c
    on c.conrelid=d.relation and c.conname=d.constraint_name and c.contype='c'
)
select jsonb_build_object(
  'ready_to_apply',
    (select bool_and(coalesce(legacy_present and wrapper_present and legacy_security_definer
      and wrapper_security_definer and wrapper_inherits_helper_owner and wrapper_can_execute_legacy
      and wrapper_authenticated_execute and not wrapper_anon_execute and wrapper_matches_capture,false)) from procedures)
    and (select bool_and(constraint_present and matches_format and invalid_non_nulls=0) from constraints),
  'procedures',(select jsonb_agg(p order by kind) from procedures p),
  'sender_phone',(select jsonb_agg(c order by table_name) from constraints c)
) as payment_finalization;

commit;
