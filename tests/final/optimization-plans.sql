\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() !~ '^alghazi_dev_[a-z0-9_]+$' then raise exception 'disposable database required'; end if;
end $$;
create temporary table perf_fixture as
  select i,md5('perf-attempt-'||i)::uuid as attempt,md5('perf-question-'||(i%250))::uuid as question
  from generate_series(1,30000) i;
insert into public.questions(id,exam_id,type,body,score,position)
select md5('perf-question-'||i)::uuid,'40000000-0000-0000-0000-000000000003','essay','Synthetic perf question',2,i
from generate_series(0,249) i;
insert into public.exam_attempts(id,historical_exam_id,exam_title,student_id,status,submitted_at)
select attempt,md5('historical-'||i)::uuid,'Synthetic history','10000000-0000-0000-0000-000000000001',
  case when i%50=0 then 'needs_review' else 'graded' end,now()-make_interval(mins=>i)
from perf_fixture;
insert into public.attempt_answers(attempt_id,question_id,historical_question_id,answer)
select attempt,question,question,'true'::jsonb from perf_fixture;
analyze public.attempt_answers;
analyze public.exam_attempts;

-- Measure the same predicate/dataset with and without the supporting FK index.
drop index if exists public.idx_attempt_answers_question_id;
select 'PLAN: question references before';
explain(analyze,buffers) select attempt_id from public.attempt_answers where question_id=md5('perf-question-17')::uuid;
savepoint without_index;
select 'PLAN: 1000 answer writes without question index';
explain(analyze,buffers) insert into public.attempt_answers(attempt_id,question_id,historical_question_id,answer)
select attempt,md5('perf-question-'||((i+1)%250))::uuid,md5('perf-question-'||((i+1)%250))::uuid,'true'
from perf_fixture where i<=1000;
rollback to without_index;
create index idx_attempt_answers_question_id on public.attempt_answers(question_id) where question_id is not null;
analyze public.attempt_answers;
select 'PLAN: question references indexed';
explain(analyze,buffers) select attempt_id from public.attempt_answers where question_id=md5('perf-question-17')::uuid;
select 'INDEX_BYTES: '||pg_relation_size('public.idx_attempt_answers_question_id');
savepoint with_index;
select 'PLAN: 1000 answer writes with question index';
explain(analyze,buffers) insert into public.attempt_answers(attempt_id,question_id,historical_question_id,answer)
select attempt,md5('perf-question-'||((i+1)%250))::uuid,md5('perf-question-'||((i+1)%250))::uuid,'true'
from perf_fixture where i<=1000;
rollback to with_index;
select 'PLAN: combined results summary';
explain(analyze,buffers) select count(*),count(*) filter(where status='needs_review'),
 count(*) filter(where status='graded'),count(*) filter(where submitted_at>=current_date)
 from public.exam_attempts;
select 'PLAN: existing exact counters individually';
explain(analyze,buffers) select count(*) from public.exam_attempts;
explain(analyze,buffers) select count(*) from public.exam_attempts where status='needs_review';
explain(analyze,buffers) select count(*) from public.exam_attempts where status='graded';
explain(analyze,buffers) select count(*) from public.exam_attempts where submitted_at>=current_date;
rollback;
