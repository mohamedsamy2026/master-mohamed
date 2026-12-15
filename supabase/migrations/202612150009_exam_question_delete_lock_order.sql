-- Lock the exam before deleting any of its questions. The existing guards
-- still protect active sessions, pending essays and historical aggregates.
create function public.delete_exam_questions(p_exam_id uuid, p_question_id uuid)
returns integer language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_deleted integer;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  perform 1 from public.exams e where e.id = p_exam_id for update;
  if not found then return 0; end if;

  delete from public.questions q
  where q.exam_id = p_exam_id and (p_question_id is null or q.id = p_question_id);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.delete_exam_questions(uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_exam_questions(uuid, uuid) to authenticated;

create or replace function public.guard_exam_question_content() returns trigger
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

  if v_allow_prune then
    -- Old clients can still issue DELETE directly. Their row trigger already
    -- holds the question lock, so waiting for the exam would invert lock order.
    -- RPC and cascading exam deletes already own the exam lock.
    begin
      perform 1 from public.exams e where e.id = v_exam_id for update nowait;
    exception when lock_not_available then
      raise exception 'exam questions locked' using errcode = '55P03';
    end;
  else
    perform 1 from public.exams e where e.id = v_exam_id for update;
  end if;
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
