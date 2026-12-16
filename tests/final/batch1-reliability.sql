\set ON_ERROR_STOP on
begin;
do $$ begin if current_database() !~ '^alghazi_dev_[a-z0-9_]+$' then raise exception 'disposable fixture database required'; end if; end $$;
create function public.batch_fixture_assert(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'assertion failed: %',label; end if; end $$;

insert into public.exam_sessions(exam_id,student_id,started_at,deadline_at,draft_answers) values
 ('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',now()-interval '40 minutes',now()-interval '1 minute',
  '{"50000000-0000-0000-0000-000000000001":true}'),
 ('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',now()-interval '40 minutes',now()-interval '1 minute','{}');
insert into public.enrollments(student_id,course_id,plan_key,ends_at) values
 ('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','monthly',now()+interval '1 day');
insert into public.questions(id,exam_id,type,body,score) values
 ('50000000-0000-0000-0000-000000000021','40000000-0000-0000-0000-000000000002','essay','Write a response',3);

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$ begin
  begin
    perform public.submit_exam('40000000-0000-0000-0000-000000000001','{"50000000-0000-0000-0000-000000000001":true}');
    raise exception 'blank finalization created a score';
  exception when invalid_parameter_value then
    if sqlerrm<>'exam expired without saved answers' then raise; end if;
  end;
  begin
    perform public.finalize_expired_exam_sessions('40000000-0000-0000-0000-000000000001',20);
    raise exception 'student finalized expired exams';
  exception when insufficient_privilege then null; end;
  begin
    perform public.start_admin_bulk_cleanup('results',gen_random_uuid());
    raise exception 'student opened cleanup';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  begin
    insert into auth.users(id,email,raw_user_meta_data) values
      ('10000000-0000-0000-0000-000000000077','invalid-contact@example.invalid',
       '{"name":"اسم١٢","phone":"01000000888","guardian_phone":"01100000888"}');
    raise exception 'invalid signup accepted';
  exception when invalid_parameter_value then null; end;
  begin
    insert into auth.users(id,email,raw_user_meta_data) values
      ('10000000-0000-0000-0000-000000000077','invalid-contact@example.invalid',
       '{"name":"محمد أحمد","phone":"01000000888","guardian_phone":"01000000888"}');
    raise exception 'same guardian phone accepted';
  exception when invalid_parameter_value then null; end;
end $$;
insert into auth.users(id,email,raw_user_meta_data) values
 ('10000000-0000-0000-0000-000000000077','valid-contact@example.invalid',
  '{"name":"محمد أحمد","phone":"01000000888","guardian_phone":"01100000888"}');
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
select public.start_or_resume_exam('40000000-0000-0000-0000-000000000002');
do $$ begin
  begin
    perform public.save_exam_draft('40000000-0000-0000-0000-000000000002',
      jsonb_build_object('50000000-0000-0000-0000-000000000021',repeat('س',4001)),0);
    raise exception 'long essay accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.save_exam_draft('40000000-0000-0000-0000-000000000002',
      jsonb_build_object('50000000-0000-0000-0000-000000000021',repeat('س',200000)),0);
    raise exception 'large draft accepted';
  exception when invalid_parameter_value then null; end;
  begin
    update public.profiles set guardian_phone='invalid' where id=auth.uid();
    raise exception 'invalid guardian phone accepted';
  exception when invalid_parameter_value then null; end;
end $$;
select public.batch_fixture_assert(public.save_exam_draft('40000000-0000-0000-0000-000000000002',
  jsonb_build_object('50000000-0000-0000-0000-000000000021',repeat('س',4000)),0)=1,'valid essay succeeds after failed writes');
select public.create_book_request_with_sender_phone('30000000-0000-0000-0000-000000000001','durable-ref','fixture','01000000002');

select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000099',true);
select public.batch_fixture_assert(public.expired_exam_session_counts('40000000-0000-0000-0000-000000000001')='{"withAnswers":1,"empty":1}'::jsonb,'expired draft counts');
select public.batch_fixture_assert(public.finalize_expired_exam_sessions('40000000-0000-0000-0000-000000000001',20)=2,'finalized saved draft and closed empty session without a score');
select public.batch_fixture_assert(public.finalize_expired_exam_sessions('40000000-0000-0000-0000-000000000001',20)=0,'retry did not finalize twice');
select public.batch_fixture_assert((select count(*)=1 and max(score)=2 from public.exam_attempts
 where historical_exam_id='40000000-0000-0000-0000-000000000001'),'only the saved attempt was graded');
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
select public.batch_fixture_assert((public.start_or_resume_exam('40000000-0000-0000-0000-000000000001')->>'status')='closed_empty',
  'an expired empty session cannot reopen even when the exam remains generally available');
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000099',true);
select public.approve_book_request((select id from public.book_purchase_requests where transaction_id='durable-ref'));
select public.start_admin_bulk_cleanup('books','80000000-0000-0000-0000-000000000001');
select public.start_admin_bulk_cleanup('results','80000000-0000-0000-0000-000000000002');

select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
select public.create_book_request_with_sender_phone('30000000-0000-0000-0000-000000000001','new-after-confirm','fixture','01000000001');
select public.start_or_resume_exam('40000000-0000-0000-0000-000000000003');
select public.submit_exam('40000000-0000-0000-0000-000000000003','{"50000000-0000-0000-0000-000000000003":true}');
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000099',true);
select public.batch_fixture_assert((public.step_admin_bulk_cleanup('80000000-0000-0000-0000-000000000001')->>'removed')::int=1,'books only delete captured rows');
select public.batch_fixture_assert((public.start_admin_bulk_cleanup('books','80000000-0000-0000-0000-000000000001')->>'done')::boolean,'lost response recovers completed job');
select public.batch_fixture_assert((public.step_admin_bulk_cleanup('80000000-0000-0000-0000-000000000002')->>'removed')::int=1,'results only delete captured rows');
select public.batch_fixture_assert(exists(select 1 from public.book_purchase_requests where transaction_id='new-after-confirm'),'new payment survives');
select public.batch_fixture_assert(exists(select 1 from public.exam_attempts where historical_exam_id='40000000-0000-0000-0000-000000000003'),'new exam result survives');
select public.reject_book_request((select id from public.book_purchase_requests where transaction_id='new-after-confirm'));

reset role;
delete from auth.users where id='10000000-0000-0000-0000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
do $$ begin
  begin
    perform public.create_subscription_request_with_sender_phone('20000000-0000-0000-0000-000000000001',
      'monthly','durable-ref','fixture','01000000001');
    raise exception 'approved deleted reference reused in another table';
  exception when unique_violation then null; end;
end $$;
select public.create_subscription_request_with_sender_phone('20000000-0000-0000-0000-000000000001',
  'monthly','new-after-confirm','fixture','01000000001');

reset role;
insert into public.lesson_access(student_id,course_id,lesson_id) values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001');
update public.exams set unit_id='21000000-0000-0000-0000-000000000001' where id='40000000-0000-0000-0000-000000000003';
create function public.fixture_fail_lesson_delete() returns trigger language plpgsql as $$
begin raise exception 'synthetic deletion failure' using errcode='23514'; end $$;
create trigger fixture_lesson_delete before delete on public.lessons for each row execute function public.fixture_fail_lesson_delete();
do $$ begin
  begin
    delete from public.units where id='21000000-0000-0000-0000-000000000001';
    raise exception 'unit deletion unexpectedly succeeded';
  exception when check_violation then null; end;
end $$;
select public.batch_fixture_assert(exists(select 1 from public.lesson_access) and exists(select 1 from public.exams where unit_id is not null),'failed unit deletion preserved permissions and exams');
drop trigger fixture_lesson_delete on public.lessons;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000099',true);
delete from public.units where id='21000000-0000-0000-0000-000000000001';
select public.batch_fixture_assert(not exists(select from public.lesson_access) and not exists(select 1 from public.exams where unit_id is not null),'unit deletion atomically cascaded permissions and detached exams');
rollback;
