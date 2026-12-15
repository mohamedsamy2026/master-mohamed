-- DEV only. Apply after 202612150002 in an isolated database for load testing.
-- Compare with the baseline on the same fixture and check identical results,
-- one row per student/exam, deadline behavior and protection during admin edits.
-- Parent SHARE locks can coexist during submission. Question edits still take
-- the parent FOR UPDATE lock, and the private grader locks each session row.
create or replace function public.submit_exam(p_exam_id uuid, p_answers jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_student uuid := auth.uid();
  v_exam public.exams%rowtype;
  v_attempt uuid;
begin
  if v_student is null then raise exception 'login required'; end if;
  select e.* into v_exam from public.exams e where e.id = p_exam_id for share;
  -- A lost response must never create a second result or require resubmission.
  select a.id into v_attempt from public.exam_attempts a
  where a.historical_exam_id = p_exam_id and a.student_id = v_student;
  if v_attempt is not null then return v_attempt; end if;
  if v_exam.id is null or not v_exam.published or v_exam.starts_at > statement_timestamp()
     or not public.is_enrolled(v_exam.course_id) then raise exception 'exam unavailable'; end if;
  return public.finish_exam_session_internal(v_exam, v_student, p_answers, false);
end;
$$;
