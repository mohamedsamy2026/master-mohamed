begin;
set local lock_timeout = '5s';

alter table public.books add column delivery_type text not null default 'paper'
  check (delivery_type in ('paper','digital','both'));
alter table public.book_purchase_requests add column delivery_type text not null default 'paper'
  check (delivery_type in ('paper','digital','both'));
alter table public.book_purchases
  add column delivery_type text not null default 'paper' check (delivery_type in ('paper','digital','both')),
  add column grant_source text not null default 'purchase' check (grant_source in ('purchase','manual')),
  add column revoked_at timestamptz;

create table public.book_digital_files (
  book_id uuid primary key references public.books(id) on delete cascade,
  file_id text not null check (file_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  resource_key text check (resource_key ~ '^[A-Za-z0-9_-]{1,200}$')
);
alter table public.book_digital_files enable row level security;
revoke all on table public.book_digital_files from public, anon, authenticated, service_role;

create index idx_book_active_entitlements on public.book_purchases(historical_book_id,delivery_type) where revoked_at is null;
create index idx_book_pending_format on public.book_purchase_requests(book_id,delivery_type) where status='pending';
alter policy student_books_owned_read on public.book_purchases
  using (student_id=(select auth.uid()) and revoked_at is null);
revoke insert, update, delete on public.book_purchases from public, anon, authenticated;

create function public.guard_book_delivery_type() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_user not in ('postgres','supabase_admin') then
    raise exception 'edit book format through its save operation' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_book_delivery_type() from public, anon, authenticated;
create trigger guard_book_delivery_update before update of delivery_type on public.books
for each row when (new.delivery_type is distinct from old.delivery_type) execute function public.guard_book_delivery_type();
create trigger guard_book_delivery_insert before insert on public.books
for each row when (new.delivery_type<>'paper') execute function public.guard_book_delivery_type();

create function public.guard_book_request_transition() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.delivery_type is distinct from old.delivery_type or
     (new.status is distinct from old.status and old.status<>'pending') then
    raise exception 'book request already reviewed' using errcode='22023';
  end if;
  if new.status='approved' and old.status='pending' and current_user not in ('postgres','supabase_admin') then
    raise exception 'approve book through its payment operation' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_book_request_transition() from public, anon, authenticated;
create trigger guard_book_request_transition before update of delivery_type,status on public.book_purchase_requests
for each row execute function public.guard_book_request_transition();

create function public.drive_book_file(p_url text) returns text[]
language plpgsql immutable set search_path='' as $$
declare v_url text:=btrim(p_url); v_file text; v_key text;
begin
  if length(v_url)>2048 or v_url is null or v_url ~ '[[:space:]#]' then
    raise exception 'invalid google drive file url' using errcode='22023';
  end if;
  v_file:=(regexp_match(v_url,'^https://drive\.google\.com/file/d/([A-Za-z0-9_-]{10,200})(?:/(?:view|preview|edit))?/?(?:\?[^#]*)?$'))[1];
  if v_file is null and v_url ~ '^https://drive\.google\.com/uc\?[^#]+$'
    and v_url ~ '[?&]export=download(?:&|$)' then
    v_file:=(regexp_match(v_url,'[?&]id=([A-Za-z0-9_-]{10,200})(?:&|$)'))[1];
  end if;
  v_key:=(regexp_match(v_url,'[?&]resourcekey=([A-Za-z0-9_-]{1,200})(?:&|$)'))[1];
  if v_file is null or (v_url ~ '[?&]resourcekey=' and v_key is null) then
    raise exception 'invalid google drive file url' using errcode='22023';
  end if;
  return array[v_file,v_key];
end $$;
revoke all on function public.drive_book_file(text) from public, anon, authenticated;

create function public.admin_book_drive_file(p_book_id uuid) returns text
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  return (select 'https://drive.google.com/file/d/'||file_id||'/view'||coalesce('?resourcekey='||resource_key,'')
    from public.book_digital_files where book_id=p_book_id);
end $$;

create function public.save_book_delivery(p_book_id uuid,p_data jsonb,p_drive_url text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_book public.books; v_input public.books; v_file text[];
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'invalid book data' using errcode='22023'; end if;
  if p_book_id is not null then
    select * into v_book from public.books where id=p_book_id for update;
    if not found then raise exception 'book missing'; end if;
  end if;
  v_input:=jsonb_populate_record(v_book,p_data);
  v_input.delivery_type:=coalesce(v_input.delivery_type,'paper');
  if v_input.delivery_type not in ('paper','digital','both') then raise exception 'invalid book format' using errcode='22023'; end if;

  if p_book_id is not null and v_input.delivery_type<>v_book.delivery_type and (
    exists(select from public.book_purchases where historical_book_id=p_book_id and revoked_at is null
      and (v_input.delivery_type='paper' and delivery_type in ('digital','both')
        or v_input.delivery_type='digital' and delivery_type in ('paper','both')))
    or exists(select from public.book_purchase_requests where book_id=p_book_id and status='pending'
      and (v_input.delivery_type='paper' and delivery_type in ('digital','both')
        or v_input.delivery_type='digital' and delivery_type in ('paper','both')))
  ) then raise exception 'book format would remove acquired rights' using errcode='22023'; end if;

  if v_input.delivery_type in ('digital','both') then
    if nullif(btrim(p_drive_url),'') is not null then v_file:=public.drive_book_file(p_drive_url);
    elsif not exists(select from public.book_digital_files where book_id=p_book_id) then
      raise exception 'invalid google drive file url' using errcode='22023';
    end if;
  end if;

  if p_book_id is null then
    insert into public.books (title,description,grade_id,category,price,image_url,image_public_id,availability,delivery_type)
      values(v_input.title,coalesce(v_input.description,''),v_input.grade_id,v_input.category,coalesce(v_input.price,0),
        v_input.image_url,v_input.image_public_id,coalesce(v_input.availability,'available'),v_input.delivery_type)
      returning * into v_book;
  else
    update public.books set title=v_input.title,description=v_input.description,grade_id=v_input.grade_id,
      category=v_input.category,price=v_input.price,image_url=v_input.image_url,image_public_id=v_input.image_public_id,
      availability=v_input.availability,delivery_type=v_input.delivery_type where id=p_book_id returning * into v_book;
  end if;
  if v_file is not null then
    insert into public.book_digital_files(book_id,file_id,resource_key) values(v_book.id,v_file[1],v_file[2])
      on conflict (book_id) do update set file_id=excluded.file_id,resource_key=excluded.resource_key;
  end if;
  return to_jsonb(v_book);
end $$;

create function public.owned_book_download(p_book_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not public.account_can_use_protected_resources() then
    raise exception 'account suspended or unavailable' using errcode='42501';
  end if;
  select jsonb_build_object('fileId',f.file_id,'resourceKey',f.resource_key) into v_result
  from public.book_purchases p join public.book_digital_files f on f.book_id=p.book_id
  where p.student_id=auth.uid() and p.historical_book_id=p_book_id and p.revoked_at is null
    and p.delivery_type in ('digital','both');
  if v_result is null then raise exception 'digital book access denied' using errcode='42501'; end if;
  return v_result;
end $$;

create function public.lock_book_entitlement(p_student_id uuid,p_book_id uuid) returns void
language sql set search_path='' as $$
  select pg_advisory_xact_lock(hashtextextended(p_student_id::text||':'||p_book_id::text,72712));
$$;
revoke all on function public.lock_book_entitlement(uuid,uuid) from public, anon, authenticated;

create or replace function public.create_book_request(p_book_id uuid,p_transaction_id text,p_payment_method_id text) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_book public.books; v_id uuid;
begin
  if not public.account_can_use_protected_resources() then
    raise exception 'account suspended or unavailable' using errcode='42501';
  end if;
  select * into v_book from public.books where id=p_book_id and availability='available' for share;
  if not found then raise exception 'invalid book'; end if;
  perform public.lock_book_entitlement(auth.uid(),p_book_id);
  if exists(select from public.book_purchases where student_id=auth.uid() and historical_book_id=p_book_id and revoked_at is null) then
    raise exception 'book already owned';
  end if;
  if exists(select from public.book_purchase_requests where student_id=auth.uid() and book_id=p_book_id and status='pending') then
    raise exception 'pending book request exists' using errcode='23505';
  end if;
  if not exists(select from public.payment_methods where id=p_payment_method_id and is_active) then raise exception 'invalid payment method'; end if;
  insert into public.book_purchase_requests(student_id,book_id,book_title,amount,transaction_id,payment_method_id,delivery_type)
    values(auth.uid(),p_book_id,v_book.title,v_book.price,p_transaction_id,p_payment_method_id,v_book.delivery_type) returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.create_book_request(uuid,text,text) from public, anon, authenticated;

create or replace function public.approve_book_request(p_request_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_request public.book_purchase_requests; v_book_id uuid; v_id uuid;
begin
  if not public.is_admin() then raise exception 'admin required'; end if;
  select book_id into v_book_id from public.book_purchase_requests where id=p_request_id and status='pending';
  perform 1 from public.books where id=v_book_id for share;
  if not found then raise exception 'request unavailable'; end if;
  -- Book deletion also locks parent before clearing request references.
  select * into v_request from public.book_purchase_requests where id=p_request_id and book_id=v_book_id for update;
  if not found or v_request.status<>'pending' then raise exception 'request unavailable'; end if;
  perform public.lock_book_entitlement(v_request.student_id,v_request.book_id);
  insert into public.book_purchases(student_id,book_id,historical_book_id,book_title,request_id,delivery_type)
    values(v_request.student_id,v_request.book_id,v_request.book_id,v_request.book_title,v_request.id,v_request.delivery_type)
  on conflict(student_id,historical_book_id) do update
    set book_id=excluded.book_id, book_title=excluded.book_title, request_id=excluded.request_id,
      purchased_at=now(), delivery_type=excluded.delivery_type, grant_source='purchase', revoked_at=null
    where public.book_purchases.revoked_at is not null returning id into v_id;
  if v_id is null then raise exception 'book already owned'; end if;
  update public.book_purchase_requests set status='approved', reviewed_at=now() where id=p_request_id;
  return v_id;
end $$;

create function public.admin_grant_book(p_student_id uuid,p_book_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_book public.books; v_grade text; v_id uuid;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  select grade_id into v_grade from public.profiles where id=p_student_id and role='student' for share;
  if not found then raise exception 'student missing'; end if;
  select * into v_book from public.books where id=p_book_id for share;
  if not found then raise exception 'invalid book'; end if;
  if v_book.grade_id is not null and v_book.grade_id is distinct from v_grade then
    raise exception 'student grade mismatch' using errcode='22023';
  end if;
  perform public.lock_book_entitlement(p_student_id,p_book_id);
  if exists(select from public.book_purchase_requests where student_id=p_student_id and book_id=p_book_id and status='pending') then
    raise exception 'pending book request exists' using errcode='23505';
  end if;
  insert into public.book_purchases(student_id,book_id,historical_book_id,book_title,delivery_type,grant_source)
    values(p_student_id,p_book_id,p_book_id,v_book.title,v_book.delivery_type,'manual')
  on conflict(student_id,historical_book_id) do update
    set book_id=excluded.book_id,book_title=excluded.book_title,request_id=null,purchased_at=now(),
      delivery_type=excluded.delivery_type,grant_source='manual',revoked_at=null
    where public.book_purchases.revoked_at is not null returning id into v_id;
  if v_id is null then raise exception 'book already owned'; end if;
  insert into public.admin_access_events(action,actor_id,student_id,resource_id,details)
    values('book_granted',auth.uid(),p_student_id,p_book_id,jsonb_build_object('purchaseId',v_id,'format',v_book.delivery_type));
  return v_id;
end $$;

create function public.admin_revoke_book(p_student_id uuid,p_book_id uuid,p_request_id uuid default null) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_purchase public.book_purchases;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  perform public.lock_book_entitlement(p_student_id,p_book_id);
  update public.book_purchases set revoked_at=now()
    where student_id=p_student_id and historical_book_id=p_book_id and revoked_at is null
      and (p_request_id is null or request_id=p_request_id) returning * into v_purchase;
  if not found then return false; end if;
  insert into public.admin_access_events(action,actor_id,student_id,resource_id,details)
    values('book_revoked',auth.uid(),p_student_id,p_book_id,jsonb_build_object('purchaseId',v_purchase.id,
      'requestId',v_purchase.request_id,'format',v_purchase.delivery_type,'source',v_purchase.grant_source));
  return true;
end $$;

revoke all on function public.admin_book_drive_file(uuid),public.save_book_delivery(uuid,jsonb,text),
  public.owned_book_download(uuid),public.admin_grant_book(uuid,uuid),public.admin_revoke_book(uuid,uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.admin_book_drive_file(uuid),public.save_book_delivery(uuid,jsonb,text),
  public.owned_book_download(uuid),public.admin_grant_book(uuid,uuid),public.admin_revoke_book(uuid,uuid,uuid)
  to authenticated;

create or replace function public.admin_books_page(p_search text default '',p_grade text default 'all',p_availability text default 'all',p_page integer default 1,p_size integer default 9)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_count bigint;v_rows jsonb;v_page int:=greatest(1,coalesce(p_page,1));v_size int:=greatest(1,least(100,coalesce(p_size,9)));
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 select count(*) into v_count from public.books b where
 (coalesce(p_search,'')='' or b.title ilike '%'||p_search||'%' or b.id::text ilike '%'||p_search||'%')
 and (p_grade='all' or b.grade_id=p_grade) and (p_availability='all' or b.availability=p_availability);
 v_page:=least(v_page,greatest(1,ceil(v_count::numeric/v_size)::integer));
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id),'[]'::jsonb) into v_rows from (
  select b.id,b.title,b.description,b.grade_id as "gradeId",b.category,b.price,b.image_url as image,b.availability,b.created_at,b.delivery_type as "deliveryType",
    (select count(*) from public.book_purchases o where o.historical_book_id=b.id and o.revoked_at is null) as "buyersCount",
    (select count(*) from public.book_purchase_requests r where r.book_id=b.id) as "requestsCount"
  from public.books b where
  (coalesce(p_search,'')='' or b.title ilike '%'||p_search||'%' or b.id::text ilike '%'||p_search||'%')
  and (p_grade='all' or b.grade_id=p_grade) and (p_availability='all' or b.availability=p_availability)
  order by b.created_at desc, b.id limit v_size offset (v_page-1)::bigint*v_size
 ) x;
 return jsonb_build_object('rows',v_rows,'total',v_count,'page',v_page,'pageSize',v_size,'pageCount',ceil(v_count::numeric/v_size)::integer);
end $$;

notify pgrst, 'reload schema';
commit;
