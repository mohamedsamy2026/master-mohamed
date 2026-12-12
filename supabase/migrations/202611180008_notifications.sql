-- Claim notification jobs transactionally to prevent concurrent workers from
-- sending the same pending notification. Telegram itself has no exactly-once
-- delivery guarantee if a worker crashes immediately after a successful send.
create or replace function public.claim_notification_jobs(p_limit integer default 20)
returns setof public.notification_outbox language sql volatile security definer set search_path='' as $$
 update public.notification_outbox n
 set attempts=n.attempts+1,next_attempt_at=now()+interval '3 minutes'
 from (select id from public.notification_outbox
       where delivered_at is null and next_attempt_at<=now()
       order by created_at for update skip locked limit least(greatest(coalesce(p_limit,20),1),30)) as jobs
 where n.id=jobs.id and n.delivered_at is null returning n.*;
$$;
revoke all on function public.claim_notification_jobs(integer) from public,anon,authenticated;
grant execute on function public.claim_notification_jobs(integer) to service_role;

-- Restrict current users from editing their roles or changing their email
-- independently of Supabase Auth. The sync trigger below updates email only
-- when auth.users changes after provider-side verification.
create or replace function public.sync_profile_email_from_auth() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.email is distinct from old.email then
   update public.profiles set email=new.email where id=new.id;
 end if;
 return new;
end $$;
create trigger sync_profile_email after update of email on auth.users
for each row execute function public.sync_profile_email_from_auth();
revoke all on function public.sync_profile_email_from_auth() from public,anon,authenticated;
