\set ON_ERROR_STOP on
begin;
create function pg_temp.expect(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'fixture failed: %',label; end if; end $$;

insert into public.grades(id,label,stage) values ('fixture-grade','One','secondary'),('fixture-other','Two','secondary');
update public.profiles set grade_id='fixture-grade' where role='student';
update public.courses set grade_id='fixture-grade';
select set_config('fixture.original_end',(select ends_at::text from public.enrollments
  where student_id='10000000-0000-0000-0000-000000000001'),true);

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000099',true);
select set_config('fixture.digital',public.save_book_delivery(null,
  '{"title":"Digital fixture","grade_id":"fixture-grade","delivery_type":"digital","price":30}',
  'https://drive.google.com/file/d/SyntheticFile001/view?resourcekey=fixture-Key')->>'id',true);
select set_config('fixture.both',public.save_book_delivery(null,
  '{"title":"Both fixture","grade_id":"fixture-grade","delivery_type":"both","price":40}',
  'https://drive.google.com/uc?export=download&id=SyntheticFile002')->>'id',true);
select set_config('fixture.other',public.save_book_delivery(null,
  '{"title":"Other grade","grade_id":"fixture-other","delivery_type":"paper"}',null)->>'id',true);
select pg_temp.expect((select delivery_type='paper' from public.books where id='30000000-0000-0000-0000-000000000001'),'old paper type');
select pg_temp.expect((public.save_book_delivery(current_setting('fixture.digital')::uuid,'{"title":"Updated digital"}',null)->>'title')='Updated digital','edit digital');
select pg_temp.expect((public.save_book_delivery(current_setting('fixture.both')::uuid,'{"title":"Updated both"}',
  'https://drive.google.com/uc?id=SyntheticFile003&export=download')->>'delivery_type')='both','edit both');
do $$ begin
  begin
    perform public.save_book_delivery(null,'{"title":"Folder","delivery_type":"digital"}',
      'https://drive.google.com/drive/folders/SyntheticFolder');
    raise exception 'folder accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.admin_grant_book('10000000-0000-0000-0000-000000000001',current_setting('fixture.other')::uuid);
    raise exception 'cross-grade book accepted';
  exception when invalid_parameter_value then null; end;
end $$;

select set_config('fixture.manual',public.admin_grant_book('10000000-0000-0000-0000-000000000001',current_setting('fixture.both')::uuid)::text,true);
select set_config('fixture.enrollment',public.admin_grant_course_enrollment('10000000-0000-0000-0000-000000000002',
  '20000000-0000-0000-0000-000000000001','term')::text,true);
select pg_temp.expect((select grant_source='manual' and request_id is null from public.book_purchases
  where id=current_setting('fixture.manual')::uuid),'manual book, no request');
select pg_temp.expect((select grant_source='manual' and source_request_id is null and ends_at=now()+interval '4 months'
  from public.enrollments where id=current_setting('fixture.enrollment')::uuid),'manual course duration without payment');
select pg_temp.expect(not exists(select from public.book_purchase_requests) and not exists(select from public.subscription_requests),'no fake payment');
select pg_temp.expect((select count(*)=2 from public.admin_access_events where actor_id=auth.uid()),'manual grant audit');
do $$ begin
  begin
    perform public.admin_grant_book('10000000-0000-0000-0000-000000000001',current_setting('fixture.both')::uuid);
    raise exception 'duplicate book accepted';
  exception when raise_exception then if sqlerrm<>'book already owned' then raise; end if; end;
  begin
    perform public.admin_grant_course_enrollment('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','monthly');
    raise exception 'duplicate course accepted';
  exception when unique_violation then null; end;
  begin
    perform public.save_book_delivery(current_setting('fixture.both')::uuid,'{"delivery_type":"paper"}',null);
    raise exception 'digital entitlement removed by type change';
  exception when invalid_parameter_value then null; end;
end $$;
select public.extend_enrollment(current_setting('fixture.enrollment')::uuid,3);
select pg_temp.expect((select ends_at=now()+interval '4 months 3 days' from public.enrollments where id=current_setting('fixture.enrollment')::uuid),'existing extension');
select public.end_enrollment(current_setting('fixture.enrollment')::uuid);
select pg_temp.expect((select status='ended' from public.enrollments where id=current_setting('fixture.enrollment')::uuid),'existing end');

set local role anon;
select pg_temp.expect(not has_table_privilege('anon','public.book_digital_files','SELECT')
  and not has_function_privilege('anon','public.owned_book_download(uuid)','EXECUTE'),'no public digital rights');
select pg_temp.expect((select not (to_jsonb(b) ? 'file_id') and not (to_jsonb(b) ? 'resource_key')
  from public.books b where id=current_setting('fixture.digital')::uuid),'public catalog contains no file data');

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
select pg_temp.expect(public.owned_book_download(current_setting('fixture.both')::uuid)->>'fileId'='SyntheticFile003','manual digital download');
do $$ begin
  begin
    perform public.owned_book_download(current_setting('fixture.digital')::uuid);
    raise exception 'non-owner downloaded';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_grant_book(auth.uid(),current_setting('fixture.digital')::uuid);
    raise exception 'student granted book';
  exception when insufficient_privilege then null; end;
  begin
    perform public.admin_grant_course_enrollment(auth.uid(),'20000000-0000-0000-0000-000000000001','monthly');
    raise exception 'student granted course';
  exception when insufficient_privilege then null; end;
  begin
    update public.profiles set suspended_until=now()+interval '1 year' where id=auth.uid();
    raise exception 'student changed account status';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('fixture.paid',public.create_book_request_with_sender_phone(current_setting('fixture.digital')::uuid,
  'release-digital-01','fixture','01000000001')::text,true);
select set_config('fixture.paper',public.create_book_request_with_sender_phone('30000000-0000-0000-0000-000000000001',
  'release-paper-01','fixture','01000000002')::text,true);
select pg_temp.expect((select sender_phone='01000000002' and delivery_type='paper' from public.book_purchase_requests
  where id=current_setting('fixture.paper')::uuid),'paper payment preserved');

select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000099',true);
select public.approve_book_request(current_setting('fixture.paid')::uuid);
select public.approve_book_request(current_setting('fixture.paper')::uuid);
delete from public.book_purchase_requests where id=current_setting('fixture.paper')::uuid;
select pg_temp.expect(exists(select from public.book_purchases where historical_book_id='30000000-0000-0000-0000-000000000001'
  and request_id is null and revoked_at is null),'deleting approved paper request retains ownership');
select pg_temp.expect(public.admin_revoke_book('10000000-0000-0000-0000-000000000001',current_setting('fixture.digital')::uuid,current_setting('fixture.paid')::uuid),'revoke approved purchase');
select pg_temp.expect(not public.admin_revoke_book('10000000-0000-0000-0000-000000000001',current_setting('fixture.digital')::uuid,current_setting('fixture.paid')::uuid),'repeat revoke idempotent');
do $$ begin
  begin
    perform public.approve_book_request(current_setting('fixture.paid')::uuid);
    raise exception 'old approval reopened ownership';
  exception when raise_exception then if sqlerrm<>'request unavailable' then raise; end if; end;
  begin
    update public.book_purchase_requests set status='pending' where id=current_setting('fixture.paid')::uuid;
    raise exception 'approved request reset';
  exception when invalid_parameter_value then null; end;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
do $$ begin
  begin
    perform public.owned_book_download(current_setting('fixture.digital')::uuid);
    raise exception 'revoked owner downloaded';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('fixture.repurchase',public.create_book_request_with_sender_phone(current_setting('fixture.digital')::uuid,
  'release-digital-02','fixture','01000000003')::text,true);
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000099',true);
select public.approve_book_request(current_setting('fixture.repurchase')::uuid);
select pg_temp.expect(not public.admin_revoke_book('10000000-0000-0000-0000-000000000001',current_setting('fixture.digital')::uuid,
  current_setting('fixture.paid')::uuid),'old request cannot revoke new rights');
select pg_temp.expect((select count(*)=2 from public.book_purchase_requests where book_id=current_setting('fixture.digital')::uuid
  and status='approved'),'both payment receipts survive');
select pg_temp.expect(public.admin_revoke_book('10000000-0000-0000-0000-000000000001',current_setting('fixture.both')::uuid),'revoke manual ownership');

reset role;
do $$ begin
  begin
    update auth.users set banned_until=now()+interval '1 year' where id='10000000-0000-0000-0000-000000000099';
    raise exception 'teacher banned';
  exception when insufficient_privilege then null; end;
end $$;
update auth.users set banned_until=now()+interval '1 year' where id='10000000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
select pg_temp.expect(not exists(select from public.enrollments) and not exists(select from public.book_purchases), 'stale JWT protected reads blocked');
select pg_temp.expect((select suspended_until>now() from public.profiles where id=auth.uid()),'old session can see status');
do $$ begin
  begin
    perform public.owned_book_download(current_setting('fixture.digital')::uuid);
    raise exception 'banned owner downloaded';
  exception when insufficient_privilege then null; end;
  begin
    perform public.start_or_resume_exam('40000000-0000-0000-0000-000000000001');
    raise exception 'banned user started exam';
  exception when insufficient_privilege then null; end;
  begin
    perform public.student_lesson_context('20000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001');
    raise exception 'banned user opened lesson';
  exception when insufficient_privilege then null; end;
  begin
    perform public.create_subscription_request_with_sender_phone('20000000-0000-0000-0000-000000000001',
      'monthly','banned-sub','fixture','01000000004');
    raise exception 'banned user paid';
  exception when insufficient_privilege then null; end;
end $$;
set local role service_role;
select pg_temp.expect((public.edge_request_gate('10000000-0000-0000-0000-000000000001','chat-list')->>'status')::int=403,'chat gate checks current ban');
reset role;
update auth.users set banned_until=null where id='10000000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.expect(public.owned_book_download(current_setting('fixture.digital')::uuid)->>'resourceKey'='fixture-Key','reactivation restores digital rights');
select pg_temp.expect((select ends_at=current_setting('fixture.original_end')::timestamptz
  from public.enrollments where student_id=auth.uid()),'suspension does not extend subscription');
select pg_temp.expect(not has_function_privilege('authenticated','public.create_book_request(uuid,text,text)','EXECUTE')
  and not has_function_privilege('authenticated','public.create_subscription_request(uuid,text,text,text)','EXECUTE'),'legacy payment stays closed');
do $$
declare v_plan json;
begin
  execute 'explain (analyze,format json) select public.owned_book_download(current_setting(''fixture.digital'')::uuid)' into v_plan;
  raise notice 'fixture measurement: authorized download RPC execution % ms',v_plan->0->>'Execution Time';
  execute 'explain (analyze,format json) select id from public.book_purchases where student_id=auth.uid() and revoked_at is null' into v_plan;
  raise notice 'fixture measurement: per-student active ownership lookup % ms',v_plan->0->>'Execution Time';
end $$;
rollback;
