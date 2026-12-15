\set ON_ERROR_STOP on
begin;
do $$ begin if current_database() !~ '^alghazi_dev_[a-z0-9_]+$' then raise exception 'disposable fixture database required'; end if; end $$;
create function public.final_fixture_assert(condition boolean,label text) returns void language plpgsql as $$
begin if condition is distinct from true then raise exception 'assertion failed: %',label; end if; end $$;
insert into public.questions(id,exam_id,type,body,score) values
 ('50000000-0000-0000-0000-000000000011','40000000-0000-0000-0000-000000000002','essay','Synthetic essay',3);

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select public.final_fixture_assert(public.student_lesson_context('20000000-0000-0000-0000-000000000001',
 '22000000-0000-0000-0000-000000000001')->'media' <> 'null'::jsonb,'enrolled access');
select public.create_subscription_request_with_sender_phone('20000000-0000-0000-0000-000000000001','monthly','final-sub-new','fixture','01000000001');
select public.create_book_request_with_sender_phone('30000000-0000-0000-0000-000000000001','final-book-new','fixture','01000000002');
select public.final_fixture_assert((select amount=90 and sender_phone='01000000001' from public.subscription_requests where transaction_id='final-sub-new'),'subscription price and sender');
select public.final_fixture_assert((select amount=42 and sender_phone='01000000002' from public.book_purchase_requests where transaction_id='final-book-new'),'book price and sender');
do $$ begin
  begin
    if exists(select from public.question_answers) then raise exception 'student read answer keys'; end if;
  exception when insufficient_privilege then null; end;
  begin
    perform public.create_subscription_request_with_sender_phone('20000000-0000-0000-0000-000000000001','term','final-sub-other-plan','fixture','01000000001');
    raise exception 'duplicate pending order unexpectedly succeeded';
  exception when unique_violation then null; end;
  begin
    perform public.create_book_request_with_sender_phone('30000000-0000-0000-0000-000000000001','final-invalid-phone','fixture','invalid');
    raise exception 'invalid phone unexpectedly accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.approve_book_request((select id from public.book_purchase_requests where transaction_id='final-book-new'));
    raise exception 'student approved a payment';
  exception when raise_exception then
    if sqlerrm not in ('admin required','Forbidden') then raise; end if;
  end;
  begin
    perform public.claim_notification_jobs(1);
    raise exception 'student claimed private notices';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_lesson_access_summary();
    raise exception 'student saw administrative permissions';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_unread_counts();
    raise exception 'student read administrative badges';
  exception when insufficient_privilege then null; end;
end $$;

-- Contract used by the previous browser. Fetch opens a session and returns
-- the same answer-free projection. Retrying submission returns the same ID.
select public.final_fixture_assert((select count(*)=1 from public.get_exam_questions('40000000-0000-0000-0000-000000000001')),'legacy questions');
select set_config('fixture.legacy_result',public.submit_exam('40000000-0000-0000-0000-000000000001',
 '{"50000000-0000-0000-0000-000000000001":true}')::text,true);
select public.final_fixture_assert(public.submit_exam('40000000-0000-0000-0000-000000000001',
 '{"50000000-0000-0000-0000-000000000001":false}')::text=current_setting('fixture.legacy_result'),'idempotent submission');
-- A tab that loaded questions before the timing migration has no trusted
-- starting timestamp. The deployment plan needs an exam-free window.
do $$ begin
 begin
  perform public.submit_exam('40000000-0000-0000-0000-000000000002','{}');
  raise exception 'submission without a session unexpectedly succeeded';
 exception when raise_exception then if sqlerrm <> 'exam unavailable' then raise; end if; end;
end $$;
select set_config('fixture.deadline',public.start_or_resume_exam('40000000-0000-0000-0000-000000000002')->>'deadline_at',true);
select public.final_fixture_assert(public.start_or_resume_exam('40000000-0000-0000-0000-000000000002')->>'deadline_at'=current_setting('fixture.deadline'),'resuming keeps deadline');
select public.final_fixture_assert(public.save_exam_draft('40000000-0000-0000-0000-000000000002',
 '{"50000000-0000-0000-0000-000000000002":true,"50000000-0000-0000-0000-000000000011":"fixture essay"}',0)=1,'draft saved');

reset role;
update public.exam_sessions set deadline_at=clock_timestamp()-interval '1 second'
where exam_id='40000000-0000-0000-0000-000000000002';
set local role authenticated;
select public.final_fixture_assert(public.save_exam_draft('40000000-0000-0000-0000-000000000002',
 '{"50000000-0000-0000-0000-000000000002":false}',1)=-2,'late draft rejected');
select public.submit_exam('40000000-0000-0000-0000-000000000002','{"50000000-0000-0000-0000-000000000002":false}');
select public.final_fixture_assert((select score=2 and status='needs_review' from public.exam_attempts where historical_exam_id='40000000-0000-0000-0000-000000000002'),'late submission grades saved draft and retains essay');

select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
select public.final_fixture_assert(not exists(select from public.exam_attempts),'student cannot read another result');
select public.final_fixture_assert(not exists(select from public.subscription_requests where transaction_id='final-sub-new'),'student cannot read another request');
select public.final_fixture_assert(public.student_lesson_context('20000000-0000-0000-0000-000000000001',
 '22000000-0000-0000-0000-000000000001')->'media'='null'::jsonb,'non-enrolled gets no media');
select public.create_subscription_request('20000000-0000-0000-0000-000000000001','term','final-sub-old','fixture');
select public.create_book_request('30000000-0000-0000-0000-000000000001','final-book-old','fixture');
select public.final_fixture_assert((select sender_phone is null from public.subscription_requests where transaction_id='final-sub-old'),'legacy subscription remains usable');
select public.final_fixture_assert((select sender_phone is null from public.book_purchase_requests where transaction_id='final-book-old'),'legacy book remains usable');

select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000099',true);
select public.final_fixture_assert((select count(*)=2 from public.exam_attempts),'admin can view results');
select public.final_fixture_assert((public.admin_unread_counts()->>'needsGrading')::int=1,'pending essay included in combined badges');
select public.final_fixture_assert(public.save_essay_marks(
 (select id from public.exam_attempts where historical_exam_id='40000000-0000-0000-0000-000000000002'),
 '{"50000000-0000-0000-0000-000000000011":2}')='graded','admin completes essay grading');
select public.final_fixture_assert((public.admin_unread_counts('books')->>'needsGrading')::int=0,'graded essay cleared from combined badges');
select public.final_fixture_assert((select score=4 from public.exam_attempts where historical_exam_id='40000000-0000-0000-0000-000000000002'),'essay grade added to saved objective grade');
select public.approve_book_request((select id from public.book_purchase_requests where transaction_id='final-book-new'));
do $$ begin
 begin
  update public.questions set score=9 where id='50000000-0000-0000-0000-000000000001';
  raise exception 'admin changed a historical grade';
 exception when raise_exception then if sqlerrm <> 'exam questions locked' then raise; end if; end;
end $$;

reset role;
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select public.final_fixture_assert((public.edge_request_gate('10000000-0000-0000-0000-000000000001','chat-admin')->>'status')::int=403,'student cannot operate admin chat');
select public.final_fixture_assert((public.edge_request_gate('10000000-0000-0000-0000-000000000001','chat-send')->>'status')::int=200,'verified chat sender');
select set_config('fixture.notice',(select id::text from public.claim_notification_jobs(1)),true);
select public.final_fixture_assert(current_setting('fixture.notice')<>'','notification queued and claimed');
select public.final_fixture_assert(not public.finish_notification_job(current_setting('fixture.notice')::uuid,gen_random_uuid(),true),'stale notification lease rejected');
select public.final_fixture_assert(public.finish_notification_job(current_setting('fixture.notice')::uuid,
 (select claim_token from public.notification_outbox where id=current_setting('fixture.notice')::uuid),true),'notification lease acknowledged');
insert into public.chat_delivery_queue(student_id,message_id) values
 ('10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001');
select public.final_fixture_assert((select count(*)=1 from public.claim_chat_delivery()),'chat worker claims once');
select public.final_fixture_assert((select count(*)=0 from public.claim_chat_delivery()),'parallel chat worker cannot reclaim leased job');

select set_config('fixture.batch',public.start_student_cleanup_batch()::text,true);
select public.final_fixture_assert(public.start_student_cleanup_batch()::text=current_setting('fixture.batch'),'cleanup resumes same batch');
select public.final_fixture_assert((public.student_cleanup_status(current_setting('fixture.batch')::uuid)->>'total')::int=2,'batch contains only students');
select public.final_fixture_assert((select count(*)=1 from public.claim_student_cleanup(current_setting('fixture.batch')::uuid,null)),'cleanup skips active chat lease');

reset role;
delete from auth.users where id='10000000-0000-0000-0000-000000000001';
select public.final_fixture_assert(not exists(select from public.book_purchases where student_id='10000000-0000-0000-0000-000000000001'),'auth deletion cascades purchase');
select public.final_fixture_assert(not exists(select from public.exam_attempts where student_id='10000000-0000-0000-0000-000000000001'),'auth deletion cascades results');
select public.final_fixture_assert(not exists(select from public.chat_delivery_queue where student_id='10000000-0000-0000-0000-000000000001'),'auth deletion cascades SQL chat queue');
rollback;
