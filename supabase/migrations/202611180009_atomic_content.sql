-- Atomic writes of course and plan prices and of lesson/media content.
-- Unlike two independent browser requests, a failed price/media write rolls
-- back the entire operation in one PostgreSQL transaction.
create or replace function public.save_course(p_course_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_plan jsonb;v_price numeric;v_slug text;v_title text;
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 if jsonb_typeof(p_payload)<>'object' then raise exception 'invalid payload';end if;
 v_title=nullif(btrim(p_payload->>'title'),'');
 if v_title is null then raise exception 'course title required';end if;
 if p_course_id is null then
  v_slug=coalesce(nullif(p_payload->>'slug',''),'course-'||gen_random_uuid()::text);
  insert into public.courses(slug,title,description,grade_id,duration_label,image_url,image_public_id,published)
  values(v_slug,v_title,coalesce(p_payload->>'description',''),nullif(p_payload->>'grade',''),
         p_payload->>'duration',nullif(p_payload->>'image',''),nullif(p_payload->>'imagePublicId',''),
         coalesce((p_payload->>'published')::boolean,false)) returning id into v_id;
 else
  update public.courses set title=v_title,
   description=coalesce(p_payload->>'description',''),grade_id=nullif(p_payload->>'grade',''),
   duration_label=p_payload->>'duration',image_url=nullif(p_payload->>'image',''),
   image_public_id=nullif(p_payload->>'imagePublicId',''),published=coalesce((p_payload->>'published')::boolean,false)
  where id=p_course_id returning id into v_id;
  if v_id is null then raise exception 'course not found';end if;
 end if;
 if jsonb_typeof(p_payload->'subscriptionPlans') <> 'array'
 or jsonb_array_length(p_payload->'subscriptionPlans')<>2 then raise exception 'both plans required';end if;
 for v_plan in select value from jsonb_array_elements(p_payload->'subscriptionPlans') loop
  if v_plan->>'id' not in ('monthly','term') or nullif(v_plan->>'price','') is null then raise exception 'invalid plan';end if;
  v_price=(v_plan->>'price')::numeric;
  if v_price<0 or v_price>1000000 then raise exception 'invalid price';end if;
  insert into public.course_plans(course_id,plan_key,name,price,currency)
  values(v_id,v_plan->>'id',coalesce(v_plan->>'name',v_plan->>'id'),v_price,'EGP')
  on conflict(course_id,plan_key) do update set name=excluded.name,price=excluded.price;
 end loop;
 return v_id;
end $$;

create or replace function public.save_lesson(p_lesson_id uuid,p_unit_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_title text;
begin
 if not public.is_admin() then raise exception 'admin required';end if;
 v_title=nullif(btrim(p_payload->>'title'),'');if v_title is null then raise exception 'lesson title required';end if;
 if p_lesson_id is null then
  if not exists(select 1 from public.units where id=p_unit_id) then raise exception 'unit not found';end if;
  insert into public.lessons(unit_id,title,duration_label,description,position)
  values(p_unit_id,v_title,nullif(p_payload->>'duration',''),p_payload->>'description',coalesce((p_payload->>'order')::integer,0))
  returning id into v_id;
 else
  update public.lessons set title=v_title,duration_label=nullif(p_payload->>'duration',''),
  description=p_payload->>'description',position=coalesce((p_payload->>'order')::integer,position)
  where id=p_lesson_id returning id into v_id;
  if v_id is null then raise exception 'lesson not found';end if;
 end if;
 insert into public.lesson_media(lesson_id,video_url,material_url,material_title)
 values(v_id,nullif(p_payload->>'videoUrl',''),nullif(p_payload->>'materialUrl',''),nullif(p_payload->>'materialTitle',''))
 on conflict(lesson_id) do update set video_url=excluded.video_url,material_url=excluded.material_url,material_title=excluded.material_title;
 return v_id;
end $$;
revoke all on function public.save_course(uuid,jsonb),public.save_lesson(uuid,uuid,jsonb) from public,anon;
grant execute on function public.save_course(uuid,jsonb),public.save_lesson(uuid,uuid,jsonb) to authenticated;
