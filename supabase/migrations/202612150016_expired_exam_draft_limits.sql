begin;

create table public.exam_closed_empty_sessions (
  exam_id uuid not null references public.exams(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  closed_at timestamptz not null default clock_timestamp(),
  primary key(exam_id,student_id)
);
create index exam_closed_empty_by_student on public.exam_closed_empty_sessions(student_id);
alter table public.exam_closed_empty_sessions enable row level security;
revoke all on public.exam_closed_empty_sessions from public,anon,authenticated,service_role;

create function public.exam_draft_has_answers(p_answers jsonb)
returns boolean language sql immutable set search_path='' as $$
  select exists (
    select 1 from jsonb_each(p_answers) a
    where jsonb_typeof(a.value) in ('boolean','number')
       or (jsonb_typeof(a.value)='string' and (a.value #>> '{}') ~ '[^[:space:]]')
  )
$$;

create or replace function public.check_exam_answers_internal(p_exam_id uuid, p_answers jsonb)
returns void language plpgsql stable security invoker set search_path='' as $$
begin
  if jsonb_typeof(p_answers) is distinct from 'object' then raise exception 'invalid submission'; end if;
  if octet_length(p_answers::text) > 393216 then raise exception 'exam draft too large' using errcode='22023'; end if;
  if exists(select 1 from jsonb_each(p_answers) a
    where jsonb_typeof(a.value)='string' and char_length(a.value #>> '{}') > 4000) then
    raise exception 'exam essay too long' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_each(p_answers) a
    left join public.questions q on q.exam_id=p_exam_id and q.id::text=a.key
    where q.id is null or jsonb_typeof(a.value) is distinct from
      case q.type when 'essay' then 'string' when 'true-false' then 'boolean' else 'number' end
  ) then raise exception 'invalid submission'; end if;
end;
$$;

create or replace function public.start_or_resume_exam(p_exam_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_student uuid := auth.uid();
  v_exam public.exams%rowtype;
  v_session public.exam_sessions%rowtype;
  v_attempt uuid;
  v_now timestamptz;
  v_questions jsonb := '[]'::jsonb;
begin
  if not public.account_can_use_protected_resources() then raise exception 'account suspended or unavailable' using errcode='42501'; end if;
  if v_student is null then raise exception 'login required'; end if;
  select e.* into v_exam from public.exams e where e.id = p_exam_id for share;
  select a.id into v_attempt from public.exam_attempts a
  where a.historical_exam_id = p_exam_id and a.student_id = v_student;
  if v_attempt is null and exists(select 1 from public.exam_closed_empty_sessions
    where exam_id=p_exam_id and student_id=v_student) then
    return jsonb_build_object('status','closed_empty','server_now',clock_timestamp(),'questions','[]'::jsonb);
  end if;
  if v_attempt is null then
    v_now := clock_timestamp();
    if v_exam.id is null or not v_exam.published or v_exam.starts_at > v_now
       or not public.is_enrolled(v_exam.course_id) then
      raise exception 'exam unavailable';
    end if;
    if v_exam.ends_at is null or v_now < v_exam.ends_at then
      if not exists (select 1 from public.questions q where q.exam_id = p_exam_id and q.score > 0) then
        raise exception 'empty exam';
      end if;
      insert into public.exam_sessions(exam_id, student_id, started_at, deadline_at)
      values (p_exam_id, v_student, v_now,
              least(v_now + make_interval(mins => v_exam.duration_minutes), v_exam.ends_at))
      on conflict (exam_id, student_id) do nothing;
    end if;
    select s.* into v_session from public.exam_sessions s
    where s.exam_id = p_exam_id and s.student_id = v_student for share;
    if not found then raise exception 'exam unavailable'; end if;
    v_attempt := v_session.submitted_attempt_id;
  end if;
  if v_attempt is not null then
    return jsonb_build_object('status', 'submitted', 'attempt_id', v_attempt,
      'server_now', clock_timestamp(), 'started_at', null, 'deadline_at', null, 'questions', '[]'::jsonb);
  end if;

  if clock_timestamp() < v_session.deadline_at then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', q.id, 'position', q.position, 'type', q.type, 'body', q.body,
      'options', q.options, 'score', q.score) order by q.position, q.id), '[]'::jsonb)
    into v_questions from public.questions q where q.exam_id = p_exam_id;
  end if;
  v_now := clock_timestamp();
  return jsonb_build_object(
    'status', case when v_now < v_session.deadline_at then 'active' else 'expired' end,
    'attempt_id', null, 'server_now', v_now, 'started_at', v_session.started_at,
    'deadline_at', v_session.deadline_at, 'draft_answers', v_session.draft_answers,
    'draft_revision', v_session.draft_revision,
    'questions', case when v_now < v_session.deadline_at then v_questions else '[]'::jsonb end);
end;
$$;

create function public.expired_exam_session_counts(p_exam_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  select jsonb_build_object(
    'withAnswers',count(*) filter (where public.exam_draft_has_answers(s.draft_answers)),
    'empty',count(*) filter (where not public.exam_draft_has_answers(s.draft_answers))
  ) into v_result
  from public.exam_sessions s
  where s.exam_id=p_exam_id and s.submitted_attempt_id is null and s.deadline_at<=statement_timestamp();
  return v_result;
end;
$$;

create or replace function public.submit_exam(p_exam_id uuid,p_answers jsonb) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare
  v_student uuid:=auth.uid();
  v_exam public.exams%rowtype;
  v_attempt uuid;
begin
  if not public.account_can_use_protected_resources() then raise exception 'account suspended or unavailable' using errcode='42501'; end if;
  if v_student is null then raise exception 'login required'; end if;
  select e.* into v_exam from public.exams e where e.id=p_exam_id for update;
  select a.id into v_attempt from public.exam_attempts a
    where a.historical_exam_id=p_exam_id and a.student_id=v_student;
  if v_attempt is not null then return v_attempt; end if;
  if exists(select 1 from public.exam_closed_empty_sessions where exam_id=p_exam_id and student_id=v_student) then
    raise exception 'exam expired without saved answers' using errcode='22023';
  end if;
  if v_exam.id is null or not v_exam.published or v_exam.starts_at>statement_timestamp()
     or not public.is_enrolled(v_exam.course_id) then raise exception 'exam unavailable'; end if;
  if p_answers is null and not exists(select 1 from public.exam_sessions s
    where s.exam_id=p_exam_id and s.student_id=v_student and s.deadline_at<=statement_timestamp()) then
    raise exception 'exam still active' using errcode='22023';
  end if;
  if exists(select 1 from public.exam_sessions s where s.exam_id=p_exam_id and s.student_id=v_student
    and s.deadline_at<=statement_timestamp() and not public.exam_draft_has_answers(s.draft_answers)) then
    raise exception 'exam expired without saved answers' using errcode='22023';
  end if;
  return public.finish_exam_session_internal(v_exam,v_student,p_answers,false);
end;
$$;

create or replace function public.finalize_expired_exam_sessions(p_exam_id uuid, p_limit integer default 20)
returns integer language plpgsql volatile security definer set search_path='' as $$
declare
  v_exam public.exams%rowtype;
  v_session public.exam_sessions%rowtype;
  v_count integer := 0;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  select e.* into v_exam from public.exams e where e.id=p_exam_id for update;
  if not found then raise exception 'exam unavailable'; end if;
  for v_session in
    select s.* from public.exam_sessions s
    where s.exam_id=p_exam_id and s.submitted_attempt_id is null
      and s.deadline_at<=statement_timestamp()
    order by s.deadline_at,s.student_id limit least(20,greatest(1,coalesce(p_limit,20))) for update skip locked
  loop
    if public.exam_draft_has_answers(v_session.draft_answers) then
      perform public.finish_exam_session_internal(v_exam,v_session.student_id,null,true);
    else
      insert into public.exam_closed_empty_sessions(exam_id,student_id) values(p_exam_id,v_session.student_id)
        on conflict(exam_id,student_id) do nothing;
      delete from public.exam_sessions where exam_id=p_exam_id and student_id=v_session.student_id;
    end if;
    v_count := v_count+1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.exam_draft_has_answers(jsonb),public.expired_exam_session_counts(uuid)
  from public,anon,authenticated;
grant execute on function public.expired_exam_session_counts(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
