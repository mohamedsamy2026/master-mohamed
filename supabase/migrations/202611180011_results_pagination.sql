create index if not exists idx_attempt_student_status_date on public.exam_attempts(student_id,status,submitted_at desc);
create index if not exists idx_attempt_historical_exam on public.exam_attempts(historical_exam_id,submitted_at desc);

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
 select coalesce(jsonb_agg(to_jsonb(x) order by x."submittedAt" desc),'[]'::jsonb) into v_rows from (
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
  order by a.submitted_at desc limit v_size offset (v_page-1)*v_size
 ) x;
 return jsonb_build_object('rows',v_rows,'total',v_count,'page',v_page,'pageSize',v_size,'pageCount',ceil(v_count::numeric/v_size)::integer);
end $$;

revoke all on function public.admin_results_page(text,text,text,text,text,text,integer,integer) from public,anon;
grant execute on function public.admin_results_page(text,text,text,text,text,text,integer,integer) to authenticated;
