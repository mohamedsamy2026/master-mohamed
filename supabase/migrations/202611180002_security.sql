-- All tables deny access by default unless an explicit policy is present.
do $$ declare t text; begin foreach t in array array['grades','profiles','app_settings','payment_methods','courses','course_plans','units','lessons','lesson_media','exams','questions','question_answers','exam_attempts','attempt_answers','subscription_requests','enrollments','lesson_access','books','book_purchase_requests','book_purchases','notification_outbox'] loop execute format('alter table public.%I enable row level security',t); end loop; end $$;
-- Admin management rights, applied one table at a time. Avoid exposing outbox to browsers.
do $$ declare t text; begin foreach t in array array['grades','profiles','app_settings','payment_methods','courses','course_plans','units','lessons','lesson_media','exams','questions','question_answers','exam_attempts','attempt_answers','subscription_requests','enrollments','lesson_access','books','book_purchase_requests','book_purchases'] loop execute format('create policy admin_all on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))',t); end loop; end $$;
create policy read_grades on public.grades for select to anon,authenticated using (true);
create policy public_settings on public.app_settings for select to anon,authenticated using (key in ('telegram_url','master_display_name'));
create policy active_payment on public.payment_methods for select to anon,authenticated using (is_active);
create policy published_courses on public.courses for select to anon,authenticated using (published);
create policy plans_published on public.course_plans for select to anon,authenticated using (exists(select 1 from public.courses where id=course_id and published));
create policy units_published on public.units for select to anon,authenticated using (exists(select 1 from public.courses where id=course_id and published));
create policy lessons_published on public.lessons for select to anon,authenticated using (exists(select 1 from public.units u join public.courses c on c.id=u.course_id where u.id=unit_id and c.published));
create policy public_books on public.books for select to anon,authenticated using (true);
create policy student_profile_read on public.profiles for select to authenticated using (id=(select auth.uid()));
create policy student_profile_update on public.profiles for update to authenticated using (id=(select auth.uid())) with check (id=(select auth.uid()));
create policy student_exam_read on public.exams for select to authenticated using (published and (select public.is_enrolled(course_id)));
-- Questions and correct answers are deliberately accessible only via RPC filtered to safe fields.
create policy student_attempt_read on public.exam_attempts for select to authenticated using (student_id=(select auth.uid()));
-- Attempt answers deliberately restricted to admins: essay and answer review can leak answer keys.
create policy student_sub_requests_read on public.subscription_requests for select to authenticated using(student_id=(select auth.uid()));
create policy student_book_requests_read on public.book_purchase_requests for select to authenticated using(student_id=(select auth.uid()));
create policy student_enrollment_read on public.enrollments for select to authenticated using(student_id=(select auth.uid()));
create policy student_lesson_access_read on public.lesson_access for select to authenticated using(student_id=(select auth.uid()));
create policy student_books_owned_read on public.book_purchases for select to authenticated using(student_id=(select auth.uid()));
-- Harden function search paths and restrict introspection of private helper functions.
revoke all on function public.create_profile_on_signup() from public,anon,authenticated;
revoke all on function public.protect_profile() from public,anon,authenticated;
revoke all on function public.check_transaction_unique() from public,anon,authenticated;
revoke all on function public.prevent_ungraded_exam_delete() from public,anon,authenticated;
