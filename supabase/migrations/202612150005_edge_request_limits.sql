create table public.edge_request_buckets (
  actor_id uuid not null references public.profiles(id) on delete cascade,
  operation text not null,
  tokens numeric not null,
  updated_at timestamptz not null,
  primary key (actor_id, operation)
);
alter table public.edge_request_buckets enable row level security;
revoke all on table public.edge_request_buckets from public, anon, authenticated;

-- Called only after the Edge Function validates the bearer token.
create function public.edge_request_gate(p_actor uuid, p_operation text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_role text;
  v_capacity numeric;
  v_rate numeric;
  v_now timestamptz := clock_timestamp();
  v_granted numeric;
begin
  select role into v_role from public.profiles where id = p_actor;
  case p_operation
    when 'chat-list' then v_capacity := 10; v_rate := 0.75;
    when 'chat-image' then v_capacity := 24; v_rate := 0.5;
    when 'chat-send' then v_capacity := 2; v_rate := 0.5;
    when 'chat-admin' then v_capacity := 4; v_rate := 0.1;
    when 'media-admin' then v_capacity := 12; v_rate := 0.2;
    when 'media-delete' then v_capacity := 12; v_rate := 0.2;
    when 'student-cleanup' then v_capacity := 8; v_rate := 0.5;
    when 'storage-usage' then v_capacity := 3; v_rate := 0.05;
    else raise exception 'unknown operation';
  end case;
  if v_role is distinct from (case when p_operation in ('chat-list','chat-image','chat-send')
                                  then 'student' else 'admin' end) then
    return jsonb_build_object('status',403);
  end if;
  if p_operation in ('chat-list','chat-image','chat-send') and exists (
    select 1 from public.student_cleanup_items where student_id=p_actor and done_at is null
  ) then return jsonb_build_object('status',403); end if;
  insert into public.edge_request_buckets as b(actor_id,operation,tokens,updated_at)
  values(p_actor,p_operation,v_capacity-1,v_now)
  on conflict (actor_id,operation) do update
  set tokens = least(v_capacity, b.tokens + greatest(0,extract(epoch from (v_now-b.updated_at)))*v_rate)-1,
      updated_at = greatest(b.updated_at,v_now)
  where least(v_capacity, b.tokens + greatest(0,extract(epoch from (v_now-b.updated_at)))*v_rate) >= 1
  returning tokens into v_granted;
  return jsonb_build_object('status',case when v_granted is null then 429 else 200 end);
end $$;
revoke all on function public.edge_request_gate(uuid,text) from public, anon, authenticated;
grant execute on function public.edge_request_gate(uuid,text) to service_role;

-- Legacy phone sign-in is not used by the current UI. If still enabled for
-- older clients, enforce both origin and account limits atomically.
create function public.reserve_phone_login(p_origin text,p_account text) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_count integer; v_key text; v_limit integer; v_now timestamptz:=clock_timestamp();
begin
  if p_origin !~ '^[a-f0-9]{64}$' or p_account !~ '^[a-f0-9]{64}$'
     or p_origin is null or p_account is null or p_origin=p_account then raise exception 'invalid identity'; end if;
  for v_key,v_limit in select * from (values (p_origin,30),(p_account,5)) limits(key,max_count) loop
    insert into public.phone_login_limits as l(key_hash,attempt_count,window_started_at)
    values(v_key,1,v_now)
    on conflict(key_hash) do update
      set attempt_count=case when l.window_started_at<=v_now-interval '15 minutes' then 1 else l.attempt_count+1 end,
          window_started_at=case when l.window_started_at<=v_now-interval '15 minutes' then v_now else l.window_started_at end
      where l.window_started_at<=v_now-interval '15 minutes' or l.attempt_count<v_limit
    returning attempt_count into v_count;
    if not found then return false; end if;
  end loop;
  return true;
end $$;
revoke all on function public.reserve_phone_login(text,text) from public,anon,authenticated;
grant execute on function public.reserve_phone_login(text,text) to service_role;
