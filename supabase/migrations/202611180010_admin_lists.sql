-- Server-side paging for the largest Master Dashboard lists.
-- All routines are security-definer with explicit admin checks and grant only
-- to authenticated sessions; no student can read these aggregates.
create index if not exists idx_books_grade_availability on public.books(grade_id,availability);
create index if not exists idx_enrollments_course_active on public.enrollments(course_id,ends_at) where status='active';
create index if not exists idx_subscription_requests_status_date on public.subscription_requests(status,created_at desc);
create index if not exists idx_book_requests_status_date on public.book_purchase_requests(status,created_at desc);

create or replace function public.admin_courses_page(p_search text default '',p_grade text default 'all',p_status text default 'all',p_page integer default 1,p_size integer default 9)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_count bigint;v_rows jsonb;v_page int:=greatest(1,coalesce(p_page,1));v_size int:=greatest(1,least(100,coalesce(p_size,9)));
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 select count(*) into v_count from public.courses c where
 (coalesce(p_search,'')='' or c.title ilike '%'||p_search||'%') and (p_grade='all' or c.grade_id=p_grade)
 and (p_status='all' or (p_status='published' and c.published) or (p_status='draft' and not c.published));
 v_page:=least(v_page,greatest(1,ceil(v_count::numeric/v_size)::integer));
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into v_rows from (
  select c.id,c.title,c.grade_id as "gradeId",c.image_url as image,c.duration_label as duration,c.published,c.created_at,
   (select count(*) from public.units u where u.course_id=c.id) as "unitsCount",
   (select count(*) from public.lessons l join public.units u on u.id=l.unit_id where u.course_id=c.id) as "lessonsCount",
   (select count(*) from public.exams e where e.course_id=c.id) as "examsCount",
   (select count(distinct en.student_id) from public.enrollments en where en.course_id=c.id and en.status='active' and en.ends_at>now()) as "studentsCount"
  from public.courses c
  where (coalesce(p_search,'')='' or c.title ilike '%'||p_search||'%') and (p_grade='all' or c.grade_id=p_grade)
    and (p_status='all' or (p_status='published' and c.published) or (p_status='draft' and not c.published))
  order by c.created_at desc limit v_size offset (v_page-1)*v_size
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
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into v_rows from (
  select b.id,b.title,b.description,b.grade_id as "gradeId",b.category,b.price,b.image_url as image,b.availability,b.created_at,
    (select count(*) from public.book_purchases o where o.book_id=b.id) as "buyersCount",
    (select count(*) from public.book_purchase_requests r where r.book_id=b.id) as "requestsCount"
  from public.books b where
  (coalesce(p_search,'')='' or b.title ilike '%'||p_search||'%' or b.id::text ilike '%'||p_search||'%')
  and (p_grade='all' or b.grade_id=p_grade) and (p_availability='all' or b.availability=p_availability)
  order by b.created_at desc limit v_size offset (v_page-1)*v_size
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
 select coalesce(jsonb_agg(to_jsonb(x) order by x.name),'[]'::jsonb) into v_rows from (
  select p.id,p.name,p.email,p.phone,p.grade_id as grade,p.governorate,
   (select count(*) from public.enrollments e where e.student_id=p.id and e.status='active' and e.ends_at>now()) as "activeCourseCount",
   (select coalesce(jsonb_agg(distinct c.title),'[]'::jsonb) from public.enrollments e join public.courses c on c.id=e.course_id where e.student_id=p.id) as "courseTitles"
  from public.profiles p where p.role='student'
  and (coalesce(p_search,'')='' or p.name ilike '%'||p_search||'%' or p.email ilike '%'||p_search||'%' or p.phone ilike '%'||p_search||'%')
  and (p_grade='all' or p.grade_id=p_grade)
  and (p_status='all' or (p_status='active' and exists(select 1 from public.enrollments e where e.student_id=p.id and e.status='active' and e.ends_at>now()))
    or (p_status='inactive' and not exists(select 1 from public.enrollments e where e.student_id=p.id and e.status='active' and e.ends_at>now())))
  order by p.name limit v_size offset (v_page-1)*v_size
 ) x;
 return jsonb_build_object('rows',v_rows,'total',v_count,'page',v_page,'pageSize',v_size,'pageCount',ceil(v_count::numeric/v_size)::integer);
end $$;

revoke all on function public.admin_courses_page(text,text,text,integer,integer),public.admin_books_page(text,text,text,integer,integer),public.admin_students_page(text,text,text,integer,integer) from public,anon;
grant execute on function public.admin_courses_page(text,text,text,integer,integer),public.admin_books_page(text,text,text,integer,integer),public.admin_students_page(text,text,text,integer,integer) to authenticated;
