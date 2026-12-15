\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() !~ '^alghazi_dev_[a-z0-9_]+$' then raise exception 'disposable database required'; end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select public.create_subscription_request_with_sender_phone('20000000-0000-0000-0000-000000000001',
  'monthly','ops-sub','fixture','01000000001');
select public.create_book_request_with_sender_phone('30000000-0000-0000-0000-000000000001',
  'ops-book','fixture','01100000002');
do $$ begin
  if not exists(select from public.subscription_requests where transaction_id='ops-sub' and sender_phone='01000000001')
    or not exists(select from public.book_purchase_requests where transaction_id='ops-book' and sender_phone='01100000002') then
    raise exception 'sender phone was not stored on each request';
  end if;
  begin
    perform public.acquire_notification_worker();
    raise exception 'browser acquired worker lease';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.create_book_request_with_sender_phone('30000000-0000-0000-0000-000000000001',
      'ops-invalid','fixture','invalid');
    raise exception 'invalid phone accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
select public.create_subscription_request('20000000-0000-0000-0000-000000000001','monthly','ops-legacy-sub','fixture');
select public.create_book_request('30000000-0000-0000-0000-000000000001','ops-legacy-book','fixture');

reset role;
insert into public.notification_outbox(event_type,entity_id,payload,next_attempt_at,claim_token,attempts)
values ('essay_review','71000000-0000-0000-0000-000000000001','{}',now()-interval '1 minute',null,0),
       ('essay_review','71000000-0000-0000-0000-000000000002','{}',now()+interval '1 minute',gen_random_uuid(),1);

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare
  token uuid;
  job public.notification_outbox;
begin
  if has_table_privilege('service_role','public.notification_worker_lease','SELECT, INSERT, UPDATE, DELETE, TRUNCATE') then
    raise exception 'direct service access to the lease table';
  end if;
  token:=public.acquire_notification_worker();
  if token is null or public.acquire_notification_worker() is not null
    or public.release_notification_worker(gen_random_uuid()) or not public.release_notification_worker(token) then
    raise exception 'worker lease ownership was not enforced';
  end if;
  select * into strict job from public.claim_notification_jobs(1);
  if job.claim_token is null or job.attempts<>1
    or exists(select from public.notification_outbox where entity_id='71000000-0000-0000-0000-000000000001')
    or not exists(select from public.notification_outbox where entity_id='71000000-0000-0000-0000-000000000002') then
    raise exception 'notification cleanup or claim protection changed';
  end if;
  if public.finish_notification_job(job.id,gen_random_uuid(),true)
    or not public.finish_notification_job(job.id,job.claim_token,true) then
    raise exception 'notification acknowledgement ownership changed';
  end if;
end $$;

reset role;
do $$ begin
  if not exists(select from public.subscription_requests where transaction_id='ops-legacy-sub' and sender_phone is null)
    or not exists(select from public.book_purchase_requests where transaction_id='ops-legacy-book' and sender_phone is null) then
    raise exception 'older payment entry points no longer accept missing phones';
  end if;
  begin
    update public.subscription_requests set sender_phone='invalid' where transaction_id='ops-sub';
    raise exception 'NOT VALID failed to enforce new subscription values';
  exception when check_violation then null;
  end;
  begin
    update public.book_purchase_requests set sender_phone='invalid' where transaction_id='ops-book';
    raise exception 'NOT VALID failed to enforce new book values';
  exception when check_violation then null;
  end;
end $$;
rollback;
