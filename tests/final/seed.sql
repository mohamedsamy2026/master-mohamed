\set ON_ERROR_STOP on
do $$ begin if current_database() !~ '^alghazi_dev_[a-z0-9_]+$' then raise exception 'disposable fixture database required'; end if; end $$;
insert into auth.users(id,email,raw_user_meta_data) values
 ('10000000-0000-0000-0000-000000000001','student-a@example.invalid','{"name":"Synthetic A","phone":"01000000001","guardian_phone":"01100000001"}'),
 ('10000000-0000-0000-0000-000000000002','student-b@example.invalid','{"name":"Synthetic B","phone":"01000000002","guardian_phone":"01100000002"}'),
 ('10000000-0000-0000-0000-000000000099','admin@example.invalid','{"name":"Synthetic admin","phone":"01000000003","guardian_phone":"01100000003"}');
update public.profiles set role='admin' where id='10000000-0000-0000-0000-000000000099';
insert into public.courses(id,slug,title,published) values
 ('20000000-0000-0000-0000-000000000001','final-fixture','Synthetic history',true);
insert into public.course_plans(course_id,plan_key,name,price) values
 ('20000000-0000-0000-0000-000000000001','monthly','Monthly',90),
 ('20000000-0000-0000-0000-000000000001','term','Term',120);
insert into public.units(id,course_id,title) values
 ('21000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Fixture unit');
insert into public.lessons(id,unit_id,title) values
 ('22000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','Fixture lesson');
insert into public.lesson_media(lesson_id,video_url) values
 ('22000000-0000-0000-0000-000000000001','https://example.invalid/private-fixture');
insert into public.books(id,title,price) values ('30000000-0000-0000-0000-000000000001','Fixture book',42);
insert into public.payment_methods(id,name,is_active) values ('fixture','Synthetic payment',true);
insert into public.exams(id,course_id,title,duration_minutes,published,starts_at,ends_at) values
 ('40000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Legacy flow',30,true,now()-interval '1 hour',now()+interval '1 day'),
 ('40000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','Deadline flow',30,true,now()-interval '1 hour',now()+interval '1 day'),
 ('40000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001','Load test',90,true,now()-interval '1 hour',now()+interval '1 day');
insert into public.questions(id,exam_id,type,body,score)
select ('50000000-0000-0000-0000-' || right(id::text,12))::uuid,id,'true-false','Synthetic question',2 from public.exams;
insert into public.question_answers(question_id,correct_answer) select id,'true'::jsonb from public.questions;
insert into public.enrollments(student_id,course_id,plan_key,ends_at) values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','monthly',now()+interval '1 day');
