\set ON_ERROR_STOP on
begin;

do $$ begin
  if not exists (select from public.subscription_requests where transaction_id='payment-old-sub' and sender_phone is null)
     or not exists (select from public.book_purchase_requests where transaction_id='payment-old-book' and sender_phone is null) then
    raise exception 'A historical request with no sender phone was lost or changed';
  end if;
  if not exists (select from pg_constraint where conrelid='public.subscription_requests'::regclass
        and conname='subscription_requests_sender_phone_format' and convalidated)
     or not exists (select from pg_constraint where conrelid='public.book_purchase_requests'::regclass
        and conname='book_purchase_requests_sender_phone_format' and convalidated) then
    raise exception 'Sender phone constraints are not validated';
  end if;
  if exists (select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid in ('public.create_subscription_request(uuid,text,text,text)'::regprocedure,
                    'public.create_book_request(uuid,text,text)'::regprocedure)
      and a.grantee=0 and a.privilege_type='EXECUTE') then
    raise exception 'PUBLIC retained EXECUTE on a legacy payment route';
  end if;
end $$;

-- Use the same direct calls under both client roles. The legacy RPC must fail
-- before its business logic runs, with SQLSTATE 42501.
create function pg_temp.assert_legacy_payment_denied() returns void language plpgsql as $$
begin
  begin
    perform public.create_subscription_request('20000000-0000-0000-0000-000000000001','monthly','payment-denied-sub','fixture');
    raise exception 'Legacy subscription callable by %',current_user;
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.create_book_request('30000000-0000-0000-0000-000000000001','payment-denied-book','fixture');
    raise exception 'Legacy book callable by %',current_user;
  exception when insufficient_privilege then null;
  end;
end $$;

set local role anon;
select pg_temp.assert_legacy_payment_denied();

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select pg_temp.assert_legacy_payment_denied();

do $$
declare
  phone text;
  v_subscription_request uuid;
  v_book_request uuid;
begin
  foreach phone in array array[null,'01900000000','010123']::text[] loop
    begin
      perform public.create_subscription_request_with_sender_phone('20000000-0000-0000-0000-000000000001',
        'monthly','payment-invalid-sub','fixture',phone);
      raise exception 'Invalid subscription phone accepted';
    exception when invalid_parameter_value then null;
    end;
    begin
      perform public.create_book_request_with_sender_phone('30000000-0000-0000-0000-000000000001',
        'payment-invalid-book','fixture',phone);
      raise exception 'Invalid book phone accepted';
    exception when invalid_parameter_value then null;
    end;
  end loop;

  v_subscription_request:=public.create_subscription_request_with_sender_phone('20000000-0000-0000-0000-000000000001',
    'monthly','payment-new-sub','fixture','01000000001');
  v_book_request:=public.create_book_request_with_sender_phone('30000000-0000-0000-0000-000000000001',
    'payment-new-book','fixture','01100000002');
  if not exists (select from public.subscription_requests where id=v_subscription_request and student_id=auth.uid()
      and transaction_id='payment-new-sub' and sender_phone='01000000001')
     or not exists (select from public.book_purchase_requests where id=v_book_request and student_id=auth.uid()
      and transaction_id='payment-new-book' and sender_phone='01100000002') then
    raise exception 'The new payment routes did not save the correct phone and transaction';
  end if;
end $$;

rollback;
