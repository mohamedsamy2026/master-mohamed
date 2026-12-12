-- High-volume admin reads: counts and pagination happen in PostgreSQL, never by
-- fetching the entire questions/attempts tables into a React page.
create index if not exists idx_exam_attempts_exam_status on public.exam_attempts(exam_id,status);
create index if not exists idx_exam_attempts_status_date on public.exam_attempts(status,submitted_at desc);
create index if not exists idx_profiles_role_grade on public.profiles(role,grade_id);
create index if not exists idx_enrollments_active_student on public.enrollments(student_id,ends_at) where status='active';
create index if not exists idx_books_owned_student on public.book_purchases(student_id,purchased_at desc);

create or replace function public.admin_exams_summary() returns jsonb
language sql stable security definer set search_path='' as $$
 select case when public.is_admin() then jsonb_build_object(
  'total',(select count(*) from public.exams),
  'published',(select count(*) from public.exams where published),
  'ended',(select count(*) from public.exams where ends_at < now()),
  'needsGrading',(select count(*) from public.exam_attempts where status='needs_review'))
 else null end;
$$;

create or replace function public.admin_exams_page(
 p_search text default '',p_course_id text default 'all',p_grade_id text default 'all',
 p_publish_status text default 'all',p_page integer default 1,p_page_size integer default 10)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_total bigint;v_rows jsonb;v_page int:=greatest(1,least(coalesce(p_page,1),1000000));v_size int:=greatest(1,least(coalesce(p_page_size,10),100));
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 select count(*) into v_total from public.exams e join public.courses c on c.id=e.course_id
 where (coalesce(p_search,'')='' or e.title ilike '%'||p_search||'%')
 and (p_course_id='all' or e.course_id::text=p_course_id)
 and (p_grade_id='all' or c.grade_id=p_grade_id)
 and (p_publish_status='all' or (e.published and p_publish_status='published') or (not e.published and p_publish_status='draft'));
 v_page:=least(v_page,greatest(1,ceil(v_total::numeric/v_size)::integer));
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into v_rows from (
  select e.id,e.title,e.course_id as "courseId",c.title as "courseTitle",c.grade_id as "gradeId",
   coalesce(u.title,'مراجعة عامة') as "sectionTitle",e.published,e.duration_minutes as "durationMinutes",
   e.starts_at as "startsAt",e.ends_at as "endsAt",e.created_at,
   (select count(*) from public.questions q where q.exam_id=e.id) as "questionsCount",
   (select coalesce(sum(q.score),0) from public.questions q where q.exam_id=e.id) as "totalScore",
   (select count(*) from public.exam_attempts a where a.exam_id=e.id and a.status='needs_review') as "needsGradingCount"
  from public.exams e join public.courses c on c.id=e.course_id left join public.units u on u.id=e.unit_id
  where (coalesce(p_search,'')='' or e.title ilike '%'||p_search||'%')
  and (p_course_id='all' or e.course_id::text=p_course_id)
  and (p_grade_id='all' or c.grade_id=p_grade_id)
  and (p_publish_status='all' or (e.published and p_publish_status='published') or (not e.published and p_publish_status='draft'))
  order by e.created_at desc limit v_size offset (v_page-1)*v_size
 ) x;
 return jsonb_build_object('rows',v_rows,'total',v_total,'page',v_page,'pageSize',v_size,'pageCount',ceil(v_total::numeric/v_size)::integer);
end $$;

create or replace function public.admin_exam_detail_counts(p_exam_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 return jsonb_build_object(
 'questionsCount',(select count(*) from public.questions where exam_id=p_exam_id),
 'totalScore',(select coalesce(sum(score),0) from public.questions where exam_id=p_exam_id),
 'submissionsCount',(select count(*) from public.exam_attempts where exam_id=p_exam_id),
 'needsGradingCount',(select count(*) from public.exam_attempts where exam_id=p_exam_id and status='needs_review'));
end $$;

create or replace function public.admin_questions_page(p_exam_id uuid,p_page integer default 1,p_page_size integer default 10)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_total bigint;v_page int:=greatest(1,least(coalesce(p_page,1),1000000));v_size int:=greatest(1,least(coalesce(p_page_size,10),100));v_rows jsonb;
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 select count(*) into v_total from public.questions where exam_id=p_exam_id;
 v_page:=least(v_page,greatest(1,ceil(v_total::numeric/v_size)::integer));
 select coalesce(jsonb_agg(to_jsonb(x) order by x.position,x.id),'[]'::jsonb) into v_rows from (
  select q.id,q.position,q.type,q.body as question,q.options,q.score,a.correct_answer as "correctAnswer"
  from public.questions q left join public.question_answers a on a.question_id=q.id
  where q.exam_id=p_exam_id order by q.position,q.id limit v_size offset (v_page-1)*v_size
 ) x;
 return jsonb_build_object('rows',v_rows,'total',v_total,'page',v_page,'pageSize',v_size,'pageCount',ceil(v_total::numeric/v_size)::integer);
end $$;

revoke all on function public.admin_exams_summary(),public.admin_exams_page(text,text,text,text,integer,integer),public.admin_exam_detail_counts(uuid),public.admin_questions_page(uuid,integer,integer) from public,anon;
grant execute on function public.admin_exams_summary(),public.admin_exams_page(text,text,text,text,integer,integer),public.admin_exam_detail_counts(uuid),public.admin_questions_page(uuid,integer,integer) to authenticated;
