-- Deleting a single question permanently deletes its graded per-question detail,
-- while aggregate historical grades remain immutable.
create or replace function public.prune_question_attempt_details() returns trigger language plpgsql set search_path='' as $$ begin
 if exists(select 1 from public.attempt_answers aa join public.exam_attempts a on a.id=aa.attempt_id where aa.question_id=old.id and a.status='needs_review') then raise exception 'grade pending attempts before removing this question'; end if;
 delete from public.attempt_answers where question_id=old.id;
 return old;
end $$;
create trigger before_question_delete before delete on public.questions for each row execute function public.prune_question_attempt_details();
-- Prevent editing already-graded submissions from the browser; all attempt writes via trusted RPC.
revoke insert,update,delete on public.exam_attempts from anon,authenticated;
revoke insert,update,delete on public.attempt_answers from anon,authenticated;
