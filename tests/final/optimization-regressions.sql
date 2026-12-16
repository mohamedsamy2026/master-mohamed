\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() !~ '^alghazi_dev_[a-z0-9_]+$' then raise exception 'disposable database required'; end if;
end $$;
create function public.opt_assert(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'assertion failed: %',label; end if; end $$;

insert into public.units(id,course_id,title,position)
select md5('opt-unit-'||n)::uuid,'20000000-0000-0000-0000-000000000001','Synthetic unit',10
from generate_series(1,1200) n;
insert into public.book_purchase_requests(student_id,book_id,book_title,amount,transaction_id) values
 ('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','Fixture',42,'opt-unread-a'),
 ('10000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001','Fixture',42,'opt-unread-b');
insert into public.books(id,title,price) values('30000000-0000-0000-0000-000000000090','Ownership version',4);

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
do $$ begin
  begin
    perform public.admin_delete_summary('course');
    raise exception 'unauthorized course counts';
  exception when insufficient_privilege then null; end;
  begin
    perform public.mark_admin_requests_seen('books',array[gen_random_uuid()]);
    raise exception 'unauthorized read receipts';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000099',true);
select public.opt_assert((public.admin_delete_summary('course','20000000-0000-0000-0000-000000000001')->>'unitsCount')::int=1201,
  'delete preview is exact with more than 1000 units');
select public.opt_assert((public.admin_results_summary(current_date)->>'total')::int=0,'single results summary');
select public.opt_assert((public.admin_unread_counts('books')->>'books')::int=2,'legacy navigation hint leaves both pending');
select public.mark_admin_requests_seen('books',array(select id from public.book_purchase_requests where transaction_id='opt-unread-a'));
select public.opt_assert((public.admin_unread_counts()->>'books')::int=1,'one displayed request acknowledged');
select public.mark_admin_requests_seen('books',array(select id from public.book_purchase_requests where transaction_id='opt-unread-a'));
select public.opt_assert((public.admin_unread_counts()->>'books')::int=1,'repeated receipt leaves unseen request alone');
select set_config('fixture.unit_second',(select id::text from public.units order by position,id offset 1 limit 1),true);
select public.opt_assert(public.move_content_item('units',current_setting('fixture.unit_second')::uuid,'up'),'equal positions can move');
select public.opt_assert((select id::text=current_setting('fixture.unit_second') from public.units order by position,id limit 1),'moved unit occupied its intended position');
select public.opt_assert(not public.move_content_item('units',current_setting('fixture.unit_second')::uuid,'up'),'boundary does not announce movement');

select public.opt_assert(public.import_exam_questions('40000000-0000-0000-0000-000000000002','81000000-0000-0000-0000-000000000001',
  (select jsonb_agg(jsonb_build_object('type','essay','question','Synthetic '||i,'score',2) order by i) from generate_series(1,201) i))=201,'multi-page import is atomic');
select public.opt_assert(public.import_exam_questions('40000000-0000-0000-0000-000000000002','81000000-0000-0000-0000-000000000001',
  (select jsonb_agg(jsonb_build_object('type','essay','question','Synthetic '||i,'score',2) order by i) from generate_series(1,201) i))=201,'same import request recovers lost reply');
do $$ begin
  begin
    perform public.import_exam_questions('40000000-0000-0000-0000-000000000002',gen_random_uuid(),
      '[{"type":"essay","question":"Valid","score":1},{"type":"true-false","question":"Invalid","score":1,"correctAnswer":"true"}]');
    raise exception 'invalid import was accepted';
  exception when invalid_parameter_value then null; end;
end $$;
select public.opt_assert((select count(*)=202 from public.questions where exam_id='40000000-0000-0000-0000-000000000002'),
  'failed and duplicate imports did not add any rows');

select public.admin_grant_book('10000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000090');
select set_config('fixture.owner_version',(select ownership_version::text from public.book_purchases
  where book_id='30000000-0000-0000-0000-000000000090'),true);
select public.opt_assert(public.admin_revoke_book_version('10000000-0000-0000-0000-000000000002',
  '30000000-0000-0000-0000-000000000090',current_setting('fixture.owner_version')::uuid),'confirmed ownership revoked');
select public.admin_grant_book('10000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000090');
select public.opt_assert(not public.admin_revoke_book_version('10000000-0000-0000-0000-000000000002',
  '30000000-0000-0000-0000-000000000090',current_setting('fixture.owner_version')::uuid),'stale window cannot revoke new grant');

select set_config('fixture.enrollment',(select id::text from public.enrollments limit 1),true),
  set_config('fixture.original_end',(select ends_at::text from public.enrollments limit 1),true);
select public.extend_enrollment_once(current_setting('fixture.enrollment')::uuid,7,current_setting('fixture.original_end')::timestamptz,
  '82000000-0000-0000-0000-000000000001');
select public.extend_enrollment_once(current_setting('fixture.enrollment')::uuid,7,current_setting('fixture.original_end')::timestamptz,
  '82000000-0000-0000-0000-000000000001');
select public.opt_assert((select ends_at=current_setting('fixture.original_end')::timestamptz+interval '7 days' from public.enrollments
  where id=current_setting('fixture.enrollment')::uuid),'lost extension reply does not extend twice');
select public.end_enrollment(current_setting('fixture.enrollment')::uuid);
do $$ begin
  begin
    perform public.extend_enrollment(current_setting('fixture.enrollment')::uuid,7);
    raise exception 'finished enrollment was reopened';
  exception when invalid_parameter_value then null; end;
end $$;

reset role;
insert into public.catalog_media_tickets(public_id,state,next_check) values
  ('alghazi/books/opt-scheduled-image','used','infinity');
update public.books set image_public_id='alghazi/books/opt-scheduled-image' where id='30000000-0000-0000-0000-000000000090';
update public.books set image_public_id=null where id='30000000-0000-0000-0000-000000000090';
select public.opt_assert(exists(select 1 from public.catalog_media_tickets
  where public_id='alghazi/books/opt-scheduled-image' and next_check<=clock_timestamp()),'detached asset cleanup intent persisted');
update public.courses set published=false where id='20000000-0000-0000-0000-000000000001';
insert into public.lesson_access(student_id,course_id,lesson_id) values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
select public.opt_assert(not public.can_access_lesson('22000000-0000-0000-0000-000000000001'),'legacy access agrees with unpublished course route');
do $$ begin
  begin
    perform public.get_lesson_media('22000000-0000-0000-0000-000000000001');
    raise exception 'unpublished media leaked';
  exception when raise_exception then if sqlerrm<>'access denied' then raise; end if; end;
end $$;
rollback;
