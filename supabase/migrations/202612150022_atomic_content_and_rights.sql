begin;

create function public.move_content_item(p_kind text,p_id uuid,p_direction text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_table text;
  v_parent_table text;
  v_parent_column text;
  v_parent uuid;
  v_ids uuid[];
  v_from integer;
  v_to integer;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  if p_direction not in ('up','down') or p_direction is null then raise exception 'invalid movement' using errcode='22023'; end if;
  case p_kind
    when 'units' then v_table:='units'; v_parent_table:='courses'; v_parent_column:='course_id';
    when 'lessons' then v_table:='lessons'; v_parent_table:='units'; v_parent_column:='unit_id';
    when 'questions' then v_table:='questions'; v_parent_table:='exams'; v_parent_column:='exam_id';
    else raise exception 'invalid movement' using errcode='22023';
  end case;
  execute format('select %I from public.%I where id=$1',v_parent_column,v_table) into v_parent using p_id;
  if v_parent is null then return false; end if;
  execute format('select id from public.%I where id=$1 for update',v_parent_table) using v_parent;
  execute format('select array_agg(id order by position,id) from public.%I where %I=$1',v_table,v_parent_column)
    into v_ids using v_parent;
  v_from:=array_position(v_ids,p_id);
  v_to:=v_from+case when p_direction='up' then -1 else 1 end;
  if v_from is null or v_to<1 or v_to>cardinality(v_ids) then return false; end if;
  v_ids[v_from]:=v_ids[v_to];
  v_ids[v_to]:=p_id;
  execute format('update public.%I t set position=a.position::integer from unnest($1) with ordinality a(id,position)
    where t.id=a.id and t.position is distinct from a.position::integer',v_table) using v_ids;
  return true;
end;
$$;

create table public.exam_question_imports (
  exam_id uuid not null references public.exams(id) on delete cascade,
  operation_id uuid not null,
  digest bytea not null,
  imported_count integer not null,
  primary key(exam_id,operation_id)
);
alter table public.exam_question_imports enable row level security;
revoke all on public.exam_question_imports from public,anon,authenticated,service_role;

create function public.import_exam_questions(p_exam_id uuid,p_operation_id uuid,p_rows jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare
  v_item jsonb;
  v_type text;
  v_size integer;
  v_digest bytea;
  v_existing public.exam_question_imports;
  v_group jsonb;
  v_count integer:=0;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  if p_operation_id is null or jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text)>4194304 then
    raise exception 'invalid import payload' using errcode='22023';
  end if;
  v_size:=jsonb_array_length(p_rows);
  if v_size not between 1 and 5000 then raise exception 'invalid import count' using errcode='22023'; end if;
  v_digest:=sha256(convert_to(p_rows::text,'UTF8'));
  perform 1 from public.exams where id=p_exam_id for update;
  if not found then raise exception 'exam unavailable'; end if;
  select * into v_existing from public.exam_question_imports where exam_id=p_exam_id and operation_id=p_operation_id;
  if found then
    if v_existing.digest<>v_digest then raise exception 'import id already used' using errcode='22023'; end if;
    return v_existing.imported_count;
  end if;
  for v_item in select value from jsonb_array_elements(p_rows) loop
    v_type:=v_item->>'type';
    if jsonb_typeof(v_item) is distinct from 'object' or v_item ?| array['id','order']
      or v_type is null or v_type not in ('essay','true-false','multiple-choice')
      or jsonb_typeof(v_item->'question') is distinct from 'string'
      or char_length(btrim(v_item->>'question')) not between 1 and 4000
      or jsonb_typeof(v_item->'score') is distinct from 'number'
      or (v_item->>'score')::numeric<=0 or (v_item->>'score')::numeric>1000 then
      raise exception 'invalid imported question' using errcode='22023';
    end if;
    if v_type='true-false' and jsonb_typeof(v_item->'correctAnswer') is distinct from 'boolean' then
      raise exception 'invalid imported answer' using errcode='22023';
    end if;
    if v_type='multiple-choice' then
      if jsonb_typeof(v_item->'options') is distinct from 'array'
        or jsonb_typeof(v_item->'correctAnswer') is distinct from 'number' then
        raise exception 'invalid imported answer' using errcode='22023';
      end if;
      if jsonb_array_length(v_item->'options') not between 2 and 20
        or (v_item->>'correctAnswer')::numeric<0
        or (v_item->>'correctAnswer')::numeric>=jsonb_array_length(v_item->'options')
        or (v_item->>'correctAnswer')::numeric<>trunc((v_item->>'correctAnswer')::numeric)
        or exists(select 1 from jsonb_array_elements(v_item->'options') o where jsonb_typeof(o) is distinct from 'string'
          or char_length(btrim(o #>> '{}')) not between 1 and 1000) then
        raise exception 'invalid imported options' using errcode='22023';
      end if;
    end if;
  end loop;
  for v_group in select jsonb_agg(value order by ordinality)
    from jsonb_array_elements(p_rows) with ordinality group by (ordinality-1)/200 order by (ordinality-1)/200
  loop
    v_count:=v_count+(select count(*) from public.save_questions(p_exam_id,v_group));
  end loop;
  insert into public.exam_question_imports values(p_exam_id,p_operation_id,v_digest,v_count);
  return v_count;
end;
$$;

create or replace function public.can_access_lesson(p_lesson uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select public.account_can_use_protected_resources() and (public.is_admin() or exists(
    select from public.lessons l join public.units u on u.id=l.unit_id
    join public.courses c on c.id=u.course_id
    where l.id=p_lesson and c.published and (public.is_enrolled(c.id) or exists(
      select from public.lesson_access a where a.lesson_id=l.id and a.course_id=c.id and a.student_id=(select auth.uid())))));
$$;

alter table public.book_purchases add column ownership_version uuid not null default gen_random_uuid();
create function public.rotate_book_ownership_version() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.revoked_at is not null and new.revoked_at is null then new.ownership_version:=gen_random_uuid(); end if;
  return new;
end;
$$;
revoke all on function public.rotate_book_ownership_version() from public,anon,authenticated;
create trigger rotate_book_ownership_version before update of revoked_at on public.book_purchases
  for each row execute function public.rotate_book_ownership_version();

create function public.admin_revoke_book_version(
  p_student_id uuid,p_book_id uuid,p_version uuid
) returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  perform public.lock_book_entitlement(p_student_id,p_book_id);
  if not exists(select 1 from public.book_purchases where student_id=p_student_id and historical_book_id=p_book_id
    and ownership_version=p_version and revoked_at is null) then return false; end if;
  return public.admin_revoke_book(p_student_id,p_book_id,null);
end;
$$;

create table public.enrollment_extension_requests (
  enrollment_id uuid not null references public.enrollments(id) on delete cascade,
  operation_id uuid not null,
  days integer not null,
  expected_end timestamptz not null,
  primary key(enrollment_id,operation_id)
);
alter table public.enrollment_extension_requests enable row level security;
revoke all on public.enrollment_extension_requests from public,anon,authenticated,service_role;

create or replace function public.extend_enrollment(p_enrollment_id uuid,p_days integer) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.is_admin() or p_days is null or p_days not between 1 and 365 then raise exception 'not allowed'; end if;
  update public.enrollments set ends_at=greatest(ends_at,now())+make_interval(days=>p_days)
    where id=p_enrollment_id and status='active';
  if not found then raise exception 'enrollment ended or missing' using errcode='22023'; end if;
end;
$$;

create function public.extend_enrollment_once(p_enrollment_id uuid,p_days integer,p_expected_end timestamptz,p_operation_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_enrollment public.enrollments; v_prior public.enrollment_extension_requests;
begin
  if not public.is_admin() then raise exception 'admin required' using errcode='42501'; end if;
  if p_operation_id is null or p_expected_end is null or p_days is null or p_days not between 1 and 365 then
    raise exception 'invalid extension' using errcode='22023';
  end if;
  select * into v_enrollment from public.enrollments where id=p_enrollment_id for update;
  if not found then raise exception 'enrollment ended or missing' using errcode='22023'; end if;
  select * into v_prior from public.enrollment_extension_requests where enrollment_id=p_enrollment_id and operation_id=p_operation_id;
  if found then
    if v_prior.days<>p_days or v_prior.expected_end<>p_expected_end then raise exception 'extension id already used' using errcode='22023'; end if;
    return;
  end if;
  if v_enrollment.status<>'active' or v_enrollment.ends_at<>p_expected_end then
    raise exception 'enrollment changed' using errcode='22023';
  end if;
  perform public.extend_enrollment(p_enrollment_id,p_days);
  insert into public.enrollment_extension_requests values(p_enrollment_id,p_operation_id,p_days,p_expected_end);
end;
$$;

revoke all on function public.move_content_item(text,uuid,text),public.import_exam_questions(uuid,uuid,jsonb),
  public.admin_revoke_book_version(uuid,uuid,uuid),public.extend_enrollment_once(uuid,integer,timestamptz,uuid)
  from public,anon,authenticated;
grant execute on function public.move_content_item(text,uuid,text),public.import_exam_questions(uuid,uuid,jsonb),
  public.admin_revoke_book_version(uuid,uuid,uuid),public.extend_enrollment_once(uuid,integer,timestamptz,uuid)
  to authenticated;
notify pgrst,'reload schema';
commit;
