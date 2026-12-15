create table public.catalog_media_tickets (
  public_id text primary key,
  expires_at timestamptz not null default (now()+interval '1 day'),
  state text not null default 'issued' check(state in ('issued','used','retiring','removed')),
  next_check timestamptz not null default (now()+interval '1 day')
);
alter table public.catalog_media_tickets enable row level security;
revoke all on table public.catalog_media_tickets from public, anon, authenticated;
grant select,insert,update on table public.catalog_media_tickets to service_role;

create function public.protect_catalog_media_reference() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.image_public_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(new.image_public_id,904));
    if exists (select 1 from public.catalog_media_tickets where public_id=new.image_public_id
      and state in ('retiring','removed')) then raise exception 'image is retired'; end if;
    update public.catalog_media_tickets set state='used' where public_id=new.image_public_id and state='issued';
  end if;
  return new;
end $$;
revoke all on function public.protect_catalog_media_reference() from public,anon,authenticated;
create trigger protect_course_media before insert or update of image_public_id on public.courses
  for each row execute function public.protect_catalog_media_reference();
create trigger protect_book_media before insert or update of image_public_id on public.books
  for each row execute function public.protect_catalog_media_reference();

-- Reserve the name before an external destroy call. Valid catalogue writes use
-- the asset ID returned by the signer and cannot attach a retiring asset.
create function public.reserve_catalog_media_delete(p_public_id text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_state text;
begin
  if p_public_id is null or length(p_public_id)>240 or p_public_id !~ '^alghazi/(courses|books)/[A-Za-z0-9_/-]+$' then
    raise exception 'invalid image id';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_public_id,904));
  select state into v_state from public.catalog_media_tickets where public_id=p_public_id;
  if v_state='removed' or exists (select 1 from public.courses where image_public_id=p_public_id
      or position(p_public_id in coalesce(image_url,''))>0)
    or exists (select 1 from public.books where image_public_id=p_public_id
      or position(p_public_id in coalesce(image_url,''))>0) then return false; end if;
  if exists (select 1 from public.catalog_media_tickets where public_id=p_public_id and state='issued' and expires_at>now()) then
    return false;
  end if;
  insert into public.catalog_media_tickets(public_id,state,next_check) values(p_public_id,'retiring',now()+interval '1 hour')
  on conflict (public_id) do update set state='retiring',next_check=excluded.next_check
  where catalog_media_tickets.state<>'retiring' or catalog_media_tickets.next_check<=now();
  return found;
end $$;
revoke all on function public.reserve_catalog_media_delete(text) from public,anon,authenticated;
grant execute on function public.reserve_catalog_media_delete(text) to service_role;
