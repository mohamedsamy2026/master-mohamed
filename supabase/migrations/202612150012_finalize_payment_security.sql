begin;
set local lock_timeout = '5s';

revoke execute on function public.create_subscription_request(uuid,text,text,text),
  public.create_book_request(uuid,text,text) from public, anon, authenticated;

-- The wrapper's effective role must retain EXECUTE on its internal helper.
-- Abort the whole migration if deployed ownership or inherited grants drifted.
do $$
declare
  payment record;
begin
  for payment in
    select legacy, wrapper, p.proowner as wrapper_owner, p.prosecdef as wrapper_definer
    from (values
      ('public.create_subscription_request(uuid,text,text,text)'::regprocedure,
       'public.create_subscription_request_with_sender_phone(uuid,text,text,text,text)'::regprocedure),
      ('public.create_book_request(uuid,text,text)'::regprocedure,
       'public.create_book_request_with_sender_phone(uuid,text,text,text)'::regprocedure)
    ) as routes(legacy,wrapper)
    join pg_proc p on p.oid=routes.wrapper
  loop
    if not payment.wrapper_definer
       or not has_function_privilege(payment.wrapper_owner,payment.legacy,'EXECUTE')
       or not has_function_privilege('authenticated',payment.wrapper,'EXECUTE')
       or has_function_privilege('anon',payment.legacy,'EXECUTE')
       or has_function_privilege('authenticated',payment.legacy,'EXECUTE') then
      raise exception 'Unexpected payment execution privileges for %',payment.legacy;
    end if;
  end loop;
end;
$$;

-- Existing NULLs satisfy both CHECKs. Any malformed historical value aborts
-- validation and rolls back the privilege changes in the same transaction.
alter table public.subscription_requests validate constraint subscription_requests_sender_phone_format;
alter table public.book_purchase_requests validate constraint book_purchase_requests_sender_phone_format;

notify pgrst, 'reload schema';
commit;
