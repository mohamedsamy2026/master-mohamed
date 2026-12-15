-- Stage 11 / Batch 04. STAGING ONLY until backup, review and explicit approval.
-- Administrative summaries and filtered lists. NEVER call these with a service role from the browser.
-- These functions verify public.is_admin() internally; authenticated != authorized.

create index if not exists idx_enrollments_started_desc on public.enrollments(starts_at desc, id);
create index if not exists idx_book_requests_created_desc on public.book_purchase_requests(created_at desc, id);
create index if not exists idx_subscription_requests_created_desc on public.subscription_requests(created_at desc, id);

create or replace function public.admin_subscriptions_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  return (select jsonb_build_object(
    'active',(select count(*) from public.enrollments e where e.status='active' and e.ends_at>now()),
    'finished',(select count(*) from public.enrollments e where e.status<>'active' or e.ends_at<=now()),
    'pendingRequests',(select count(*) from public.subscription_requests r where r.status='pending'),
    'activeEnrollments',(select count(*) from public.enrollments e where e.status='active' and e.ends_at>now()),
    'totalRequests',(select count(*) from public.subscription_requests),
    'totalEnrollments',(select count(*) from public.enrollments)
  ));
end $$;

create or replace function public.admin_book_requests_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  return (select jsonb_build_object(
    'total',(select count(*) from public.book_purchase_requests),
    'pending',(select count(*) from public.book_purchase_requests where status='pending'),
    'approved',(select count(*) from public.book_purchase_requests where status='approved')
  ));
end $$;

create or replace function public.admin_students_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  return (select jsonb_build_object(
    'totalStudents',(select count(*) from public.profiles where role='student'),
    'subscribedStudents',(select count(*) from public.profiles p where p.role='student' and exists (
      select 1 from public.enrollments e where e.student_id=p.id and e.status='active' and e.ends_at>now())),
    'pendingSubscriptionsCount',(select count(*) from public.subscription_requests where status='pending'),
    'pendingBookRequestsCount',(select count(*) from public.book_purchase_requests where status='pending'),
    'pendingRequestsCount',(select count(*) from public.subscription_requests where status='pending')+
        (select count(*) from public.book_purchase_requests where status='pending')
  ));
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
      e.starts_at as "startsAt",e.ends_at as "endsAt",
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

create or replace function public.admin_subscription_requests_page(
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
  from public.subscription_requests r join public.profiles p on p.id=r.student_id
  where (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or r.reference_number ilike '%'||p_search||'%' or r.transaction_id ilike '%'||p_search||'%')
    and (coalesce(p_grade,'all')='all' or p.grade_id=p_grade)
    and (coalesce(p_course_id,'all')='all' or r.course_id::text=p_course_id)
    and (coalesce(p_status,'all')='all' or r.status=p_status);
  v_page := least(v_page,greatest(1,ceil(v_total::numeric/v_size)::integer));
  select coalesce(jsonb_agg(to_jsonb(x) order by x."createdAt" desc, x.id),'[]'::jsonb) into v_rows from (
    select r.id,r.reference_number as "referenceNumber",r.student_id as "studentId",
      p.name as "studentName",p.phone as "studentPhone",p.grade_id as "gradeId",
      r.course_id as "courseId",coalesce(c.title,r.course_title) as "courseTitle",
      r.plan_key as "planId",r.amount,r.transaction_id as "transactionId",
      coalesce(m.name,'غير محدد') as "paymentMethodName",r.status,
      r.created_at as "createdAt",r.reviewed_at as "reviewedAt"
    from public.subscription_requests r join public.profiles p on p.id=r.student_id
    left join public.courses c on c.id=r.course_id
    left join public.payment_methods m on m.id=r.payment_method_id
    where (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or r.reference_number ilike '%'||p_search||'%' or r.transaction_id ilike '%'||p_search||'%')
      and (coalesce(p_grade,'all')='all' or p.grade_id=p_grade)
      and (coalesce(p_course_id,'all')='all' or r.course_id::text=p_course_id)
      and (coalesce(p_status,'all')='all' or r.status=p_status)
    order by r.created_at desc,r.id limit v_size offset (v_page-1)*v_size
  ) x;
  return jsonb_build_object('rows',v_rows,'total',v_total,'page',v_page,'pageSize',v_size,
    'pageCount',ceil(v_total::numeric/v_size)::integer);
end $$;

create or replace function public.admin_book_requests_page(
  p_search text default '', p_grade text default 'all', p_book_id text default 'all',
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
  from public.book_purchase_requests r join public.profiles p on p.id=r.student_id
  where (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or r.reference_number ilike '%'||p_search||'%' or r.transaction_id ilike '%'||p_search||'%')
    and (coalesce(p_grade,'all')='all' or p.grade_id=p_grade)
    and (coalesce(p_book_id,'all')='all' or r.book_id::text=p_book_id)
    and (coalesce(p_status,'all')='all' or r.status=p_status);
  v_page := least(v_page,greatest(1,ceil(v_total::numeric/v_size)::integer));
  select coalesce(jsonb_agg(to_jsonb(x) order by x."createdAt" desc, x.id),'[]'::jsonb) into v_rows from (
    select r.id,r.reference_number as "referenceNumber",r.student_id as "studentId",
      p.name as "studentName",p.phone as "studentPhone",p.grade_id as "gradeId",
      r.book_id as "bookId",coalesce(b.title,r.book_title) as "bookTitle",
      r.amount,r.transaction_id as "transactionId",r.status,
      coalesce(m.name,'غير محدد') as "paymentMethodName",
      r.created_at as "createdAt",r.reviewed_at as "reviewedAt"
    from public.book_purchase_requests r join public.profiles p on p.id=r.student_id
    left join public.books b on b.id=r.book_id
    left join public.payment_methods m on m.id=r.payment_method_id
    where (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or r.reference_number ilike '%'||p_search||'%' or r.transaction_id ilike '%'||p_search||'%')
      and (coalesce(p_grade,'all')='all' or p.grade_id=p_grade)
      and (coalesce(p_book_id,'all')='all' or r.book_id::text=p_book_id)
      and (coalesce(p_status,'all')='all' or r.status=p_status)
    order by r.created_at desc,r.id limit v_size offset (v_page-1)*v_size
  ) x;
  return jsonb_build_object('rows',v_rows,'total',v_total,'page',v_page,'pageSize',v_size,
    'pageCount',ceil(v_total::numeric/v_size)::integer);
end $$;

-- Remove PUBLIC and anon access before granting exactly the signatures above.
revoke all on function public.admin_subscriptions_summary(),public.admin_book_requests_summary(),
  public.admin_students_summary(),public.admin_enrollments_page(text,text,text,text,integer,integer),
  public.admin_subscription_requests_page(text,text,text,text,integer,integer),
  public.admin_book_requests_page(text,text,text,text,integer,integer)
  from public,anon;
grant execute on function public.admin_subscriptions_summary(),public.admin_book_requests_summary(),
  public.admin_students_summary(),public.admin_enrollments_page(text,text,text,text,integer,integer),
  public.admin_subscription_requests_page(text,text,text,text,integer,integer),
  public.admin_book_requests_page(text,text,text,text,integer,integer)
  to authenticated;
