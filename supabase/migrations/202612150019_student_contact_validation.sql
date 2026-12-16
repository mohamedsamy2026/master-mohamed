begin;

create function public.validate_student_contact()
returns trigger language plpgsql set search_path='' as $$
declare v_signup boolean := tg_op='INSERT';
begin
  if new.role<>'student' then return new; end if;
  if (v_signup or new.name is distinct from old.name) and (
    char_length(btrim(new.name)) not between 3 and 100
    or btrim(new.name) !~ '^[A-Za-zء-غف-يٱآأإةىـَ-ْ ''’-]+$'
    or new.name !~ '[A-Za-zء-غف-يٱآأإةى]'
  ) then raise exception 'invalid student name' using errcode='22023'; end if;
  if v_signup then
    if new.phone is null or new.phone !~ '^01[0125][0-9]{8}$' then
      raise exception 'invalid student phone' using errcode='22023';
    end if;
    if new.guardian_phone is null or new.guardian_phone !~ '^01[0125][0-9]{8}$' then
      raise exception 'invalid guardian phone' using errcode='22023';
    end if;
  else
    if new.phone is distinct from old.phone and new.phone is not null and new.phone !~ '^\+?[0-9]{8,15}$' then
      raise exception 'invalid student phone' using errcode='22023';
    end if;
    if new.guardian_phone is distinct from old.guardian_phone and new.guardian_phone is not null
       and new.guardian_phone !~ '^\+?[0-9]{8,15}$' then
      raise exception 'invalid guardian phone' using errcode='22023';
    end if;
  end if;
  if (v_signup or row(new.phone,new.guardian_phone) is distinct from row(old.phone,old.guardian_phone))
     and new.phone=new.guardian_phone then
    raise exception 'same guardian phone' using errcode='22023';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_student_contact() from public,anon,authenticated;
create trigger validate_student_contact before insert or update of name,phone,guardian_phone on public.profiles
  for each row execute function public.validate_student_contact();
commit;
