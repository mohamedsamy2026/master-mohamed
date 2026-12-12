-- Atomic admin question import/update. Correct answers never leave the admin-only table.
create or replace function public.save_questions(p_exam_id uuid,p_rows jsonb)
returns setof uuid language plpgsql security definer set search_path='' as $$
declare item jsonb; qid uuid; qtype text; vscore numeric; vposition int;
begin
 if not public.is_admin() then raise exception 'admin required'; end if;
 if not exists(select 1 from public.exams where id=p_exam_id) then raise exception 'exam missing'; end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>200 or jsonb_array_length(p_rows)=0 then raise exception 'provide 1-200 questions'; end if;
 for item in select value from jsonb_array_elements(p_rows) loop
  qtype:=item->>'type';vscore:=coalesce((item->>'score')::numeric,1);vposition:=coalesce((item->>'order')::integer,0);
  if qtype not in ('multiple-choice','true-false','essay') or vscore<0 or vscore>1000 or length(coalesce(item->>'question',''))=0 then raise exception 'invalid question'; end if;
  if item ? 'id' and nullif(item->>'id','') is not null then
   qid:=(item->>'id')::uuid;
   update public.questions set type=qtype,body=item->>'question',options=item->'options',score=vscore,position=vposition where id=qid and exam_id=p_exam_id;
   if not found then raise exception 'question not in exam'; end if;
  else
   insert into public.questions(exam_id,type,body,options,score,position) values(p_exam_id,qtype,item->>'question',item->'options',vscore,vposition) returning id into qid;
  end if;
  if qtype='essay' then delete from public.question_answers where question_id=qid;
  elsif item ? 'correctAnswer' then
   insert into public.question_answers(question_id,correct_answer) values(qid,item->'correctAnswer') on conflict(question_id) do update set correct_answer=excluded.correct_answer;
  else raise exception 'correct answer required'; end if;
  return next qid;
 end loop;
end $$;
revoke all on function public.save_questions(uuid,jsonb) from public,anon;
grant execute on function public.save_questions(uuid,jsonb) to authenticated;
-- Prevent students from passing privileged JSON claims to update role; baseline RLS already restricts admin data.
-- Keep a small permanent historical grade snapshot but don't retain per-answer details after exam deletion.
-- Server-side phone login anti-abuse counter; never exposed to browser roles.
create table if not exists public.phone_login_limits (
 key_hash text primary key, attempt_count integer not null default 0,
 window_started_at timestamptz not null default now()
);
alter table public.phone_login_limits enable row level security;
revoke all on public.phone_login_limits from anon, authenticated;
