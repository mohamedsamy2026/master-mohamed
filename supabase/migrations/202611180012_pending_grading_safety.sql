-- Do not allow an administrator to delete an essay question while it still
-- has student submissions waiting for manual grading. This prevents losing
-- the question's score limit and the answer needed by grade_essays().
-- After grading, the question and its detailed answers can be removed while
-- exam_attempts keeps the historical result summary.
create or replace function public.protect_pending_essay_question()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.type = 'essay' and exists (
    select 1 from public.attempt_answers aa
    join public.exam_attempts a on a.id = aa.attempt_id
    where aa.question_id = old.id and a.status = 'needs_review'
  ) then
    raise exception 'Grade pending essay submissions before deleting this question';
  end if;
  return old;
end $$;

create trigger guard_pending_essay_question
before delete on public.questions
for each row execute function public.protect_pending_essay_question();

revoke all on function public.protect_pending_essay_question()
from public, anon, authenticated;
