-- Extend the existing sidebar request with the exact pending review count.
create or replace function public.admin_unread_counts(p_seen text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_sub_key text := 'admin_seen_subscriptions_' || v_uid;
  v_book_key text := 'admin_seen_books_' || v_uid;
  v_sub_at timestamptz;
  v_book_at timestamptz;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode = '42501'; end if;
  if p_seen is not null and p_seen not in ('subscriptions', 'books') then raise exception 'invalid counter'; end if;
  if p_seen is not null then
    insert into public.app_settings(key, value)
    values (case p_seen when 'subscriptions' then v_sub_key else v_book_key end,
      to_jsonb(statement_timestamp()))
    on conflict (key) do update set value = excluded.value
      where (public.app_settings.value #>> '{}')::timestamptz < statement_timestamp();
  end if;
  select max(case when key = v_sub_key and (value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}T' then (value #>> '{}')::timestamptz end),
         max(case when key = v_book_key and (value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}T' then (value #>> '{}')::timestamptz end)
  into v_sub_at, v_book_at from public.app_settings where key in (v_sub_key, v_book_key);
  return jsonb_build_object(
    'subscriptions', (select count(*) from public.subscription_requests
      where status = 'pending' and created_at > coalesce(v_sub_at, '-infinity'::timestamptz)),
    'books', (select count(*) from public.book_purchase_requests
      where status = 'pending' and created_at > coalesce(v_book_at, '-infinity'::timestamptz)),
    'needsGrading', (select count(*) from public.exam_attempts where status = 'needs_review'));
end $$;
