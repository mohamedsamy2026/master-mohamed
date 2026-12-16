begin;

create table public.telegram_reply_routes (
  update_id bigint primary key check(update_id>=0),
  student_id uuid references public.profiles(id) on delete set null
);
create index telegram_reply_routes_by_student on public.telegram_reply_routes(student_id) where student_id is not null;
alter table public.telegram_reply_routes enable row level security;
revoke all on public.telegram_reply_routes from public,anon,authenticated,service_role;
grant select on public.telegram_reply_routes to service_role;

create function public.pin_telegram_reply(p_update_id bigint,p_student_id uuid)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare v_student uuid;
begin
  -- A key survives deletion of the student. A replay must never fall back to
  -- the current selection if the original recipient is gone.
  insert into public.telegram_reply_routes(update_id,student_id)
  values(p_update_id,(select id from public.profiles where id=p_student_id and role='student' for key share))
  on conflict(update_id) do nothing;
  select student_id into v_student from public.telegram_reply_routes where update_id=p_update_id;
  return v_student;
end;
$$;
revoke all on function public.pin_telegram_reply(bigint,uuid) from public,anon,authenticated;
grant execute on function public.pin_telegram_reply(bigint,uuid) to service_role;
notify pgrst,'reload schema';
commit;
