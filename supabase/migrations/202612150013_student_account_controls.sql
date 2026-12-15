begin;
set local lock_timeout = '5s';

alter table public.profiles add column suspended_until timestamptz;

-- Supabase Auth owns the ban. Its update and the profile projection commit together.
update public.profiles p set suspended_until = u.banned_until
from auth.users u where p.id = u.id and p.role = 'student' and u.banned_until > now();

create function public.sync_student_auth_ban() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.banned_until is not distinct from old.banned_until then return new; end if;
  if new.banned_until > now() and exists (select from public.profiles where id=new.id and role='admin') then
    raise exception 'admin account cannot be suspended' using errcode='42501';
  end if;
  update public.profiles set suspended_until=new.banned_until where id=new.id and role='student';
  return new;
end $$;
revoke all on function public.sync_student_auth_ban() from public, anon, authenticated, service_role;
create trigger sync_student_auth_ban after update of banned_until on auth.users
for each row execute function public.sync_student_auth_ban();

create function public.guard_student_suspension() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.suspended_until is distinct from old.suspended_until and current_user not in ('postgres','supabase_admin') then
    raise exception 'protected account status' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_student_suspension() from public, anon, authenticated, service_role;
create trigger guard_student_suspension before update of suspended_until on public.profiles
for each row execute function public.guard_student_suspension();

create function public.account_can_use_protected_resources() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id=(select auth.uid())
    and (p.role='admin' or p.suspended_until is null or p.suspended_until<=now()));
$$;
revoke all on function public.account_can_use_protected_resources() from public, anon, authenticated;
grant execute on function public.account_can_use_protected_resources() to authenticated;

-- Keep the student's own profile readable so an older session can display the suspension.
create policy active_profile_write on public.profiles as restrictive for update to authenticated
  using ((select public.account_can_use_protected_resources()))
  with check ((select public.account_can_use_protected_resources()));
do $$
declare v_table text;
begin
  foreach v_table in array array['enrollments','lesson_access','lesson_media','exams','exam_sessions',
    'questions','question_answers','exam_attempts','attempt_answers','subscription_requests',
    'book_purchase_requests','book_purchases']
  loop
    execute format('create policy active_account on public.%I as restrictive for all to authenticated using ((select public.account_can_use_protected_resources())) with check ((select public.account_can_use_protected_resources()))',v_table);
  end loop;
end $$;

create or replace function public.is_enrolled(p_course uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select public.account_can_use_protected_resources() and exists(select from public.enrollments
    where student_id=(select auth.uid()) and course_id=p_course and status='active' and ends_at>now());
$$;

create or replace function public.can_access_lesson(p_lesson uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select public.account_can_use_protected_resources() and (public.is_admin() or
    exists(select from public.lessons l join public.units u on u.id=l.unit_id where l.id=p_lesson
      and (public.is_enrolled(u.course_id) or exists(select from public.lesson_access a
        where a.lesson_id=l.id and a.student_id=(select auth.uid())))));
$$;

create table public.admin_access_events (
  id uuid primary key default gen_random_uuid(),
  action text not null check (action in ('book_granted','book_revoked','course_granted')),
  actor_id uuid not null,
  student_id uuid not null,
  resource_id uuid not null,
  created_at timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb
);
alter table public.admin_access_events enable row level security;
revoke all on table public.admin_access_events from public, anon, authenticated, service_role;
grant select on table public.admin_access_events to authenticated;
create policy admin_access_events_read on public.admin_access_events for select to authenticated
  using ((select public.is_admin()));

-- Existing student-facing SECURITY DEFINER paths must check live state explicitly.
create or replace function public.create_subscription_request(p_course_id uuid,p_plan_key text,p_transaction_id text,p_payment_method_id text) returns uuid
language plpgsql security definer set search_path='' as $$ declare v_price numeric; v_title text; v_id uuid; begin
  if not public.account_can_use_protected_resources() then raise exception 'account suspended or unavailable' using errcode='42501'; end if;
 if auth.uid() is null then raise exception 'login required'; end if;
 select cp.price,c.title into v_price,v_title from public.course_plans cp join public.courses c on c.id=cp.course_id where cp.course_id=p_course_id and cp.plan_key=p_plan_key and c.published;
 if v_price is null then raise exception 'invalid course plan'; end if;
 if not exists(select 1 from public.payment_methods where id=p_payment_method_id and is_active) then raise exception 'invalid payment method'; end if;
 insert into public.subscription_requests(student_id,course_id,course_title,plan_key,amount,transaction_id,payment_method_id)
 values(auth.uid(),p_course_id,v_title,p_plan_key,v_price,p_transaction_id,p_payment_method_id) returning id into v_id;
 return v_id;
end $$;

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

create or replace function public.save_exam_draft(p_exam_id uuid, p_answers jsonb, p_revision integer)
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  v_student uuid := auth.uid();
  v_received_at timestamptz := statement_timestamp();
  v_exam public.exams%rowtype;
  v_revision integer;
  v_deadline timestamptz;
  v_saved jsonb;
begin
  if not public.account_can_use_protected_resources() then raise exception 'account suspended or unavailable' using errcode='42501'; end if;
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

create or replace function public.submit_exam(p_exam_id uuid, p_answers jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_student uuid := auth.uid();
  v_exam public.exams%rowtype;
  v_attempt uuid;
begin
  if not public.account_can_use_protected_resources() then raise exception 'account suspended or unavailable' using errcode='42501'; end if;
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

create or replace function public.student_lesson_context(p_course_id uuid, p_lesson_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_enrolled boolean;
  v_granted boolean;
  v_media jsonb;
begin
  if not public.account_can_use_protected_resources() then raise exception 'account suspended or unavailable' using errcode='42501'; end if;
  if v_uid is null then raise exception 'login required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.lessons l
    join public.units u on u.id = l.unit_id
    join public.courses c on c.id = u.course_id
    where l.id = p_lesson_id and c.id = p_course_id and c.published
  ) then
    return jsonb_build_object('enrolled', false, 'granted', false, 'media', null);
  end if;

  v_enrolled := public.is_enrolled(p_course_id);
  v_granted := exists (select 1 from public.lesson_access
    where student_id = v_uid and course_id = p_course_id and lesson_id = p_lesson_id);
  if v_enrolled or v_granted then
    select jsonb_build_object('videoUrl',video_url, 'materialUrl',material_url, 'materialTitle',material_title)
    into v_media from public.lesson_media where lesson_id = p_lesson_id;
  end if;
  return jsonb_build_object('enrolled',v_enrolled, 'granted',v_granted, 'media',v_media);
end $$;

create or replace function public.edge_request_gate(p_actor uuid, p_operation text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_role text;
  v_suspended_until timestamptz;
  v_capacity numeric;
  v_rate numeric;
  v_now timestamptz := clock_timestamp();
  v_granted numeric;
begin
  select role, suspended_until into v_role, v_suspended_until from public.profiles where id = p_actor;
  if v_role='student' and v_suspended_until>now() then
    return jsonb_build_object('status',403);
  end if;
  case p_operation
    when 'chat-list' then v_capacity := 10; v_rate := 0.75;
    when 'chat-image' then v_capacity := 24; v_rate := 0.5;
    when 'chat-send' then v_capacity := 2; v_rate := 0.5;
    when 'chat-admin' then v_capacity := 4; v_rate := 0.1;
    when 'media-admin' then v_capacity := 12; v_rate := 0.2;
    when 'media-delete' then v_capacity := 12; v_rate := 0.2;
    when 'student-cleanup' then v_capacity := 8; v_rate := 0.5;
    when 'storage-usage' then v_capacity := 3; v_rate := 0.05;
    when 'student-account-status' then v_capacity := 4; v_rate := 0.15;
    else raise exception 'unknown operation';
  end case;
  if v_role is distinct from (case when p_operation in ('chat-list','chat-image','chat-send')
                                  then 'student' else 'admin' end) then
    return jsonb_build_object('status',403);
  end if;
  if p_operation in ('chat-list','chat-image','chat-send') and exists (
    select 1 from public.student_cleanup_items where student_id=p_actor and done_at is null
  ) then return jsonb_build_object('status',403); end if;
  insert into public.edge_request_buckets as b(actor_id,operation,tokens,updated_at)
  values(p_actor,p_operation,v_capacity-1,v_now)
  on conflict (actor_id,operation) do update
  set tokens = least(v_capacity, b.tokens + greatest(0,extract(epoch from (v_now-b.updated_at)))*v_rate)-1,
      updated_at = greatest(b.updated_at,v_now)
  where least(v_capacity, b.tokens + greatest(0,extract(epoch from (v_now-b.updated_at)))*v_rate) >= 1
  returning tokens into v_granted;
  return jsonb_build_object('status',case when v_granted is null then 429 else 200 end);
end $$;

notify pgrst, 'reload schema';
commit;
