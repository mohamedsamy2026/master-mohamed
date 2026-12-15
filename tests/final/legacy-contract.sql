\set ON_ERROR_STOP on
begin;
do $$ begin if current_database() !~ '^alghazi_dev_[a-z0-9_]+$' then raise exception 'disposable fixture database required'; end if; end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select public.create_subscription_request('20000000-0000-0000-0000-000000000001','monthly','legacy-smoke-sub','fixture');
select public.create_book_request('30000000-0000-0000-0000-000000000001','legacy-smoke-book','fixture');
do $$ begin
 if (select count(*) from public.get_exam_questions('40000000-0000-0000-0000-000000000001'))<>1 then
   raise exception 'legacy exam projection changed';
 end if;
end $$;
select public.submit_exam('40000000-0000-0000-0000-000000000001','{"50000000-0000-0000-0000-000000000001":true}');
do $$ begin
 if not exists(select from public.exam_attempts where historical_exam_id='40000000-0000-0000-0000-000000000001' and score=2) then
   raise exception 'legacy result not found';
 end if;
end $$;
rollback;
