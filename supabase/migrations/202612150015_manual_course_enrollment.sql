begin;

alter table public.enrollments add column grant_source text not null default 'purchase'
  check (grant_source in ('purchase','manual'));

create function public.admin_grant_course_enrollment(p_student_id uuid,p_course_id uuid,p_plan_key text) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_student_grade text; v_course_grade text; v_duration interval; v_id uuid;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  select grade_id into v_student_grade from public.profiles where id=p_student_id and role='student' for share;
  if not found then raise exception 'student missing'; end if;
  select grade_id into v_course_grade from public.courses where id=p_course_id for share;
  if not found then raise exception 'course missing'; end if;
  if v_course_grade is not null and v_course_grade is distinct from v_student_grade then
    raise exception 'student grade mismatch' using errcode='22023';
  end if;
  if p_plan_key is null or p_plan_key not in ('monthly','term') or not exists (
    select from public.course_plans where course_id=p_course_id and plan_key=p_plan_key) then
    raise exception 'invalid course plan' using errcode='22023';
  end if;
  v_duration:=case when p_plan_key='monthly' then interval '1 month' else interval '4 months' end;

  -- A past-due row still holds the existing partial unique index until ended.
  update public.enrollments set status='ended',ended_at=now()
    where student_id=p_student_id and course_id=p_course_id and status='active' and ends_at<=now();
  insert into public.enrollments(student_id,course_id,plan_key,ends_at,grant_source)
    values(p_student_id,p_course_id,p_plan_key,now()+v_duration,'manual')
    on conflict(student_id,course_id) where status='active' do nothing returning id into v_id;
  if v_id is null then raise exception 'active enrollment already exists' using errcode='23505'; end if;

  insert into public.admin_access_events(action,actor_id,student_id,resource_id,details)
    values('course_granted',auth.uid(),p_student_id,p_course_id,jsonb_build_object('enrollmentId',v_id,'plan',p_plan_key));
  return v_id;
end $$;
revoke all on function public.admin_grant_course_enrollment(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.admin_grant_course_enrollment(uuid,uuid,text) to authenticated;

-- Preserve the paid renewal while handling a concurrent manual grant atomically.
create or replace function public.approve_subscription_request(p_request_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_request public.subscription_requests; v_course_id uuid; v_id uuid; v_duration interval;
begin
  if not public.is_admin() then raise exception 'admin required'; end if;
  select course_id into v_course_id from public.subscription_requests where id=p_request_id and status='pending';
  perform 1 from public.courses where id=v_course_id for share;
  if not found then raise exception 'request unavailable'; end if;
  select * into v_request from public.subscription_requests where id=p_request_id and course_id=v_course_id for update;
  if not found or v_request.status<>'pending' then raise exception 'request unavailable'; end if;
  v_duration:=case when v_request.plan_key='monthly' then interval '1 month' else interval '4 months' end;

  insert into public.enrollments(student_id,course_id,plan_key,ends_at,source_request_id)
    values(v_request.student_id,v_request.course_id,v_request.plan_key,now()+v_duration,v_request.id)
    on conflict(student_id,course_id) where status='active' do update
      set ends_at=greatest(public.enrollments.ends_at,now())+v_duration,plan_key=excluded.plan_key,
        source_request_id=excluded.source_request_id,ended_at=null,grant_source='purchase'
    returning id into v_id;
  update public.subscription_requests set status='approved',reviewed_at=now() where id=p_request_id;
  return v_id;
end $$;

create or replace function public.admin_enrollments_page(
  p_search text default '', p_grade text default 'all', p_course_id text default 'all',
  p_status text default 'all', p_page integer default 1, p_size integer default 15)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_total bigint;
  v_page integer := greatest(1,least(coalesce(p_page,1),1000000));
  v_size integer := greatest(1,least(coalesce(p_size,15),100));
  v_rows jsonb;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  select count(*) into v_total
  from public.enrollments e join public.profiles p on p.id=e.student_id
  join public.courses c on c.id=e.course_id
  where (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or c.title ilike '%'||p_search||'%')
    and (coalesce(p_grade,'all')='all' or p.grade_id=p_grade)
    and (coalesce(p_course_id,'all')='all' or e.course_id::text=p_course_id)
    and (coalesce(p_status,'all')='all' or
         (p_status='ended' and e.status='ended') or
         (p_status='active' and e.status='active' and e.ends_at>now()) or
         (p_status='expired' and e.status='active' and e.ends_at<=now()));
  v_page := least(v_page,greatest(1,ceil(v_total::numeric/v_size)::integer));
  select coalesce(jsonb_agg(to_jsonb(x) order by x."startsAt" desc, x.id),'[]'::jsonb) into v_rows from (
    select e.id,e.student_id as "studentId",p.name as "studentName",p.grade_id as "gradeId",
      e.course_id as "courseId",c.title as "courseTitle",e.plan_key as "planId",
      e.starts_at as "startsAt",e.ends_at as "endsAt",e.grant_source as "grantSource",
      case when e.status='ended' then 'ended' when e.ends_at>now() then 'active' else 'expired' end as status
    from public.enrollments e join public.profiles p on p.id=e.student_id
    join public.courses c on c.id=e.course_id
    where (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or c.title ilike '%'||p_search||'%')
      and (coalesce(p_grade,'all')='all' or p.grade_id=p_grade)
      and (coalesce(p_course_id,'all')='all' or e.course_id::text=p_course_id)
      and (coalesce(p_status,'all')='all' or
         (p_status='ended' and e.status='ended') or
         (p_status='active' and e.status='active' and e.ends_at>now()) or
         (p_status='expired' and e.status='active' and e.ends_at<=now()))
    order by e.starts_at desc,e.id limit v_size offset (v_page-1)*v_size
  ) x;
  return jsonb_build_object('rows',v_rows,'total',v_total,'page',v_page,'pageSize',v_size,
    'pageCount',ceil(v_total::numeric/v_size)::integer);
end $$;

notify pgrst, 'reload schema';
commit;
