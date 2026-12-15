create table public.student_cleanup_batches (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index one_student_cleanup_batch on public.student_cleanup_batches ((true)) where finished_at is null;
create table public.student_cleanup_items (
  student_id uuid primary key,
  batch_id uuid references public.student_cleanup_batches(id),
  queued_at timestamptz not null default now(),
  done_at timestamptz,
  failure text,
  claim_token uuid,
  lease_until timestamptz,
  phase text not null default 'media' check(phase in ('media','telegram','legacy','processed','auth')),
  telegram_warnings integer not null default 0
);
alter table public.student_cleanup_items enable row level security;
alter table public.student_cleanup_batches enable row level security;
revoke all on table public.student_cleanup_items, public.student_cleanup_batches from public, anon, authenticated;
grant select,insert,update on table public.student_cleanup_items, public.student_cleanup_batches to service_role;

create function public.start_student_cleanup_batch() returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_batch uuid;
begin
  perform pg_advisory_xact_lock(hashtext('student_cleanup_batch'));
  select id into v_batch from public.student_cleanup_batches where finished_at is null;
  if found then return v_batch; end if;
  insert into public.student_cleanup_batches default values returning id into v_batch;
  -- One server-side snapshot of the target population. Accounts created after
  -- this point will not silently join an existing destructive job.
  insert into public.student_cleanup_items(student_id,batch_id)
  select id,v_batch from public.profiles where role='student'
  on conflict(student_id) do update set batch_id=excluded.batch_id
    where public.student_cleanup_items.done_at is null;
  return v_batch;
end $$;

create function public.claim_student_cleanup(p_batch uuid default null, p_student uuid default null)
returns setof public.student_cleanup_items language plpgsql volatile security definer set search_path = '' as $$
begin
  if (p_batch is null) = (p_student is null) then raise exception 'select one cleanup scope'; end if;
  return query with candidate as (
    select student_id from public.student_cleanup_items
    where done_at is null and failure is null
      and (lease_until is null or lease_until<=now())
      and (case when p_student is null then batch_id=p_batch else student_id=p_student end)
      and not exists (
        select 1 from public.chat_delivery_queue q where q.student_id=student_cleanup_items.student_id
          and q.claim_token is not null and q.claimed_at > now()-interval '3 minutes')
    order by queued_at,student_id limit 1 for update skip locked
  )
  update public.student_cleanup_items i set claim_token=gen_random_uuid(),lease_until=now()+interval '4 minutes'
  from candidate c where i.student_id=c.student_id returning i.*;
end $$;

create function public.student_cleanup_status(p_batch uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_result jsonb;
begin
  if not exists (select 1 from public.student_cleanup_batches where id=p_batch) then
    raise exception 'unknown cleanup batch';
  end if;
  select jsonb_build_object(
    'id',p_batch,'total',count(*),'done',count(*) filter(where done_at is not null),
    'failed',count(*) filter(where failure is not null),
    'pending',count(*) filter(where done_at is null and failure is null),
    'telegramWarnings',coalesce(sum(telegram_warnings),0)
  ) into v_result from public.student_cleanup_items where batch_id=p_batch;
  if (v_result->>'done')::integer = (v_result->>'total')::integer then
    update public.student_cleanup_batches set finished_at=now() where id=p_batch and finished_at is null;
  end if;
  return v_result;
end $$;
revoke all on function public.start_student_cleanup_batch(), public.claim_student_cleanup(uuid,uuid),
  public.student_cleanup_status(uuid) from public, anon, authenticated;
grant execute on function public.start_student_cleanup_batch(), public.claim_student_cleanup(uuid,uuid),
  public.student_cleanup_status(uuid) to service_role;
