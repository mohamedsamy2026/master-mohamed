-- Deploy between exams. An older client that already downloaded questions
-- before this migration has no trusted start time that can be backfilled.
-- Completed attempts stay in exam_attempts and need no session backfill.
create table public.exam_sessions (
  exam_id uuid not null references public.exams(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  started_at timestamptz not null,
  deadline_at timestamptz not null,
  draft_answers jsonb not null default '{}'::jsonb check (jsonb_typeof(draft_answers) = 'object'),
  draft_revision integer not null default 0 check (draft_revision >= 0),
  submitted_attempt_id uuid unique references public.exam_attempts(id) on delete cascade,
  primary key (exam_id, student_id)
);
alter table public.exam_sessions enable row level security;
revoke all on table public.exam_sessions from public, anon, authenticated;
create index exam_sessions_student_open on public.exam_sessions(student_id, deadline_at, exam_id)
  where submitted_attempt_id is null;
create index exam_sessions_exam_open on public.exam_sessions(exam_id, deadline_at, student_id)
  where submitted_attempt_id is null;

-- Marking stays behind the existing admin grading functions. Keep the
-- deliberate result deletion and existing retention triggers intact.
revoke update on public.exam_attempts, public.attempt_answers from public, anon, authenticated;

-- All exam operations take the parent lock before changing session state.
-- A shorter global window also shortens open sessions permanently. Extending
-- the window or changing duration cannot restart an individual clock.
create function public.guard_exam_session_window() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.exam_sessions s
               where s.exam_id = old.id and s.submitted_attempt_id is null) then
      raise exception 'exam questions locked';
    end if;
    return old;
  end if;
  if new.course_id is distinct from old.course_id then
    if exists (select 1 from public.exam_sessions s
               where s.exam_id = old.id and s.submitted_attempt_id is null) then
      raise exception 'exam questions locked';
    end if;
  end if;
  if new.ends_at is not null and new.ends_at is distinct from old.ends_at then
    update public.exam_sessions set deadline_at = new.ends_at
    where exam_id = old.id and submitted_attempt_id is null and deadline_at > new.ends_at;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_exam_session_window() from public, anon, authenticated;
create trigger guard_exam_session_window before update of course_id, ends_at or delete on public.exams
  for each row execute function public.guard_exam_session_window();

-- Both the question RPC and direct admin edits go through these guards.
-- Serialize changes with start/submit. A historical review still reads the
-- original questions, options, marks and answer keys. Deleting graded source
-- content keeps the old summary under the existing retention policy.
create function public.guard_exam_question_content() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_exam_id uuid;
  v_allow_prune boolean := tg_table_name = 'questions' and tg_op = 'DELETE';
begin
  if tg_table_name = 'questions' then
    if tg_op = 'UPDATE' then
      if new is not distinct from old then return new; end if;
      if new.exam_id is distinct from old.exam_id then raise exception 'exam questions locked'; end if;
    end if;
    v_exam_id := case when tg_op = 'DELETE' then old.exam_id else new.exam_id end;
  else
    if tg_op = 'UPDATE' then
      if new is not distinct from old then return new; end if;
      if new.question_id is distinct from old.question_id then raise exception 'exam questions locked'; end if;
    end if;
    select q.exam_id into v_exam_id from public.questions q
    where q.id = case when tg_op = 'DELETE' then old.question_id else new.question_id end;
    -- The parent question already passed its guard during a cascading delete.
    if not found and tg_op = 'DELETE' then return old; end if;
  end if;

  perform 1 from public.exams e where e.id = v_exam_id for update;
  if exists (select 1 from public.exam_sessions s
             where s.exam_id = v_exam_id and s.submitted_attempt_id is null)
     or exists (select 1 from public.exam_attempts a
                where a.exam_id = v_exam_id and (not v_allow_prune or a.status = 'needs_review')) then
    raise exception 'exam questions locked';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_exam_question_content() from public, anon, authenticated;
-- Run before the older before_question_delete detail-pruning trigger.
create trigger a_guard_exam_question before insert or update or delete on public.questions
  for each row execute function public.guard_exam_question_content();
create trigger a_guard_exam_answer_key before insert or update or delete on public.question_answers
  for each row execute function public.guard_exam_question_content();

create function public.my_open_exam_sessions()
returns table(exam_id uuid, deadline_at timestamptz, server_now timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.exam_id, least(s.deadline_at, e.ends_at), statement_timestamp()
  from public.exam_sessions s join public.exams e on e.id = s.exam_id
  where s.student_id = (select auth.uid()) and s.submitted_attempt_id is null
    and e.published and public.is_enrolled(e.course_id)
  order by s.deadline_at, s.exam_id;
$$;

create function public.start_or_resume_exam(p_exam_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_student uuid := auth.uid();
  v_exam public.exams%rowtype;
  v_session public.exam_sessions%rowtype;
  v_attempt uuid;
  v_now timestamptz;
  v_questions jsonb := '[]'::jsonb;
begin
  if v_student is null then raise exception 'login required'; end if;
  select e.* into v_exam from public.exams e where e.id = p_exam_id for share;
  select a.id into v_attempt from public.exam_attempts a
  where a.historical_exam_id = p_exam_id and a.student_id = v_student;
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

-- Older clients must start the same clock and receive only the same fields.
create or replace function public.get_exam_questions(p_exam_id uuid)
returns table(id uuid, "position" integer, type text, body text, options jsonb, score numeric)
language plpgsql volatile security definer set search_path = '' as $$
declare v_payload jsonb;
begin
  v_payload := public.start_or_resume_exam(p_exam_id);
  if v_payload->>'status' <> 'active' then raise exception 'exam unavailable'; end if;
  return query select q.id, q."position", q.type, q.body, q.options, q.score
  from jsonb_to_recordset(v_payload->'questions')
    as q(id uuid, "position" integer, type text, body text, options jsonb, score numeric)
  order by q."position", q.id;
end;
$$;

-- Keep the private draft restricted to scalar answers for this exam.
create function public.check_exam_answers_internal(p_exam_id uuid, p_answers jsonb) returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
  if jsonb_typeof(p_answers) is distinct from 'object' then raise exception 'invalid submission'; end if;
  if exists (
    select 1 from jsonb_each(p_answers) a
    left join public.questions q on q.exam_id = p_exam_id and q.id::text = a.key
    where q.id is null or jsonb_typeof(a.value) is distinct from
      case q.type when 'essay' then 'string' when 'true-false' then 'boolean' else 'number' end
  ) then raise exception 'invalid submission'; end if;
end;
$$;
revoke all on function public.check_exam_answers_internal(uuid, jsonb) from public, anon, authenticated;

create function public.save_exam_draft(p_exam_id uuid, p_answers jsonb, p_revision integer)
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  v_student uuid := auth.uid();
  v_received_at timestamptz := statement_timestamp();
  v_exam public.exams%rowtype;
  v_revision integer;
  v_deadline timestamptz;
  v_saved jsonb;
begin
  if v_student is null then raise exception 'login required'; end if;
  select e.* into v_exam from public.exams e where e.id = p_exam_id for share;
  if not found or not v_exam.published or v_exam.starts_at > v_received_at
     or not public.is_enrolled(v_exam.course_id) then raise exception 'exam unavailable'; end if;
  select s.draft_revision, least(s.deadline_at, v_exam.ends_at), s.draft_answers
  into v_revision, v_deadline, v_saved
  from public.exam_sessions s where s.exam_id = p_exam_id and s.student_id = v_student
    and s.submitted_attempt_id is null for update;
  if not found or v_received_at >= v_deadline then return -2; end if;
  -- A retry of the previous write can recover its acknowledgement.
  if p_revision = v_revision - 1 and p_answers = v_saved then return v_revision; end if;
  if p_revision is distinct from v_revision then return -1; end if;
  perform public.check_exam_answers_internal(p_exam_id, p_answers);
  update public.exam_sessions set draft_answers = p_answers, draft_revision = draft_revision + 1
  where exam_id = p_exam_id and student_id = v_student
  returning draft_revision into v_revision;
  return v_revision;
end;
$$;

-- Both callers already own the exam row lock. This private invoker takes
-- the individual lock and grades once. Even the administrative caller can
-- only finish expired sessions and cannot provide or change any answers.
create function public.finish_exam_session_internal(
  p_exam public.exams, p_student uuid, p_answers jsonb, p_finalize_expired boolean
) returns uuid language plpgsql volatile security invoker set search_path = '' as $$
declare
  -- Fixed at statement arrival, including time spent waiting for the exam lock.
  v_received_at timestamptz := statement_timestamp();
  v_session public.exam_sessions%rowtype;
  v_deadline timestamptz;
  v_answers jsonb;
  v_auto numeric;
  v_auto_total numeric;
  v_essay numeric;
  v_correct integer;
  v_wrong integer;
  v_attempt uuid;
begin
  if p_finalize_expired then
    if not public.is_admin() or p_answers is not null then raise exception 'admin required'; end if;
  elsif auth.uid() is null or p_student is distinct from auth.uid() then
    raise exception 'access denied';
  end if;
  select s.* into v_session from public.exam_sessions s
  where s.exam_id = p_exam.id and s.student_id = p_student for update;
  if not found then raise exception 'exam unavailable'; end if;
  if v_session.submitted_attempt_id is not null then return v_session.submitted_attempt_id; end if;
  v_deadline := least(v_session.deadline_at, p_exam.ends_at);
  if v_received_at >= v_deadline then
    v_answers := v_session.draft_answers;
  else
    if p_finalize_expired then raise exception 'exam still active'; end if;
    perform public.check_exam_answers_internal(p_exam.id, p_answers);
    v_answers := p_answers;
  end if;

  select coalesce(sum(q.score) filter (where q.type <> 'essay' and v_answers->(q.id::text) = k.correct_answer), 0),
    coalesce(sum(q.score) filter (where q.type <> 'essay'), 0),
    coalesce(sum(q.score) filter (where q.type = 'essay'), 0),
    count(*) filter (where q.type <> 'essay' and q.score > 0 and v_answers->(q.id::text) = k.correct_answer),
    count(*) filter (where q.type <> 'essay')
  into v_auto, v_auto_total, v_essay, v_correct, v_wrong
  from public.questions q left join public.question_answers k on k.question_id = q.id
  where q.exam_id = p_exam.id;
  if v_auto_total + v_essay = 0 then raise exception 'empty exam'; end if;

  insert into public.exam_attempts(
    exam_id, historical_exam_id, exam_title, course_title, student_id, auto_score, auto_total,
    score, total, essay_total, correct_count, incorrect_count, status, submitted_at, graded_at
  ) values (
    p_exam.id, p_exam.id, p_exam.title, (select c.title from public.courses c where c.id = p_exam.course_id),
    p_student, v_auto, v_auto_total, v_auto, v_auto_total + v_essay, v_essay, v_correct, v_wrong - v_correct,
    case when v_essay > 0 then 'needs_review' else 'graded' end, least(v_received_at, v_deadline),
    case when v_essay > 0 then null else v_received_at end
  ) returning id into v_attempt;

  insert into public.attempt_answers(attempt_id, question_id, historical_question_id, answer, awarded_score)
  select v_attempt, q.id, q.id, v_answers->(q.id::text),
         case when q.type = 'essay' then null
              when v_answers->(q.id::text) = k.correct_answer then q.score else 0 end
  from public.questions q left join public.question_answers k on k.question_id = q.id
  where q.exam_id = p_exam.id;

  update public.exam_sessions set submitted_attempt_id = v_attempt, draft_answers = '{}'::jsonb
  where exam_id = p_exam.id and student_id = p_student;
  return v_attempt;
end;
$$;
revoke all on function public.finish_exam_session_internal(public.exams, uuid, jsonb, boolean)
  from public, anon, authenticated;

create or replace function public.submit_exam(p_exam_id uuid, p_answers jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_student uuid := auth.uid();
  v_exam public.exams%rowtype;
  v_attempt uuid;
begin
  if v_student is null then raise exception 'login required'; end if;
  -- Retain production serialization until the concurrent alternative is tested.
  select e.* into v_exam from public.exams e where e.id = p_exam_id for update;
  -- A lost response must never create a second result or require resubmission.
  select a.id into v_attempt from public.exam_attempts a
  where a.historical_exam_id = p_exam_id and a.student_id = v_student;
  if v_attempt is not null then return v_attempt; end if;
  if v_exam.id is null or not v_exam.published or v_exam.starts_at > statement_timestamp()
     or not public.is_enrolled(v_exam.course_id) then raise exception 'exam unavailable'; end if;
  return public.finish_exam_session_internal(v_exam, v_student, p_answers, false);
end;
$$;

create function public.finalize_expired_exam_sessions(p_exam_id uuid, p_limit integer default 20)
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  v_exam public.exams%rowtype;
  v_student uuid;
  v_count integer := 0;
begin
  if not public.is_admin() then raise exception 'admin required'; end if;
  select e.* into v_exam from public.exams e where e.id = p_exam_id for update;
  if not found then raise exception 'exam unavailable'; end if;
  for v_student in
    select s.student_id from public.exam_sessions s
    where s.exam_id = p_exam_id and s.submitted_attempt_id is null
      and s.deadline_at <= statement_timestamp()
    order by s.deadline_at, s.student_id
    limit least(20, greatest(1, coalesce(p_limit, 20))) for update skip locked
  loop
    perform public.finish_exam_session_internal(v_exam, v_student, null, true);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.my_open_exam_sessions(), public.start_or_resume_exam(uuid),
  public.get_exam_questions(uuid), public.save_exam_draft(uuid, jsonb, integer),
  public.submit_exam(uuid, jsonb), public.finalize_expired_exam_sessions(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.my_open_exam_sessions(), public.start_or_resume_exam(uuid),
  public.get_exam_questions(uuid), public.save_exam_draft(uuid, jsonb, integer),
  public.submit_exam(uuid, jsonb), public.finalize_expired_exam_sessions(uuid, integer)
  to authenticated;
