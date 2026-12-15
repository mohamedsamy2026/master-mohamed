-- Emergency rollback only. This restores the previous authenticated entry
-- points, which can create requests without sender_phone.
-- Apply manually with approval if a legacy client must be restored.
begin;
set local lock_timeout = '5s';

grant execute on function public.create_subscription_request(uuid,text,text,text),
  public.create_book_request(uuid,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
