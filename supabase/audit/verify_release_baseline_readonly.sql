-- Run before reconciling the manually applied migration versions.
-- Only aggregate counts and boolean catalog checks are returned.
begin transaction read only;
set local statement_timeout = '15s';

with phone_constraints as (
  select conrelid,convalidated,
    regexp_replace(pg_get_expr(conbin,conrelid),'[()[:space:]]','','g') =
      $pattern$sender_phoneISNULLORsender_phone~'^01[0125][0-9]{8}$'::text$pattern$ as matches_format
  from pg_constraint
  where (conrelid,conname) in (
    ('public.subscription_requests'::regclass,'subscription_requests_sender_phone_format'),
    ('public.book_purchase_requests'::regclass,'book_purchase_requests_sender_phone_format'))
), phone_data as (
  select 'public.subscription_requests'::regclass as relation,
    count(*) filter (where sender_phone is null) as missing,
    count(*) filter (where sender_phone !~ '^01[0125][0-9]{8}$') as invalid
  from public.subscription_requests
  union all
  select 'public.book_purchase_requests'::regclass,
    count(*) filter (where sender_phone is null),
    count(*) filter (where sender_phone !~ '^01[0125][0-9]{8}$')
  from public.book_purchase_requests
), notification_schema as (
  select
    (select count(*)=3 from pg_attribute where attrelid='public.notification_outbox'::regclass
      and not attisdropped and not attnotnull and (attname,atttypid) in (
        ('claim_token','uuid'::regtype),('failed_at','timestamptz'::regtype),('last_error','text'::regtype))) as outbox_columns,
    exists(select from pg_index i where i.indexrelid=to_regclass('public.idx_notification_active_queue')
      and i.indrelid='public.notification_outbox'::regclass and i.indisvalid and i.indisready
      and i.indnatts=2 and pg_get_indexdef(i.indexrelid,1,true)='next_attempt_at'
      and pg_get_indexdef(i.indexrelid,2,true)='created_at'
      and regexp_replace(pg_get_expr(i.indpred,i.indrelid),'[()[:space:]]','','g')=
        'delivered_atISNULLANDfailed_atISNULL') as outbox_index,
    (select count(*)=5 from pg_attribute where attrelid=to_regclass('public.notification_worker_status')
      and not attisdropped and attnotnull and (attname,atttypid) in (
        ('worker_key','text'::regtype),('last_run_at','timestamptz'::regtype),('last_sent_count','int'::regtype),
        ('last_retry_count','int'::regtype),('last_ack_error_count','int'::regtype))) as worker_columns,
    exists(select from pg_constraint c where c.conrelid=to_regclass('public.notification_worker_status')
      and c.contype='p' and pg_get_constraintdef(c.oid)='PRIMARY KEY (worker_key)') as worker_key,
    exists(select from pg_constraint c where c.conrelid=to_regclass('public.notification_worker_status')
      and c.contype='c' and c.convalidated
      and regexp_replace(pg_get_expr(c.conbin,c.conrelid),'[()[:space:]]','','g')=$worker$worker_key='telegram'::text$worker$)
    and (select count(*)=3 from pg_attribute a join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
      where a.attrelid=to_regclass('public.notification_worker_status') and not a.attisdropped
        and a.attname in ('last_sent_count','last_retry_count','last_ack_error_count')
        and pg_get_expr(d.adbin,d.adrelid)='0') as worker_defaults_and_check,
    not exists(select from (values ('public.notification_outbox'),('public.notification_worker_status')) expected(name)
      left join pg_class c on c.oid=to_regclass(expected.name)
      where c.oid is null or not c.relrowsecurity
        or has_table_privilege('anon',c.oid,'SELECT, INSERT, UPDATE, DELETE')
        or has_table_privilege('authenticated',c.oid,'SELECT, INSERT, UPDATE, DELETE')
        or not (has_table_privilege('service_role',c.oid,'SELECT')
          and has_table_privilege('service_role',c.oid,'INSERT') and has_table_privilege('service_role',c.oid,'UPDATE'))
    ) as notification_permissions
)
select jsonb_build_object(
  '202611300001_foundation_ready',exists(select from pg_proc p join pg_trigger t on t.tgfoid=p.oid
    where p.oid=to_regprocedure('public.protect_profile()') and not p.prosecdef
      and md5(replace(p.prosrc,E'\r\n',E'\n'))='9f8e0592ebb76684c00f3266bb298355'
      and t.tgrelid='public.profiles'::regclass and t.tgname='guard_profile' and t.tgenabled='O'
      and not has_function_privilege('anon',p.oid,'EXECUTE')
      and not has_function_privilege('authenticated',p.oid,'EXECUTE')),
  '202612020010_structure',to_jsonb(n),
  '202612020010_foundation_ready',n.outbox_columns and n.outbox_index and n.worker_columns
    and n.worker_key and n.worker_defaults_and_check and n.notification_permissions,
  '202612150001_foundation_ready',coalesce((select count(*)=2 and bool_and(matches_format) from phone_constraints),false)
    and (select count(*)=2 from pg_attribute where attrelid in ('public.subscription_requests'::regclass,
      'public.book_purchase_requests'::regclass) and attname='sender_phone' and atttypid='text'::regtype
      and not attisdropped and not attnotnull),
  'sender_phone',(select jsonb_agg(jsonb_build_object('table',d.relation::text,'missing',d.missing,'invalid',d.invalid,
    'constraint_matches',coalesce(c.matches_format,false),'validated',coalesce(c.convalidated,false)) order by d.relation::text)
    from phone_data d left join phone_constraints c on c.conrelid=d.relation)
) as release_baseline
from notification_schema n;
commit;
