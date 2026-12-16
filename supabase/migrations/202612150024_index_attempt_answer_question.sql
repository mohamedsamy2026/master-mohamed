-- Supports question-specific deletes and the question foreign-key action.
create index if not exists idx_attempt_answers_question_id
  on public.attempt_answers(question_id) where question_id is not null;
