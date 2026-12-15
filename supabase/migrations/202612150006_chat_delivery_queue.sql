create table public.chat_delivery_queue (
  student_id uuid not null references public.profiles(id) on delete cascade,
  message_id uuid not null,
  phase text not null default 'send' check(phase in ('send','map','failed','uncertain','delivered')),
  attempts integer not null default 0,
  due_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  claim_token uuid,
  claimed_at timestamptz,
  remote_message_id bigint,
  remote_chat_id text,
  primary key(student_id,message_id)
);
alter table public.chat_delivery_queue enable row level security;
revoke all on table public.chat_delivery_queue from public, anon, authenticated;
grant select,insert,update,delete on table public.chat_delivery_queue to service_role;
create index chat_delivery_due on public.chat_delivery_queue(due_at, message_id)
  where phase in ('send','map');
alter table public.notification_worker_status
  add column chat_last_checked_at timestamptz,
  add column chat_last_error boolean;

create function public.claim_chat_delivery(p_student uuid default null, p_message uuid default null)
returns setof public.chat_delivery_queue language plpgsql volatile security definer set search_path = '' as $$
begin
  -- A worker might have sent the message before losing its response. Map recovery
  -- is safe; retrying an expired send claim could create a second Telegram copy.
  update public.chat_delivery_queue set phase='uncertain', claim_token=null, claimed_at=null
  where phase='send' and claimed_at < now()-interval '3 minutes';
  return query with next_job as (
    select student_id,message_id from public.chat_delivery_queue
    where phase in ('send','map') and due_at<=now() and
      (claim_token is null or (phase='map' and claimed_at < now()-interval '3 minutes'))
      and not exists (select 1 from public.student_cleanup_items d
        where d.student_id=chat_delivery_queue.student_id and d.done_at is null)
      and (p_student is null or student_id=p_student)
      and (p_message is null or message_id=p_message)
    order by due_at,message_id,student_id limit 1 for update skip locked
  )
  update public.chat_delivery_queue q set claim_token=gen_random_uuid(),claimed_at=now(),
    attempts=q.attempts+1 from next_job n
  where q.student_id=n.student_id and q.message_id=n.message_id returning q.*;
end $$;
revoke all on function public.claim_chat_delivery(uuid,uuid) from public, anon, authenticated;
grant execute on function public.claim_chat_delivery(uuid,uuid) to service_role;

create function public.notification_monitor() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_outbox jsonb;
  v_chat jsonb;
  v_worker jsonb;
begin
  select jsonb_build_object(
    'pending',count(*) filter(where delivered_at is null and failed_at is null),
    'failed',count(*) filter(where failed_at is not null),
    'delivered',count(*) filter(where delivered_at is not null),
    'dueNow',count(*) filter(where delivered_at is null and failed_at is null and next_attempt_at<=now()))
    into v_outbox from public.notification_outbox;
  select jsonb_build_object(
    'chatPending',count(*) filter(where phase in ('send','map')),
    'chatDue',count(*) filter(where phase in ('send','map') and due_at<=now()),
    'chatFailed',count(*) filter(where phase='failed'),
    'chatUncertain',count(*) filter(where phase='uncertain'),
    'chatOldestDueAt',min(due_at) filter(where phase in ('send','map')))
    into v_chat from public.chat_delivery_queue;
  select jsonb_build_object('workerLastRunAt',last_run_at,'workerLastSent',last_sent_count,
    'workerLastRetries',last_retry_count,'workerLastAckErrors',last_ack_error_count,
    'chatLastCheckedAt',chat_last_checked_at,'chatLastError',chat_last_error)
    into v_worker from public.notification_worker_status where worker_key='telegram';
  return v_outbox || v_chat || coalesce(v_worker,'{}'::jsonb);
end $$;
revoke all on function public.notification_monitor() from public, anon, authenticated;
grant execute on function public.notification_monitor() to service_role;
