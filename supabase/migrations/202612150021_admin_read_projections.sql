begin;

create function public.admin_delete_summary(p_kind text, p_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  if p_kind='course' then
    return (
      with target as (select id,title from public.courses where p_id is null or id=p_id),
      u as (select id from public.units where course_id in(select id from target)),
      e as (select id from public.exams where course_id in(select id from target))
      select jsonb_build_object(
        'title', (select title from target where id=p_id), 'coursesCount',(select count(*) from target),
        'unitsCount',(select count(*) from u),
        'lessonsCount',(select count(*) from public.lessons where unit_id in(select id from u)),
        'examsCount',(select count(*) from e),
        'questionsCount',(select count(*) from public.questions where exam_id in(select id from e)),
        'resultsCount',(select count(*) from public.exam_attempts where exam_id in(select id from e)),
        'enrollmentsCount',(select count(*) from public.enrollments where course_id in(select id from target)),
        'activeEnrollmentsCount',(select count(*) from public.enrollments where course_id in(select id from target) and status='active' and ends_at>now()),
        'requestsCount',(select count(*) from public.subscription_requests where course_id in(select id from target)),
        'lessonAccessCount',(select count(*) from public.lesson_access where course_id in(select id from target)))
    );
  elsif p_kind='exam' then
    return (
      with target as (select id,title from public.exams where p_id is null or id=p_id)
      select jsonb_build_object('title',(select title from target where id=p_id),'examsCount',(select count(*) from target),
        'questionsCount',(select count(*) from public.questions where exam_id in(select id from target)),
        'resultsCount',(select count(*) from public.exam_attempts where exam_id in(select id from target)))
    );
  elsif p_kind='unit' and p_id is not null then
    return (select jsonb_build_object('title',u.title,
      'lessonsCount',(select count(*) from public.lessons where unit_id=u.id),
      'examsCount',(select count(*) from public.exams where unit_id=u.id))
      from public.units u where u.id=p_id);
  elsif p_kind='book' then
    return (
      with target as (select id,title from public.books where p_id is null or id=p_id)
      select jsonb_build_object('title',(select title from target where id=p_id),'booksCount',(select count(*) from target),
        'buyersCount',(select count(*) from public.book_purchases where book_id in(select id from target) and revoked_at is null),
        'requestsCount',(select count(*) from public.book_purchase_requests where book_id in(select id from target)))
    );
  end if;
  raise exception 'invalid deletion preview' using errcode='22023';
end;
$$;

create function public.admin_results_summary(p_since timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  return (select jsonb_build_object('total',count(*),'needsGrading',count(*) filter(where status='needs_review'),
    'graded',count(*) filter(where status='graded'),'today',count(*) filter(where submitted_at>=p_since))
    from public.exam_attempts);
end;
$$;

create function public.admin_student_grant_options(p_student_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_grade text;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  select grade_id into v_grade from public.profiles where id=p_student_id and role='student';
  if not found then raise exception 'student not found'; end if;
  return jsonb_build_object(
    'courses',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'subscriptionPlans',
      coalesce((select jsonb_agg(jsonb_build_object('id',p.plan_key,'name',p.name,'price',p.price) order by p.plan_key)
      from public.course_plans p where p.course_id=c.id),'[]'::jsonb)) order by c.title,c.id)
      from public.courses c where c.grade_id is null or c.grade_id=v_grade),'[]'::jsonb),
    'books',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'title',b.title,'deliveryType',b.delivery_type)
      order by b.title,b.id) from public.books b where b.grade_id is null or b.grade_id=v_grade),'[]'::jsonb)
  );
end;
$$;

create table public.admin_seen_requests (
  admin_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  kind text not null check(kind in ('subscriptions','books')),
  primary key(admin_id,kind,request_id)
);
alter table public.admin_seen_requests enable row level security;
revoke all on public.admin_seen_requests from public,anon,authenticated,service_role;

create function public.mark_admin_requests_seen(p_kind text,p_ids uuid[])
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  if coalesce(cardinality(p_ids),0)>100 then raise exception 'too many receipts' using errcode='22023'; end if;
  if p_kind='subscriptions' then
    insert into public.admin_seen_requests
    select auth.uid(),id,p_kind from public.subscription_requests where id=any(p_ids) and status='pending'
    on conflict do nothing;
  elsif p_kind='books' then
    insert into public.admin_seen_requests
    select auth.uid(),id,p_kind from public.book_purchase_requests where id=any(p_ids) and status='pending'
    on conflict do nothing;
  else
    raise exception 'invalid counter' using errcode='22023';
  end if;
end;
$$;

create or replace function public.admin_unread_counts(p_seen text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_uid uuid:=auth.uid();
  v_sub_at timestamptz;
  v_book_at timestamptz;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  -- Legacy route hints are ignored. Only acknowledged request IDs become seen.
  select max(case when key='admin_seen_subscriptions_'||v_uid then (value #>> '{}')::timestamptz end),
         max(case when key='admin_seen_books_'||v_uid then (value #>> '{}')::timestamptz end)
    into v_sub_at,v_book_at from public.app_settings
    where key in ('admin_seen_subscriptions_'||v_uid,'admin_seen_books_'||v_uid) and (value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}T';
  return jsonb_build_object(
    'subscriptions',(select count(*) from public.subscription_requests r
      where r.status='pending' and r.created_at>coalesce(v_sub_at,'-infinity'::timestamptz)
      and not exists(select 1 from public.admin_seen_requests s where s.admin_id=v_uid and s.kind='subscriptions' and s.request_id=r.id)),
    'books',(select count(*) from public.book_purchase_requests r
      where r.status='pending' and r.created_at>coalesce(v_book_at,'-infinity'::timestamptz)
      and not exists(select 1 from public.admin_seen_requests s where s.admin_id=v_uid and s.kind='books' and s.request_id=r.id)),
    'needsGrading',(select count(*) from public.exam_attempts where status='needs_review'));
end;
$$;

revoke all on function public.admin_delete_summary(text,uuid),public.admin_results_summary(timestamptz),
  public.mark_admin_requests_seen(text,uuid[]) from public,anon,authenticated;
grant execute on function public.admin_delete_summary(text,uuid),public.admin_results_summary(timestamptz),
  public.mark_admin_requests_seen(text,uuid[]) to authenticated;
revoke all on function public.admin_student_grant_options(uuid) from public,anon,authenticated;
grant execute on function public.admin_student_grant_options(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
