-- Operational definitions verified against the production catalog.
-- The existing hosted Cron job stays managed on Supabase.
begin;

create table if not exists public.notification_worker_lease (
  worker_key text primary key,
  lease_token uuid not null,
  expires_at timestamptz not null
);
alter table public.notification_worker_lease enable row level security;
-- Only the worker RPCs need to access lease rows.
revoke all on table public.notification_worker_lease from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.acquire_notification_worker()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_token uuid := gen_random_uuid();
  v_acquired uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;

  insert into public.notification_worker_lease
    (worker_key, lease_token, expires_at)
  values
    ('telegram', v_token, now() + interval '10 minutes')
  on conflict (worker_key) do update
    set lease_token = excluded.lease_token,
        expires_at = excluded.expires_at
    where notification_worker_lease.expires_at <= now()
  returning lease_token into v_acquired;

  return v_acquired;
end;
$function$;

revoke all on function public.acquire_notification_worker() from public, anon, authenticated, service_role;
grant execute on function public.acquire_notification_worker() to service_role;

CREATE OR REPLACE FUNCTION public.release_notification_worker(p_token uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;

  delete from public.notification_worker_lease
  where worker_key = 'telegram'
    and lease_token = p_token;

  return found;
end;
$function$;

revoke all on function public.release_notification_worker(uuid) from public, anon, authenticated, service_role;
grant execute on function public.release_notification_worker(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.claim_notification_jobs(p_limit integer DEFAULT 10)
 RETURNS SETOF public.notification_outbox
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;

  -- Remove obsolete notifications without interrupting active workers.
  delete from public.notification_outbox q
  where q.delivered_at is null
    and q.failed_at is null
    and (
      q.claim_token is null
      or q.next_attempt_at <= now()
    )
    and not (
      (q.event_type = 'subscription_request' and exists (
        select 1 from public.subscription_requests s
        where s.id = q.entity_id and s.status = 'pending'
      ))
      or
      (q.event_type = 'book_request' and exists (
        select 1 from public.book_purchase_requests b
        where b.id = q.entity_id and b.status = 'pending'
      ))
      or
      (q.event_type = 'essay_review' and exists (
        select 1 from public.exam_attempts a
        where a.id = q.entity_id and a.status = 'needs_review'
      ))
    );

  -- Preserve existing retry protection.
  update public.notification_outbox
  set failed_at = now(),
      claim_token = null,
      last_error = coalesce(
        last_error,
        'Worker stopped before acknowledgement'
      )
  where delivered_at is null
    and failed_at is null
    and attempts >= 8
    and next_attempt_at <= now();

  return query
    with selected as (
      select q.id
      from public.notification_outbox q
      where q.delivered_at is null
        and q.failed_at is null
        and q.attempts < 8
        and q.next_attempt_at <= now()
        and (
          (q.event_type = 'subscription_request' and exists (
            select 1 from public.subscription_requests s
            where s.id = q.entity_id and s.status = 'pending'
          ))
          or
          (q.event_type = 'book_request' and exists (
            select 1 from public.book_purchase_requests b
            where b.id = q.entity_id and b.status = 'pending'
          ))
          or
          (q.event_type = 'essay_review' and exists (
            select 1 from public.exam_attempts a
            where a.id = q.entity_id and a.status = 'needs_review'
          ))
        )
      order by q.created_at
      for update skip locked
      limit least(greatest(coalesce(p_limit, 10), 1), 20)
    )
    update public.notification_outbox n
    set attempts = n.attempts + 1,
        claim_token = gen_random_uuid(),
        next_attempt_at = now() + interval '10 minutes'
    from selected
    where n.id = selected.id
      and n.delivered_at is null
      and n.failed_at is null
    returning n.*;
end;
$function$;

revoke all on function public.claim_notification_jobs(integer) from public, anon, authenticated, service_role;
grant execute on function public.claim_notification_jobs(integer) to service_role;

CREATE OR REPLACE FUNCTION public.finish_notification_job(p_job_id uuid, p_claim_token uuid, p_delivered boolean, p_error text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;
  if p_job_id is null or p_claim_token is null then return false; end if;

  if p_delivered is true then
    update public.notification_outbox
       set delivered_at = now(), claim_token = null, last_error = null
     where id = p_job_id and claim_token = p_claim_token
       and delivered_at is null and failed_at is null;
  else
    update public.notification_outbox
       set failed_at = case when attempts >= 8 then now() else null end,
           next_attempt_at = now() + make_interval(secs => least(3600, (60 * power(2, least(attempts, 6)))::integer)),
           claim_token = null,
           last_error = left(coalesce(nullif(p_error, ''), 'Telegram delivery failed'), 240)
     where id = p_job_id and claim_token = p_claim_token
       and delivered_at is null and failed_at is null;
  end if;
  return found;
end;
$function$;

revoke all on function public.finish_notification_job(uuid,uuid,boolean,text) from public, anon, authenticated, service_role;
grant execute on function public.finish_notification_job(uuid,uuid,boolean,text) to service_role;

CREATE OR REPLACE FUNCTION public.create_subscription_request_with_sender_phone(p_course_id uuid, p_plan_key text, p_transaction_id text, p_payment_method_id text, p_sender_phone text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

revoke all on function public.create_subscription_request_with_sender_phone(uuid,text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.create_subscription_request_with_sender_phone(uuid,text,text,text,text) to authenticated;

CREATE OR REPLACE FUNCTION public.create_book_request_with_sender_phone(p_book_id uuid, p_transaction_id text, p_payment_method_id text, p_sender_phone text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

revoke all on function public.create_book_request_with_sender_phone(uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.create_book_request_with_sender_phone(uuid,text,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
