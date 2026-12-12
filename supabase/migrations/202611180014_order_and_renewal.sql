-- Keep historical positions predictable: previously imported questions could all have position 0.
with ranked as (
  select id, row_number() over (partition by exam_id order by position, id)::integer as new_position
  from public.questions
)
update public.questions q
set position = ranked.new_position
from ranked
where q.id = ranked.id and q.position is distinct from ranked.new_position;

-- Allocate monotonically increasing positions for new questions within one exam.
-- Lock the parent exam so concurrent imports cannot allocate the same position.
create or replace function public.save_questions(p_exam_id uuid, p_rows jsonb)
returns setof uuid language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  qid uuid;
  qtype text;
  vscore numeric;
  vposition integer;
  v_next integer;
begin
  if not public.is_admin() then raise exception 'admin required'; end if;
  perform 1 from public.exams where id = p_exam_id for update;
  if not found then raise exception 'exam missing'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array'
     or jsonb_array_length(p_rows) > 200
     or jsonb_array_length(p_rows) = 0 then
    raise exception 'provide 1-200 questions';
  end if;

  select coalesce(max(position), 0) + 1 into v_next
  from public.questions where exam_id = p_exam_id;

  for item in select value from jsonb_array_elements(p_rows) loop
    qtype := item->>'type';
    vscore := coalesce((item->>'score')::numeric, 1);
    if qtype is null or qtype not in ('multiple-choice', 'true-false', 'essay')
       or vscore < 0 or vscore > 1000
       or length(btrim(coalesce(item->>'question', ''))) = 0 then
      raise exception 'invalid question';
    end if;

    if item ? 'id' and nullif(item->>'id', '') is not null then
      qid := (item->>'id')::uuid;
      select position into vposition from public.questions
      where id = qid and exam_id = p_exam_id for update;
      if not found then raise exception 'question not in exam'; end if;
      if item ? 'order' and item->>'order' is not null then
        vposition := (item->>'order')::integer;
      end if;
      update public.questions
      set type = qtype, body = item->>'question', options = item->'options',
          score = vscore, position = vposition
      where id = qid;
    else
      if item ? 'order' and item->>'order' is not null then
        vposition := (item->>'order')::integer;
        v_next := greatest(v_next, vposition + 1);
      else
        vposition := v_next;
        v_next := v_next + 1;
      end if;
      insert into public.questions(exam_id, type, body, options, score, position)
      values (p_exam_id, qtype, item->>'question', item->'options', vscore, vposition)
      returning id into qid;
    end if;

    if qtype = 'essay' then
      delete from public.question_answers where question_id = qid;
    elsif item ? 'correctAnswer' and item->'correctAnswer' is not null
          and jsonb_typeof(item->'correctAnswer') <> 'null' then
      insert into public.question_answers(question_id, correct_answer)
      values (qid, item->'correctAnswer')
      on conflict (question_id) do update set correct_answer = excluded.correct_answer;
    else
      raise exception 'correct answer required';
    end if;
    return next qid;
  end loop;
end $$;

revoke all on function public.save_questions(uuid, jsonb) from public, anon;
grant execute on function public.save_questions(uuid, jsonb) to authenticated;

-- Renew an active course enrollment without throwing away its remaining paid time.
create or replace function public.approve_subscription_request(p_request_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_request public.subscription_requests%rowtype;
  v_enrollment public.enrollments%rowtype;
  v_id uuid;
  v_duration interval;
begin
  if not public.is_admin() then raise exception 'admin required'; end if;
  select * into v_request from public.subscription_requests
  where id = p_request_id for update;
  if not found or v_request.status <> 'pending' or v_request.course_id is null then
    raise exception 'request unavailable';
  end if;

  v_duration := case when v_request.plan_key = 'monthly'
                     then interval '1 month' else interval '4 months' end;

  select * into v_enrollment from public.enrollments
  where student_id = v_request.student_id and course_id = v_request.course_id
    and status = 'active' for update;
  if found then
    update public.enrollments
    set ends_at = greatest(v_enrollment.ends_at, now()) + v_duration,
        plan_key = v_request.plan_key, source_request_id = v_request.id,
        ended_at = null
    where id = v_enrollment.id returning id into v_id;
  else
    insert into public.enrollments(student_id, course_id, plan_key, ends_at, source_request_id)
    values (v_request.student_id, v_request.course_id, v_request.plan_key,
            now() + v_duration, v_request.id)
    returning id into v_id;
  end if;

  update public.subscription_requests
  set status = 'approved', reviewed_at = now()
  where id = p_request_id;
  return v_id;
end $$;

revoke all on function public.approve_subscription_request(uuid) from public, anon;
grant execute on function public.approve_subscription_request(uuid) to authenticated;

-- A second pending order, or buying an already owned book, must be rejected server-side.
create unique index if not exists one_pending_book_request
  on public.book_purchase_requests(student_id, book_id)
  where status = 'pending' and book_id is not null;

create or replace function public.create_book_request(
  p_book_id uuid, p_transaction_id text, p_payment_method_id text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_price numeric; v_title text; v_id uuid;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  select price, title into v_price, v_title from public.books
  where id = p_book_id and availability = 'available';
  if v_price is null then raise exception 'invalid book'; end if;
  if exists (select 1 from public.book_purchases
             where student_id = auth.uid() and historical_book_id = p_book_id) then
    raise exception 'book already owned';
  end if;
  if not exists (select 1 from public.payment_methods
                 where id = p_payment_method_id and is_active) then
    raise exception 'invalid payment method';
  end if;
  insert into public.book_purchase_requests
    (student_id, book_id, book_title, amount, transaction_id, payment_method_id)
  values (auth.uid(), p_book_id, v_title, v_price, p_transaction_id, p_payment_method_id)
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.create_book_request(uuid, text, text) from public, anon;
grant execute on function public.create_book_request(uuid, text, text) to authenticated;
