-- The course index carries no media. Recheck entitlement on every lesson open.
create function public.student_lesson_context(p_course_id uuid, p_lesson_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_enrolled boolean;
  v_granted boolean;
  v_media jsonb;
begin
  if v_uid is null then raise exception 'login required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.lessons l
    join public.units u on u.id = l.unit_id
    join public.courses c on c.id = u.course_id
    where l.id = p_lesson_id and c.id = p_course_id and c.published
  ) then
    return jsonb_build_object('enrolled', false, 'granted', false, 'media', null);
  end if;

  v_enrolled := public.is_enrolled(p_course_id);
  v_granted := exists (select 1 from public.lesson_access
    where student_id = v_uid and course_id = p_course_id and lesson_id = p_lesson_id);
  if v_enrolled or v_granted then
    select jsonb_build_object('videoUrl',video_url, 'materialUrl',material_url, 'materialTitle',material_title)
    into v_media from public.lesson_media where lesson_id = p_lesson_id;
  end if;
  return jsonb_build_object('enrolled',v_enrolled, 'granted',v_granted, 'media',v_media);
end $$;
revoke all on function public.student_lesson_context(uuid, uuid) from public, anon, authenticated;
grant execute on function public.student_lesson_context(uuid, uuid) to authenticated;

-- Keep the original public RLS checks for both sources. Expose only the two
-- contact fields used by the footer and support page.
create function public.public_contact_links() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'telegramUrl', (select value #>> '{}' from public.app_settings where key = 'telegram_url'),
    'supportWhatsApp', (select support_whatsapp from public.payment_methods
      where is_active order by id limit 1)
  );
$$;
revoke all on function public.public_contact_links() from public, anon, authenticated;
grant execute on function public.public_contact_links() to anon, authenticated;
