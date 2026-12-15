\set ON_ERROR_STOP on
begin;
do $$ begin if current_database() !~ '^alghazi_dev_[a-z0-9_]+$' then raise exception 'disposable fixture database required'; end if; end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select public.create_subscription_request_with_sender_phone('20000000-0000-0000-0000-000000000001','monthly','backup-fixture','fixture','01000000001');
select public.get_exam_questions('40000000-0000-0000-0000-000000000001');
select public.submit_exam('40000000-0000-0000-0000-000000000001','{"50000000-0000-0000-0000-000000000001":true}');
commit;
