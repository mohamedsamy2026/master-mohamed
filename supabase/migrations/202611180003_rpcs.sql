-- Client-facing atomic workflows. Explicit auth checks are mandatory for SECURITY DEFINER routines.
create or replace function public.get_lesson_media(p_lesson_id uuid) returns table(video_url text,material_url text,material_title text)
language plpgsql stable security definer set search_path='' as $$ begin
 if auth.uid() is null or not public.can_access_lesson(p_lesson_id) then raise exception 'access denied'; end if;
 return query select m.video_url,m.material_url,m.material_title from public.lesson_media m where m.lesson_id=p_lesson_id;
end $$;
create or replace function public.get_exam_questions(p_exam_id uuid) returns table(id uuid,"position" integer,type text,body text,options jsonb,score numeric)
language plpgsql stable security definer set search_path='' as $$ declare v_course uuid; begin
 select e.course_id into v_course from public.exams e where e.id=p_exam_id and e.published and (e.starts_at is null or e.starts_at<=now()) and (e.ends_at is null or e.ends_at>now());
 if v_course is null or not public.is_enrolled(v_course) or exists(select 1 from public.exam_attempts where historical_exam_id=p_exam_id and student_id=auth.uid()) then raise exception 'exam unavailable'; end if;
 return query select q.id,q.position,q.type,q.body,q.options,q.score from public.questions q where q.exam_id=p_exam_id order by q.position;
end $$;
create or replace function public.create_subscription_request(p_course_id uuid,p_plan_key text,p_transaction_id text,p_payment_method_id text) returns uuid
language plpgsql security definer set search_path='' as $$ declare v_price numeric; v_title text; v_id uuid; begin
 if auth.uid() is null then raise exception 'login required'; end if;
 select cp.price,c.title into v_price,v_title from public.course_plans cp join public.courses c on c.id=cp.course_id where cp.course_id=p_course_id and cp.plan_key=p_plan_key and c.published;
 if v_price is null then raise exception 'invalid course plan'; end if;
 if not exists(select 1 from public.payment_methods where id=p_payment_method_id and is_active) then raise exception 'invalid payment method'; end if;
 insert into public.subscription_requests(student_id,course_id,course_title,plan_key,amount,transaction_id,payment_method_id)
 values(auth.uid(),p_course_id,v_title,p_plan_key,v_price,p_transaction_id,p_payment_method_id) returning id into v_id;
 return v_id;
end $$;
create or replace function public.create_book_request(p_book_id uuid,p_transaction_id text,p_payment_method_id text) returns uuid
language plpgsql security definer set search_path='' as $$ declare v_price numeric;v_title text;v_id uuid; begin
 if auth.uid() is null then raise exception 'login required'; end if;
 select price,title into v_price,v_title from public.books where id=p_book_id and availability='available';
 if v_price is null then raise exception 'invalid book'; end if;
 if not exists(select 1 from public.payment_methods where id=p_payment_method_id and is_active) then raise exception 'invalid payment method'; end if;
 insert into public.book_purchase_requests(student_id,book_id,book_title,amount,transaction_id,payment_method_id)
 values(auth.uid(),p_book_id,v_title,v_price,p_transaction_id,p_payment_method_id) returning id into v_id;
 return v_id;
end $$;
create or replace function public.approve_subscription_request(p_request_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$ declare v public.subscription_requests%rowtype; v_id uuid; begin
 if not public.is_admin() then raise exception 'admin required'; end if;
 select * into v from public.subscription_requests where id=p_request_id for update;
 if not found or v.status<>'pending' or v.course_id is null then raise exception 'request unavailable'; end if;
 update public.enrollments set status='ended',ended_at=now() where student_id=v.student_id and course_id=v.course_id and status='active';
 insert into public.enrollments(student_id,course_id,plan_key,ends_at,source_request_id) values(v.student_id,v.course_id,v.plan_key,now()+case when v.plan_key='monthly' then interval '1 month' else interval '4 months' end,v.id) returning id into v_id;
 update public.subscription_requests set status='approved',reviewed_at=now() where id=p_request_id;
 return v_id;
end $$;
create or replace function public.approve_book_request(p_request_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$ declare v public.book_purchase_requests%rowtype;v_id uuid;begin
 if not public.is_admin() then raise exception 'admin required'; end if;
 select * into v from public.book_purchase_requests where id=p_request_id for update;
 if not found or v.status<>'pending' or v.book_id is null then raise exception 'request unavailable'; end if;
 insert into public.book_purchases(student_id,book_id,historical_book_id,book_title,request_id) values(v.student_id,v.book_id,v.book_id,v.book_title,v.id)
 on conflict(student_id,historical_book_id) do update set purchased_at=excluded.purchased_at returning id into v_id;
 update public.book_purchase_requests set status='approved',reviewed_at=now() where id=v.id;
 return v_id;
end $$;
create or replace function public.reject_subscription_request(p_request_id uuid) returns void language plpgsql security definer set search_path='' as $$ begin
 if not public.is_admin() then raise exception 'admin required'; end if;
 update public.subscription_requests set status='rejected',reviewed_at=now() where id=p_request_id and status='pending';
 if not found then raise exception 'request unavailable'; end if;
end $$;
create or replace function public.reject_book_request(p_request_id uuid) returns void language plpgsql security definer set search_path='' as $$ begin
 if not public.is_admin() then raise exception 'admin required'; end if;
 update public.book_purchase_requests set status='rejected',reviewed_at=now() where id=p_request_id and status='pending';
 if not found then raise exception 'request unavailable'; end if;
end $$;
create or replace function public.grant_lesson_access(p_student_id uuid,p_lesson_ids uuid[]) returns integer language plpgsql security definer set search_path='' as $$ declare v_count integer;begin
 if not public.is_admin() then raise exception 'admin required'; end if;
 insert into public.lesson_access(student_id,lesson_id,course_id)
 select p_student_id,l.id,u.course_id from public.lessons l join public.units u on u.id=l.unit_id where l.id=any(p_lesson_ids)
 on conflict(student_id,lesson_id) do nothing;
 get diagnostics v_count=row_count; return v_count;
end $$;
create or replace function public.end_enrollment(p_enrollment_id uuid) returns void language plpgsql security definer set search_path='' as $$ begin if not public.is_admin() then raise exception 'admin required'; end if; update public.enrollments set status='ended',ended_at=now() where id=p_enrollment_id;end $$;
create or replace function public.extend_enrollment(p_enrollment_id uuid,p_days integer) returns void language plpgsql security definer set search_path='' as $$ begin if not public.is_admin() or p_days<1 or p_days>365 then raise exception 'not allowed'; end if; update public.enrollments set ends_at=greatest(ends_at,now())+make_interval(days=>p_days),status='active',ended_at=null where id=p_enrollment_id;end $$;
create or replace function public.submit_exam(p_exam_id uuid,p_answers jsonb) returns uuid
language plpgsql security definer set search_path='' as $$ declare v_exam public.exams%rowtype;v_q record;v_answer jsonb;v_expected jsonb;v_mark numeric;v_auto numeric:=0;v_auto_total numeric:=0;v_total numeric:=0;v_essay numeric:=0;v_correct int:=0;v_wrong int:=0;v_attempt uuid;begin
 if auth.uid() is null or jsonb_typeof(p_answers)<>'object' then raise exception 'invalid submission'; end if;
 select * into v_exam from public.exams where id=p_exam_id and published for update;
 if not found or (v_exam.starts_at is not null and now()<v_exam.starts_at) or (v_exam.ends_at is not null and now()>v_exam.ends_at) or not public.is_enrolled(v_exam.course_id) then raise exception 'exam unavailable';end if;
 if exists(select 1 from public.exam_attempts where historical_exam_id=p_exam_id and student_id=auth.uid()) then raise exception 'exam already submitted'; end if;
 for v_q in select q.*,qa.correct_answer from public.questions q left join public.question_answers qa on qa.question_id=q.id where q.exam_id=p_exam_id order by q.position loop
   v_total:=v_total+v_q.score; v_answer:=p_answers->(v_q.id::text);
   if v_q.type='essay' then v_essay:=v_essay+v_q.score;
   else
     v_auto_total:=v_auto_total+v_q.score;
     v_expected:=v_q.correct_answer;
     v_mark:=case when v_answer is not null and v_expected=v_answer then v_q.score else 0 end;
     v_auto:=v_auto+v_mark;
     if v_mark>0 then v_correct:=v_correct+1; else v_wrong:=v_wrong+1; end if;
   end if;
 end loop;
 if v_total=0 then raise exception 'empty exam'; end if;
 insert into public.exam_attempts(exam_id,historical_exam_id,exam_title,course_title,student_id,auto_score,auto_total,score,total,essay_total,correct_count,incorrect_count,status,graded_at)
 values(p_exam_id,p_exam_id,v_exam.title,(select title from public.courses where id=v_exam.course_id),auth.uid(),v_auto,v_auto_total,v_auto,v_total,v_essay,v_correct,v_wrong,case when v_essay>0 then 'needs_review' else 'graded' end,case when v_essay>0 then null else now() end) returning id into v_attempt;
 insert into public.attempt_answers(attempt_id,question_id,historical_question_id,answer,awarded_score)
 select v_attempt,q.id,q.id,p_answers->(q.id::text),case when q.type='essay' then null when p_answers->(q.id::text)=qa.correct_answer and p_answers ? (q.id::text) then q.score else 0 end
 from public.questions q left join public.question_answers qa on qa.question_id=q.id where q.exam_id=p_exam_id;
 return v_attempt;
end $$;
create or replace function public.grade_essays(p_attempt_id uuid,p_marks jsonb) returns numeric language plpgsql security definer set search_path='' as $$ declare v_attempt public.exam_attempts%rowtype;v_expected int;v_actual int;v_sum numeric;begin
 if not public.is_admin() then raise exception 'admin required';end if;
 select * into v_attempt from public.exam_attempts where id=p_attempt_id for update;
 if not found or v_attempt.status<>'needs_review' then raise exception 'attempt not awaiting review';end if;
 select count(*) into v_expected from public.attempt_answers aa join public.questions q on q.id=aa.question_id where aa.attempt_id=p_attempt_id and q.type='essay';
 select count(*) into v_actual from jsonb_object_keys(p_marks);
 if v_expected<>v_actual then raise exception 'provide one mark per essay';end if;
 if exists(select 1 from public.attempt_answers aa join public.questions q on q.id=aa.question_id where aa.attempt_id=p_attempt_id and q.type='essay' and (not (p_marks ? aa.historical_question_id::text) or jsonb_typeof(p_marks->(aa.historical_question_id::text))<>'number' or (p_marks->>(aa.historical_question_id::text))::numeric<0 or (p_marks->>(aa.historical_question_id::text))::numeric>q.score)) then raise exception 'invalid essay marks'; end if;
 update public.attempt_answers aa set awarded_score=(p_marks->>(aa.historical_question_id::text))::numeric from public.questions q where aa.attempt_id=p_attempt_id and aa.question_id=q.id and q.type='essay';
 select coalesce(sum(awarded_score),0) into v_sum from public.attempt_answers where attempt_id=p_attempt_id;
 update public.exam_attempts set score=v_sum,status='graded',graded_at=now() where id=p_attempt_id;
 return v_sum;
end $$;
-- Remove answer details for deleted source exams/questions, but retain historical summary.
create or replace function public.prune_exam_attempt_details() returns trigger language plpgsql set search_path='' as $$ begin
 delete from public.attempt_answers aa using public.exam_attempts a where aa.attempt_id=a.id and a.exam_id=old.id;
 return old;
end $$;
create trigger prune_before_exam_delete before delete on public.exams for each row execute function public.prune_exam_attempt_details();
-- Notifications queued atomically with new payment requests and essay submissions.
create or replace function public.queue_subscription_notice() returns trigger language plpgsql security definer set search_path='' as $$ begin insert into public.notification_outbox(event_type,entity_id,payload) values('subscription_request',new.id,jsonb_build_object('id',new.id,'student_id',new.student_id,'title',new.course_title,'amount',new.amount,'reference',new.reference_number)) on conflict do nothing;return new;end $$;
create trigger on_new_subscription_notice after insert on public.subscription_requests for each row execute function public.queue_subscription_notice();
create or replace function public.queue_book_notice() returns trigger language plpgsql security definer set search_path='' as $$ begin insert into public.notification_outbox(event_type,entity_id,payload) values('book_request',new.id,jsonb_build_object('id',new.id,'student_id',new.student_id,'title',new.book_title,'amount',new.amount,'reference',new.reference_number)) on conflict do nothing;return new;end $$;
create trigger on_new_book_notice after insert on public.book_purchase_requests for each row execute function public.queue_book_notice();
create or replace function public.queue_essay_notice() returns trigger language plpgsql security definer set search_path='' as $$ begin if new.status='needs_review' then insert into public.notification_outbox(event_type,entity_id,payload) values('essay_review',new.id,jsonb_build_object('id',new.id,'student_id',new.student_id,'title',new.exam_title)) on conflict do nothing;end if;return new;end $$;
create trigger on_new_essay_notice after insert on public.exam_attempts for each row execute function public.queue_essay_notice();
create or replace function public.database_bytes() returns bigint language plpgsql security definer set search_path='' as $$ begin if not public.is_admin() then raise exception 'admin required';end if;return pg_database_size(current_database());end $$;
-- Remove default public EXECUTE and explicitly allow authenticated callers only.
do $$ declare f record; begin for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('get_lesson_media','get_exam_questions','create_subscription_request','create_book_request','approve_subscription_request','approve_book_request','reject_subscription_request','reject_book_request','grant_lesson_access','end_enrollment','extend_enrollment','submit_exam','grade_essays','database_bytes') loop execute format('revoke all on function %s from public,anon',f.sig);execute format('grant execute on function %s to authenticated',f.sig);end loop;end $$;
