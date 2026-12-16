begin;

create table public.approved_transfer_references (
  reference_digest bytea primary key check(octet_length(reference_digest)=32)
);
alter table public.approved_transfer_references enable row level security;
revoke all on public.approved_transfer_references from public,anon,authenticated,service_role;

insert into public.approved_transfer_references(reference_digest)
select sha256(convert_to(btrim(transaction_id),'UTF8')) from public.subscription_requests where status='approved'
union
select sha256(convert_to(btrim(transaction_id),'UTF8')) from public.book_purchase_requests where status='approved';

alter table public.subscription_requests drop constraint subscription_requests_transaction_id_key;
alter table public.book_purchase_requests drop constraint book_purchase_requests_transaction_id_key;
create unique index active_subscription_transfer_ref on public.subscription_requests(transaction_id) where status<>'rejected';
create unique index active_book_transfer_ref on public.book_purchase_requests(transaction_id) where status<>'rejected';

create or replace function public.check_transaction_unique()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_digest bytea;
begin
  new.transaction_id := btrim(new.transaction_id);
  if new.transaction_id='' then raise exception 'transaction id is required'; end if;
  if tg_op='UPDATE' and old.status='approved' then
    if new.transaction_id is distinct from old.transaction_id then
      raise exception 'approved transaction id is immutable';
    end if;
    if new.status='approved' then return new; end if;
  end if;
  if new.status='rejected' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.transaction_id,100));
  v_digest := sha256(convert_to(new.transaction_id,'UTF8'));
  if exists(select 1 from public.approved_transfer_references where reference_digest=v_digest)
    or (tg_table_name='subscription_requests' and exists(
      select 1 from public.book_purchase_requests where transaction_id=new.transaction_id and status<>'rejected'))
    or (tg_table_name='book_purchase_requests' and exists(
      select 1 from public.subscription_requests where transaction_id=new.transaction_id and status<>'rejected')) then
    raise exception 'transaction id already used' using errcode='23505';
  end if;
  if new.status='approved' then
    insert into public.approved_transfer_references(reference_digest) values(v_digest);
  end if;
  return new;
end;
$$;

drop trigger unique_sub_transaction on public.subscription_requests;
drop trigger unique_book_transaction on public.book_purchase_requests;
create trigger unique_sub_transaction before insert or update of transaction_id,status on public.subscription_requests
  for each row execute function public.check_transaction_unique();
create trigger unique_book_transaction before insert or update of transaction_id,status on public.book_purchase_requests
  for each row execute function public.check_transaction_unique();

revoke all on function public.check_transaction_unique() from public,anon,authenticated;
commit;
