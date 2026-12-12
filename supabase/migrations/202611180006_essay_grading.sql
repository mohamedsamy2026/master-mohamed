-- Save partial essay grades safely; finalize only when every essay has an awarded score.
create or replace function public.save_essay_marks(p_attempt_id uuid,p_marks jsonb) returns text
language plpgsql security definer set search_path='' as $$
declare v_attempt public.exam_attempts%rowtype; v_key text; v_question public.questions%rowtype; v_mark numeric; v_expected int; v_completed int; v_sum numeric;
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 if jsonb_typeof(p_marks)<>'object' then raise exception 'invalid marks';end if;
 select * into v_attempt from public.exam_attempts where id=p_attempt_id for update;
 if not found or v_attempt.status<>'needs_review' then raise exception 'attempt not awaiting review';end if;
 for v_key in select jsonb_object_keys(p_marks) loop
  select q.* into v_question from public.questions q join public.attempt_answers aa on aa.question_id=q.id where aa.attempt_id=p_attempt_id and aa.historical_question_id::text=v_key and q.type='essay';
  if not found then raise exception 'invalid essay id';end if;
  if jsonb_typeof(p_marks->v_key)<>'number' then raise exception 'invalid score';end if;
  v_mark=(p_marks->>v_key)::numeric;
  if v_mark<0 or v_mark>v_question.score then raise exception 'score out of bounds';end if;
  update public.attempt_answers set awarded_score=v_mark where attempt_id=p_attempt_id and historical_question_id=v_key::uuid;
 end loop;
 select count(*) filter (where q.type='essay'),count(*) filter (where q.type='essay' and aa.awarded_score is not null),coalesce(sum(aa.awarded_score),0)
 into v_expected,v_completed,v_sum from public.attempt_answers aa join public.questions q on q.id=aa.question_id where aa.attempt_id=p_attempt_id;
 update public.exam_attempts set score=coalesce(v_sum,0),status=case when v_expected=v_completed then 'graded' else 'needs_review' end,graded_at=case when v_expected=v_completed then now() else null end where id=p_attempt_id;
 return case when v_expected=v_completed then 'graded' else 'needs_review' end;
end $$;
revoke all on function public.save_essay_marks(uuid,jsonb) from public,anon;
grant execute on function public.save_essay_marks(uuid,jsonb) to authenticated;
-- Cached admin-only usage snapshots; avoid repeated provider API calls.
create table if not exists public.storage_usage_cache (
 cache_key text primary key, payload jsonb not null,
 checked_at timestamptz not null default now()
);
alter table public.storage_usage_cache enable row level security;
revoke all on public.storage_usage_cache from anon,authenticated;
