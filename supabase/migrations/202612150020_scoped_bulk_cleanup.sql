begin;

create table public.admin_bulk_cleanups (
  id uuid primary key,
  kind text not null check(kind in ('results','subscriptions','books','chat')),
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  total integer not null default 0,
  removed integer not null default 0,
  warnings integer not null default 0,
  chat_cursor text,
  chat_plan jsonb,
  claim_token uuid,
  lease_until timestamptz
);
create unique index one_open_bulk_cleanup_per_kind on public.admin_bulk_cleanups(kind) where finished_at is null;
create table public.admin_bulk_cleanup_targets (
  cleanup_id uuid not null references public.admin_bulk_cleanups(id),
  target_id uuid not null,
  primary key(cleanup_id,target_id)
);
create table public.admin_bulk_cleanup_requests (
  request_id uuid primary key,
  cleanup_id uuid not null references public.admin_bulk_cleanups(id)
);
alter table public.admin_bulk_cleanups enable row level security;
alter table public.admin_bulk_cleanup_targets enable row level security;
alter table public.admin_bulk_cleanup_requests enable row level security;
revoke all on public.admin_bulk_cleanups, public.admin_bulk_cleanup_targets, public.admin_bulk_cleanup_requests
  from public,anon,authenticated,service_role;
grant select,update on public.admin_bulk_cleanups to service_role;

create function public.admin_bulk_cleanup_progress(p_job public.admin_bulk_cleanups)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('id',p_job.id,'total',p_job.total,'removed',p_job.removed,
    'done',p_job.finished_at is not null,'warnings',p_job.warnings)
$$;

create function public.start_admin_bulk_cleanup(p_kind text,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_job public.admin_bulk_cleanups%rowtype; v_total integer;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  if p_kind not in ('results','subscriptions','books','chat') or p_request is null then
    raise exception 'invalid cleanup scope' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('admin_bulk_cleanup:'||p_kind,0));
  select j.* into v_job from public.admin_bulk_cleanup_requests r
    join public.admin_bulk_cleanups j on j.id=r.cleanup_id where r.request_id=p_request;
  if found then
    if v_job.kind<>p_kind then raise exception 'invalid cleanup scope' using errcode='22023'; end if;
    return public.admin_bulk_cleanup_progress(v_job);
  end if;
  select * into v_job from public.admin_bulk_cleanups where kind=p_kind and finished_at is null;
  if not found then
    insert into public.admin_bulk_cleanups(id,kind) values(p_request,p_kind) returning * into v_job;
    if p_kind='results' then
      insert into public.admin_bulk_cleanup_targets select v_job.id,id from public.exam_attempts;
    elsif p_kind='subscriptions' then
      insert into public.admin_bulk_cleanup_targets select v_job.id,id from public.subscription_requests;
    elsif p_kind='books' then
      insert into public.admin_bulk_cleanup_targets select v_job.id,id from public.book_purchase_requests;
    end if;
    if p_kind<>'chat' then
      get diagnostics v_total=row_count;
      update public.admin_bulk_cleanups set total=v_total,
        finished_at=case when v_total=0 then clock_timestamp() end where id=v_job.id returning * into v_job;
    end if;
  end if;
  insert into public.admin_bulk_cleanup_requests values(p_request,v_job.id);
  return public.admin_bulk_cleanup_progress(v_job);
end;
$$;

create function public.step_admin_bulk_cleanup(p_job uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_job public.admin_bulk_cleanups%rowtype; v_ids uuid[]; v_removed integer;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  select * into v_job from public.admin_bulk_cleanups where id=p_job and kind<>'chat' for update;
  if not found then raise exception 'cleanup unavailable'; end if;
  if v_job.finished_at is not null then return public.admin_bulk_cleanup_progress(v_job); end if;
  select array(select target_id from public.admin_bulk_cleanup_targets
    where cleanup_id=p_job order by target_id limit 100) into v_ids;
  case v_job.kind
    when 'results' then delete from public.exam_attempts where id=any(v_ids);
    when 'subscriptions' then delete from public.subscription_requests where id=any(v_ids);
    when 'books' then delete from public.book_purchase_requests where id=any(v_ids);
  end case;
  get diagnostics v_removed=row_count;
  delete from public.admin_bulk_cleanup_targets where cleanup_id=p_job and target_id=any(v_ids);
  update public.admin_bulk_cleanups j set removed=j.removed+v_removed,
    finished_at=case when not exists(select 1 from public.admin_bulk_cleanup_targets where cleanup_id=p_job) then clock_timestamp() end
    where j.id=p_job returning * into v_job;
  return public.admin_bulk_cleanup_progress(v_job);
end;
$$;

create function public.claim_chat_bulk_cleanup(p_job uuid)
returns setof public.admin_bulk_cleanups language sql volatile security definer set search_path='' as $$
  update public.admin_bulk_cleanups set claim_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '2 minutes'
  where id=p_job and kind='chat' and finished_at is null and (lease_until is null or lease_until<=clock_timestamp())
  returning *
$$;

revoke all on function public.admin_bulk_cleanup_progress(public.admin_bulk_cleanups),
  public.start_admin_bulk_cleanup(text,uuid),public.step_admin_bulk_cleanup(uuid),public.claim_chat_bulk_cleanup(uuid)
  from public,anon,authenticated;
grant execute on function public.start_admin_bulk_cleanup(text,uuid),public.step_admin_bulk_cleanup(uuid) to authenticated;
grant execute on function public.claim_chat_bulk_cleanup(uuid) to service_role;
notify pgrst,'reload schema';
commit;
