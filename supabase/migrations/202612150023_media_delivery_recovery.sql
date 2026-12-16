begin;

alter table public.chat_delivery_queue
  add column caption_pending boolean not null default false,
  add column caption_in_flight boolean not null default false,
  add column caption_message_id bigint;

create function public.schedule_detached_catalog_image() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and new.image_public_id is not distinct from old.image_public_id then return null; end if;
  if old.image_public_id ~ '^alghazi/(courses|books)/[A-Za-z0-9_/-]{1,195}$' then
    insert into public.catalog_media_tickets(public_id,state,next_check)
    values(old.image_public_id,'used',clock_timestamp())
    on conflict(public_id) do update set next_check=excluded.next_check
    where public.catalog_media_tickets.state='used';
  end if;
  return null;
end;
$$;
revoke all on function public.schedule_detached_catalog_image() from public,anon,authenticated;
create trigger retire_detached_course_image after delete or update of image_public_id on public.courses
  for each row execute function public.schedule_detached_catalog_image();
create trigger retire_detached_book_image after delete or update of image_public_id on public.books
  for each row execute function public.schedule_detached_catalog_image();

notify pgrst,'reload schema';
commit;
