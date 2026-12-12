-- Stage 10: resilient notification delivery, without changing existing requests.
-- Apply ONCE to the existing Supabase project after reviewing the migration.
-- The original unique(event_type, entity_id) key already prevents duplicate queue rows.

alter table public.notification_outbox
  add column if not exists claim_token uuid,
  add column if not exists failed_at timestamptz,
  add column if not exists last_error text;

create index if not exists idx_notification_active_queue
  on public.notification_outbox(next_attempt_at, created_at)
  where delivered_at is null and failed_at is null;

-- A worker claims a batch atomically. A 10 minute lease allows reclaim after a crash.
-- A stale worker cannot acknowledge a lease replaced by a newer worker.
create or replace function public.claim_notification_jobs(p_limit integer default 10)
returns setof public.notification_outbox
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;
  -- A crash on the final attempt must not leave a row pending forever.
  update public.notification_outbox
     set failed_at = now(), claim_token = null,
         last_error = coalesce(last_error, 'Worker stopped before acknowledgement')
   where delivered_at is null and failed_at is null
     and attempts >= 8 and next_attempt_at <= now();

  return query
    with selected as (
      select q.id
      from public.notification_outbox q
      where q.delivered_at is null
        and q.failed_at is null
        and q.attempts < 8
        and q.next_attempt_at <= now()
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
$$;

-- Only the current lease holder can finish a job. Retried failures back off
-- exponentially; after eight tries the job is visible as permanently failed.
create or replace function public.finish_notification_job(
  p_job_id uuid,
  p_claim_token uuid,
  p_delivered boolean,
  p_error text default null
)
returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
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
$$;

revoke all on function public.claim_notification_jobs(integer) from public, anon, authenticated;
revoke all on function public.finish_notification_job(uuid,uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.claim_notification_jobs(integer) to service_role;
grant execute on function public.finish_notification_job(uuid,uuid,boolean,text) to service_role;
revoke all on table public.notification_outbox from public, anon, authenticated;

-- A heartbeat enables the admin dashboard to detect a missing Cron schedule.
create table if not exists public.notification_worker_status (
  worker_key text primary key check(worker_key = 'telegram'),
  last_run_at timestamptz not null,
  last_sent_count integer not null default 0,
  last_retry_count integer not null default 0,
  last_ack_error_count integer not null default 0
);
alter table public.notification_worker_status enable row level security;
revoke all on public.notification_worker_status from public, anon, authenticated;
grant all on public.notification_worker_status to service_role;
