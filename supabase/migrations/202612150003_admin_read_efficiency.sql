-- Administrative reads and unread markers. All callers still need the admin role.
create index if not exists idx_lesson_access_created_id on public.lesson_access(created_at desc, id);
create index if not exists idx_lesson_access_course_created_id on public.lesson_access(course_id, created_at desc, id);
create index if not exists idx_student_name_id on public.profiles(name, id) where role = 'student';

create function public.admin_unread_counts(p_seen text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_sub_key text := 'admin_seen_subscriptions_' || v_uid;
  v_book_key text := 'admin_seen_books_' || v_uid;
  v_sub_at timestamptz;
  v_book_at timestamptz;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  if p_seen is not null and p_seen not in ('subscriptions', 'books') then raise exception 'invalid counter'; end if;
  if p_seen is not null then
    insert into public.app_settings(key, value)
    values (case p_seen when 'subscriptions' then v_sub_key else v_book_key end,
      to_jsonb(statement_timestamp()))
    on conflict (key) do update set value = excluded.value
      where (public.app_settings.value #>> '{}')::timestamptz < statement_timestamp();
  end if;
  select max(case when key = v_sub_key and (value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}T' then (value #>> '{}')::timestamptz end),
         max(case when key = v_book_key and (value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}T' then (value #>> '{}')::timestamptz end)
  into v_sub_at, v_book_at from public.app_settings where key in (v_sub_key, v_book_key);
  return jsonb_build_object(
    'subscriptions', (select count(*) from public.subscription_requests
      where status = 'pending' and created_at > coalesce(v_sub_at, '-infinity'::timestamptz)),
    'books', (select count(*) from public.book_purchase_requests
      where status = 'pending' and created_at > coalesce(v_book_at, '-infinity'::timestamptz)));
end $$;

create function public.admin_lesson_access_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  return (select jsonb_build_object('total', count(*), 'studentsCount', count(distinct student_id),
    'lessonsCount', count(distinct lesson_id)) from public.lesson_access);
end $$;

create function public.admin_lesson_access_page(
  p_search text default '', p_course_id uuid default null, p_grade text default null,
  p_page integer default 1, p_size integer default 15
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_total bigint;
  v_size int := least(100, greatest(1, coalesce(p_size, 15)));
  v_page int;
  v_rows jsonb;
  v_search text := '%' || replace(replace(replace(left(trim(coalesce(p_search, '')), 160), chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_') || '%';
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  select count(*) into v_total
  from public.lesson_access a join public.profiles s on s.id = a.student_id
  join public.lessons l on l.id = a.lesson_id
  where (p_course_id is null or a.course_id = p_course_id) and (p_grade is null or s.grade_id = p_grade)
    and (s.name ilike v_search or l.title ilike v_search);
  v_page := least(greatest(1, coalesce(p_page, 1)), greatest(1, ceil(v_total::numeric/v_size)::int));
  select coalesce(jsonb_agg(to_jsonb(r) order by r."createdAt" desc, r.id), '[]'::jsonb) into v_rows
  from (
    select a.id, s.id as "studentId", s.name as "studentName", s.grade_id as "gradeId",
      c.id as "courseId", c.title as "courseTitle", l.title as "lessonTitle",
      u.title as "unitTitle", a.created_at as "createdAt"
    from public.lesson_access a join public.profiles s on s.id = a.student_id
    join public.lessons l on l.id = a.lesson_id join public.units u on u.id = l.unit_id
    join public.courses c on c.id = a.course_id
    where (p_course_id is null or a.course_id = p_course_id) and (p_grade is null or s.grade_id = p_grade)
      and (s.name ilike v_search or l.title ilike v_search)
    order by a.created_at desc, a.id limit v_size offset (v_page - 1)::bigint * v_size
  ) r;
  return jsonb_build_object('rows',v_rows, 'total',v_total, 'page',v_page, 'pageSize',v_size,
    'pageCount',ceil(v_total::numeric/v_size)::int);
end $$;

create function public.admin_student_picker(p_search text default '', p_page int default 1, p_selected uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_page int := greatest(1, coalesce(p_page, 1));
  v_items jsonb;
  v_selected jsonb;
  v_search text := '%' || replace(replace(replace(left(trim(coalesce(p_search, '')), 160), chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_') || '%';
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.name, s.id), '[]'::jsonb) into v_items from (
    select id, name, grade_id from public.profiles where role = 'student' and name ilike v_search
    order by name, id limit 31 offset (v_page - 1)::bigint * 30
  ) s;
  select to_jsonb(s) into v_selected from (
    select id, name, grade_id from public.profiles where id = p_selected and role = 'student'
  ) s;
  return jsonb_build_object('items',v_items - 30, 'hasMore',jsonb_array_length(v_items)>30, 'selected',v_selected);
end $$;

revoke all on function public.admin_unread_counts(text), public.admin_lesson_access_summary(),
  public.admin_lesson_access_page(text, uuid, text, int, int), public.admin_student_picker(text, int, uuid)
  from public, anon, authenticated;
grant execute on function public.admin_unread_counts(text), public.admin_lesson_access_summary(),
  public.admin_lesson_access_page(text, uuid, text, int, int), public.admin_student_picker(text, int, uuid)
  to authenticated;

-- Equal timestamps must keep the same order across pages and CSV export.
create index if not exists idx_attempt_submitted_id on public.exam_attempts(submitted_at desc, id);
create or replace function public.admin_results_page(
 p_search text default '',p_student text default 'all',p_course text default 'all',
 p_exam text default 'all',p_grade text default 'all',p_status text default 'all',
 p_page integer default 1,p_size integer default 15)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_count bigint;v_rows jsonb;v_page int:=greatest(1,coalesce(p_page,1));v_size int:=greatest(1,least(100,coalesce(p_size,15)));
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 select count(*) into v_count from public.exam_attempts a join public.profiles p on p.id=a.student_id
 left join public.exams e on e.id=a.exam_id
 where (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or a.exam_title ilike '%'||p_search||'%')
 and (p_student='all' or a.student_id::text=p_student)
 and (p_course='all' or e.course_id::text=p_course)
 and (p_exam='all' or a.historical_exam_id::text=p_exam)
 and (p_grade='all' or p.grade_id=p_grade)
 and (p_status='all' or a.status=p_status);
 v_page:=least(v_page,greatest(1,ceil(v_count::numeric/v_size)::integer));
 select coalesce(jsonb_agg(to_jsonb(x) order by x."submittedAt" desc, x.id),'[]'::jsonb) into v_rows from (
  select a.id,a.student_id as "studentId",p.name as "studentName",p.grade_id as "gradeId",
   a.historical_exam_id as "examId",a.exam_title as "examTitle",e.course_id as "courseId",
   a.course_title as "courseTitle",a.score,a.total,a.submitted_at as "submittedAt",a.status
  from public.exam_attempts a join public.profiles p on p.id=a.student_id
  left join public.exams e on e.id=a.exam_id
  where (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or a.exam_title ilike '%'||p_search||'%')
  and (p_student='all' or a.student_id::text=p_student)
  and (p_course='all' or e.course_id::text=p_course)
  and (p_exam='all' or a.historical_exam_id::text=p_exam)
  and (p_grade='all' or p.grade_id=p_grade)
  and (p_status='all' or a.status=p_status)
  order by a.submitted_at desc, a.id limit v_size offset (v_page-1)::bigint*v_size
 ) x;
 return jsonb_build_object('rows',v_rows,'total',v_count,'page',v_page,'pageSize',v_size,'pageCount',ceil(v_count::numeric/v_size)::integer);
end $$;

revoke all on function public.admin_results_page(text,text,text,text,text,text,integer,integer) from public,anon;
grant execute on function public.admin_results_page(text,text,text,text,text,text,integer,integer) to authenticated;

create function public.admin_dashboard_refresh() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'studentsCount', (select count(*) from public.profiles where role = 'student'),
    'coursesCount', (select count(*) from public.courses),
    'activeEnrollmentsCount', (select count(*) from public.enrollments where status = 'active' and ends_at > now()),
    'pendingSubscriptionsCount', (select count(*) from public.subscription_requests where status = 'pending'),
    'pendingBooksCount', (select count(*) from public.book_purchase_requests where status = 'pending'),
    'manualReviewCount', (select count(*) from public.exam_attempts where status = 'needs_review'),
    'latest', (select coalesce(jsonb_agg(to_jsonb(r) order by r.submitted_at desc, r.id), '[]'::jsonb) from (
      select a.id,a.exam_title,a.course_title,a.score,a.total,a.submitted_at,p.name as student_name,p.grade_id as student_grade
      from public.exam_attempts a left join public.profiles p on p.id = a.student_id
      order by a.submitted_at desc,a.id limit 5
    ) r),
    'subscriptions', (select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc, r.id), '[]'::jsonb) from (
      select s.id,s.course_title,s.created_at,p.name as student_name
      from public.subscription_requests s left join public.profiles p on p.id = s.student_id
      order by s.created_at desc,s.id limit 5
    ) r),
    'books', (select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc, r.id), '[]'::jsonb) from (
      select b.id,b.reference_number,b.transaction_id,b.created_at,p.name as student_name
      from public.book_purchase_requests b left join public.profiles p on p.id = b.student_id
      order by b.created_at desc,b.id limit 5
    ) r)
  );
end $$;
revoke all on function public.admin_dashboard_refresh() from public, anon, authenticated;
grant execute on function public.admin_dashboard_refresh() to authenticated;

-- Preserve existing list filters and add a stable tie-breaker.
create or replace function public.admin_courses_page(p_search text default '',p_grade text default 'all',p_status text default 'all',p_page integer default 1,p_size integer default 9)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_count bigint;v_rows jsonb;v_page int:=greatest(1,coalesce(p_page,1));v_size int:=greatest(1,least(100,coalesce(p_size,9)));
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 select count(*) into v_count from public.courses c where
 (coalesce(p_search,'')='' or c.title ilike '%'||p_search||'%') and (p_grade='all' or c.grade_id=p_grade)
 and (p_status='all' or (p_status='published' and c.published) or (p_status='draft' and not c.published));
 v_page:=least(v_page,greatest(1,ceil(v_count::numeric/v_size)::integer));
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id),'[]'::jsonb) into v_rows from (
  select c.id,c.title,c.grade_id as "gradeId",c.image_url as image,c.duration_label as duration,c.published,c.created_at,
   (select count(*) from public.units u where u.course_id=c.id) as "unitsCount",
   (select count(*) from public.lessons l join public.units u on u.id=l.unit_id where u.course_id=c.id) as "lessonsCount",
   (select count(*) from public.exams e where e.course_id=c.id) as "examsCount",
   (select count(distinct en.student_id) from public.enrollments en where en.course_id=c.id and en.status='active' and en.ends_at>now()) as "studentsCount"
  from public.courses c
  where (coalesce(p_search,'')='' or c.title ilike '%'||p_search||'%') and (p_grade='all' or c.grade_id=p_grade)
    and (p_status='all' or (p_status='published' and c.published) or (p_status='draft' and not c.published))
  order by c.created_at desc, c.id limit v_size offset (v_page-1)::bigint*v_size
 ) x;
 return jsonb_build_object('rows',v_rows,'total',v_count,'page',v_page,'pageSize',v_size,'pageCount',ceil(v_count::numeric/v_size)::integer);
end $$;

create or replace function public.admin_books_page(p_search text default '',p_grade text default 'all',p_availability text default 'all',p_page integer default 1,p_size integer default 9)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_count bigint;v_rows jsonb;v_page int:=greatest(1,coalesce(p_page,1));v_size int:=greatest(1,least(100,coalesce(p_size,9)));
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 select count(*) into v_count from public.books b where
 (coalesce(p_search,'')='' or b.title ilike '%'||p_search||'%' or b.id::text ilike '%'||p_search||'%')
 and (p_grade='all' or b.grade_id=p_grade) and (p_availability='all' or b.availability=p_availability);
 v_page:=least(v_page,greatest(1,ceil(v_count::numeric/v_size)::integer));
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id),'[]'::jsonb) into v_rows from (
  select b.id,b.title,b.description,b.grade_id as "gradeId",b.category,b.price,b.image_url as image,b.availability,b.created_at,
    (select count(*) from public.book_purchases o where o.book_id=b.id) as "buyersCount",
    (select count(*) from public.book_purchase_requests r where r.book_id=b.id) as "requestsCount"
  from public.books b where
  (coalesce(p_search,'')='' or b.title ilike '%'||p_search||'%' or b.id::text ilike '%'||p_search||'%')
  and (p_grade='all' or b.grade_id=p_grade) and (p_availability='all' or b.availability=p_availability)
  order by b.created_at desc, b.id limit v_size offset (v_page-1)::bigint*v_size
 ) x;
 return jsonb_build_object('rows',v_rows,'total',v_count,'page',v_page,'pageSize',v_size,'pageCount',ceil(v_count::numeric/v_size)::integer);
end $$;

create or replace function public.admin_students_page(p_search text default '',p_grade text default 'all',p_status text default 'all',p_page integer default 1,p_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_count bigint;v_rows jsonb;v_page int:=greatest(1,coalesce(p_page,1));v_size int:=greatest(1,least(100,coalesce(p_size,20)));
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 select count(*) into v_count from public.profiles p where p.role='student'
 and (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or p.email ilike '%'||p_search||'%' or p.phone ilike '%'||p_search||'%')
 and (p_grade='all' or p.grade_id=p_grade)
 and (p_status='all' or (p_status='active' and exists(select 1 from public.enrollments e where e.student_id=p.id and e.status='active' and e.ends_at>now()))
 or (p_status='inactive' and not exists(select 1 from public.enrollments e where e.student_id=p.id and e.status='active' and e.ends_at>now())));
 v_page:=least(v_page,greatest(1,ceil(v_count::numeric/v_size)::integer));
 select coalesce(jsonb_agg(to_jsonb(x) order by x.name, x.id),'[]'::jsonb) into v_rows from (
  select p.id,p.name,p.email,p.phone,p.grade_id as grade,p.governorate,
   (select count(*) from public.enrollments e where e.student_id=p.id and e.status='active' and e.ends_at>now()) as "activeCourseCount",
   (select coalesce(jsonb_agg(distinct c.title),'[]'::jsonb) from public.enrollments e join public.courses c on c.id=e.course_id where e.student_id=p.id) as "courseTitles"
  from public.profiles p where p.role='student'
  and (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or p.email ilike '%'||p_search||'%' or p.phone ilike '%'||p_search||'%')
  and (p_grade='all' or p.grade_id=p_grade)
  and (p_status='all' or (p_status='active' and exists(select 1 from public.enrollments e where e.student_id=p.id and e.status='active' and e.ends_at>now()))
    or (p_status='inactive' and not exists(select 1 from public.enrollments e where e.student_id=p.id and e.status='active' and e.ends_at>now())))
  order by p.name, p.id limit v_size offset (v_page-1)::bigint*v_size
 ) x;
 return jsonb_build_object('rows',v_rows,'total',v_count,'page',v_page,'pageSize',v_size,'pageCount',ceil(v_count::numeric/v_size)::integer);
end $$;

revoke all on function public.admin_courses_page(text,text,text,integer,integer),public.admin_books_page(text,text,text,integer,integer),public.admin_students_page(text,text,text,integer,integer) from public,anon;
grant execute on function public.admin_courses_page(text,text,text,integer,integer),public.admin_books_page(text,text,text,integer,integer),public.admin_students_page(text,text,text,integer,integer) to authenticated;
