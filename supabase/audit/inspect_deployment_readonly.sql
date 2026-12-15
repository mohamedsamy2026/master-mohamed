-- Run the whole script and share the single deployment_inventory JSON cell.
-- Only catalog metadata and allowlisted Cron status fields are returned.
begin transaction read only;
set local statement_timeout = '10s';

with functions as (
select n.nspname as schema_name,p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       pg_get_function_result(p.oid) as result_type,
       pg_get_userbyid(p.proowner) as owner,p.prosecdef as security_definer,
       exists (select 1 from unnest(coalesce(p.proconfig,'{}')) setting where split_part(setting,'=',1)='search_path') as has_fixed_search_path,
       exists (select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
               where acl.grantee=0 and acl.privilege_type='EXECUTE') as public_execute,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
       has_function_privilege('service_role',p.oid,'EXECUTE') as service_execute,
       md5(p.prosrc) as body_fingerprint
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in (
  'claim_notification_jobs','finish_notification_job','acquire_notification_worker',
  'release_notification_worker','rls_auto_enable','queue_essay_notice','queue_book_notice',
  'queue_subscription_notice','sync_profile_email_from_auth',
  'create_subscription_request','create_book_request','create_subscription_request_with_sender_phone',
  'create_book_request_with_sender_phone','get_exam_questions','start_or_resume_exam',
  'submit_exam','save_exam_draft','finish_exam_session_internal','finalize_expired_exam_sessions',
  'save_questions','save_essay_marks','guard_exam_question_content','guard_exam_session_window','delete_exam_questions',
  'protect_profile','admin_subscriptions_summary','admin_book_requests_summary','admin_students_summary',
  'admin_enrollments_page','admin_subscription_requests_page','admin_book_requests_page',
  'admin_unread_counts','admin_lesson_access_summary','admin_lesson_access_page','admin_student_picker',
  'student_lesson_context','edge_request_gate',
  'claim_chat_delivery','notification_monitor','claim_student_cleanup','reserve_catalog_media_delete')
), triggers as (
select n.nspname as schema_name,relation.relname as table_name,t.tgname as trigger_name,t.tgenabled as status,
       p.proname as trigger_function
from pg_trigger t join pg_class relation on relation.oid=t.tgrelid
join pg_namespace n on n.oid=relation.relnamespace
join pg_proc p on p.oid=t.tgfoid
where not t.tgisinternal and
  ((n.nspname='public' and relation.relname in ('profiles','subscription_requests','book_purchase_requests',
    'exam_attempts','exams','questions','question_answers'))
   or (n.nspname='auth' and relation.relname='users'))
), protected_tables as (
select n.nspname as schema_name,c.relname,c.relrowsecurity,c.relforcerowsecurity,
       has_table_privilege('anon',c.oid,'SELECT') as anon_read,
       has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_read,
       has_table_privilege('authenticated',c.oid,'UPDATE') as authenticated_update,
       has_table_privilege('authenticated',c.oid,'DELETE') as authenticated_delete,
       has_table_privilege('service_role',c.oid,'SELECT') as service_read
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and (c.relname like 'notification_%' or c.relname like 'chat_delivery_%'
  or c.relname like 'student_cleanup_%' or c.relname in ('exam_sessions','exam_attempts','attempt_answers','exams','questions',
    'question_answers','subscription_requests','book_purchase_requests','catalog_media_tickets'))
  and c.relkind in ('r','p')
), policies as (
select p.schemaname,p.tablename,p.policyname,p.permissive,p.roles,p.cmd
from pg_policies p join protected_tables t on t.schema_name=p.schemaname and t.relname=p.tablename
), payment_columns as (
select c.relname as table_name,a.attname as column_name,format_type(a.atttypid,a.atttypmod) as data_type
from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('subscription_requests','book_purchase_requests')
  and a.attname='sender_phone' and a.attnum>0 and not a.attisdropped
), operational_objects as (
select 'constraint' as kind, conname as name, convalidated as valid
from pg_constraint where connamespace='public'::regnamespace and conname in (
  'subscription_requests_sender_phone_format','book_purchase_requests_sender_phone_format')
union all
select 'index',c.relname,i.indisvalid and i.indisready
from pg_index i join pg_class c on c.oid=i.indexrelid
where c.relnamespace='public'::regnamespace and c.relname in ('idx_notification_active_queue',
  'idx_enrollments_started_desc','idx_book_requests_created_desc','idx_subscription_requests_created_desc')
union all
select 'column',t.relname||'.'||a.attname,true
from pg_attribute a join protected_tables t on a.attrelid=to_regclass('public.'||t.relname)
where a.attnum>0 and not a.attisdropped and (
  (t.relname='notification_outbox' and a.attname in ('claim_token','failed_at','last_error'))
  or t.relname='notification_worker_lease')
), optional_tables as (
select h.oid as migrations,j.oid as jobs,r.oid as runs,
       coalesce(has_schema_privilege(m.oid,'USAGE'),false) as migration_usage,
       coalesce(has_schema_privilege(c.oid,'USAGE'),false) as cron_usage
from (values (true)) seed(present)
left join pg_namespace m on m.nspname='supabase_migrations'
left join pg_class h on h.relnamespace=m.oid and h.relname='schema_migrations'
left join pg_namespace c on c.nspname='cron'
left join pg_class j on j.relnamespace=c.oid and j.relname='job'
left join pg_class r on r.relnamespace=c.oid and r.relname='job_run_details'
)
select jsonb_build_object(
  'postgres_version',current_setting('server_version_num')::int,
  'extensions',(select coalesce(jsonb_object_agg(extname,extversion),'{}') from pg_extension
                where extname in ('pg_cron','pg_net','supabase_vault')),
  'functions',(select coalesce(jsonb_agg(f order by proname,arguments),'[]') from functions f),
  'triggers',(select coalesce(jsonb_agg(t order by schema_name,table_name,trigger_name),'[]') from triggers t),
  'policies',(select coalesce(jsonb_agg(p order by tablename,policyname),'[]') from policies p),
  'protected_tables',(select coalesce(jsonb_agg(t order by relname),'[]') from protected_tables t),
  'sender_phone_columns',(select coalesce(jsonb_agg(c order by table_name),'[]') from payment_columns c),
  'operational_objects',(select coalesce(jsonb_agg(o order by kind,name),'[]') from operational_objects o),
  -- These constant SELECTs are evaluated only when the optional tables exist and can be read.
  'migrations',case when migrations is null then jsonb_build_object('status','missing')
    when not migration_usage or not has_table_privilege(migrations,'SELECT') then jsonb_build_object('status','unavailable')
    else (select payload::jsonb from xmltable('/table/row' passing query_to_xml($migrations$
      select jsonb_build_object('status','available',
        'versions',coalesce(jsonb_agg(version order by version) filter (where version ~ '^[0-9]{12,14}$'),'[]'),
        'omitted_versions',count(*) filter (where version is null or version !~ '^[0-9]{12,14}$'))::text as payload
      from supabase_migrations.schema_migrations
    $migrations$,false,false,'') columns payload text path 'payload')) end,
  'telegram_cron',case when jobs is null then jsonb_build_object('status','missing')
    when not cron_usage or not has_table_privilege(jobs,'SELECT') then jsonb_build_object('status','unavailable')
    else (select payload::jsonb from xmltable('/table/row' passing query_to_xml($jobs$
      select jsonb_build_object('status','available','jobs',coalesce(jsonb_agg(jsonb_build_object(
        'job_id',j.jobid,'active',j.active,
        'schedule',case when length(j.schedule)<=64 and (j.schedule ~ '^[0-9*/,-]+( +[0-9*/,-]+){4}$'
          or j.schedule ~ '^[1-9][0-9]? seconds?$' or j.schedule in ('@reboot','@yearly','@annually','@monthly',
            '@weekly','@daily','@midnight','@hourly')) then j.schedule end,
        'references_vault',j.command ilike '%vault.%','posts_http',j.command ilike '%net.http_post%'
      ) order by j.jobid),'[]'))::text as payload
      from cron.job j where j.command ilike '%telegram-notify%'
    $jobs$,false,false,'') columns payload text path 'payload')) end,
  'telegram_cron_runs',case when jobs is null or runs is null then jsonb_build_object('status','missing')
    when not cron_usage or not has_table_privilege(jobs,'SELECT') or not has_table_privilege(runs,'SELECT')
      then jsonb_build_object('status','unavailable')
    else (select payload::jsonb from xmltable('/table/row' passing query_to_xml($runs$
      select jsonb_build_object('status','available',
        'latest',coalesce(jsonb_agg(to_jsonb(recent) order by start_time desc nulls last),'[]'))::text as payload
      from (
        select r.jobid as job_id,r.start_time,r.end_time,
          case when r.status in ('succeeded','failed','running','starting','connecting','sending')
            then r.status else 'other' end as status
        from cron.job_run_details r join cron.job j on j.jobid=r.jobid
        where j.command ilike '%telegram-notify%' order by r.start_time desc nulls last limit 10
      ) recent
    $runs$,false,false,'') columns payload text path 'payload')) end
) as deployment_inventory
from optional_tables;
commit;
