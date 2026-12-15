-- Stage 12.4: sender phone; additive and backwards compatible.
begin;
alter table public.subscription_requests add column if not exists sender_phone text;
alter table public.book_purchase_requests add column if not exists sender_phone text;
alter table public.subscription_requests add constraint subscription_requests_sender_phone_format
  check (sender_phone is null or sender_phone ~ '^01[0125][0-9]{8}$') not valid;
alter table public.book_purchase_requests add constraint book_purchase_requests_sender_phone_format
  check (sender_phone is null or sender_phone ~ '^01[0125][0-9]{8}$') not valid;

create or replace function public.create_subscription_request_with_sender_phone(p_course_id uuid, p_plan_key text, p_transaction_id text, p_payment_method_id text, p_sender_phone text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  if p_sender_phone is null or p_sender_phone !~ '^01[0125][0-9]{8}$' then
    raise exception 'invalid sender phone' using errcode = '22023';
  end if;
  v_id := public.create_subscription_request(p_course_id, p_plan_key, p_transaction_id, p_payment_method_id);
  update public.subscription_requests set sender_phone = p_sender_phone
  where id = v_id and student_id = auth.uid();
  if not found then raise exception 'payment request not found'; end if;
  return v_id;
end $$;
revoke all on function public.create_subscription_request_with_sender_phone(uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.create_subscription_request_with_sender_phone(uuid,text,text,text,text) to authenticated;

create or replace function public.create_book_request_with_sender_phone(p_book_id uuid, p_transaction_id text, p_payment_method_id text, p_sender_phone text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  if p_sender_phone is null or p_sender_phone !~ '^01[0125][0-9]{8}$' then
    raise exception 'invalid sender phone' using errcode = '22023';
  end if;
  v_id := public.create_book_request(p_book_id, p_transaction_id, p_payment_method_id);
  update public.book_purchase_requests set sender_phone = p_sender_phone
  where id = v_id and student_id = auth.uid();
  if not found then raise exception 'payment request not found'; end if;
  return v_id;
end $$;
revoke all on function public.create_book_request_with_sender_phone(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.create_book_request_with_sender_phone(uuid,text,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
