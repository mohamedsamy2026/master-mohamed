-- Enable the intended RLS policies on installations created with automatic Data API grants disabled.
-- PostgreSQL table privileges are an outer gate; RLS still filters individual rows.
-- Never grant privileges on internal queues, login throttles or storage cache to browser roles.

-- Restrict table-wide operations that are not protected by row-level security.
revoke truncate, references, trigger on all tables in schema public from public, anon, authenticated;

-- Permissions required to use the public schema from client roles.
grant usage on schema public to anon, authenticated;

-- Public catalog: RLS separately filters published/active records and public setting keys.
grant select on table
  public.grades,
  public.app_settings,
  public.payment_methods,
  public.courses,
  public.course_plans,
  public.units,
  public.lessons,
  public.books
 to anon, authenticated;

-- Logged-in reads: private records are restricted to their owners, and admin-only
-- tables are protected by the admin_all policy (no student select policy).
grant select on table
  public.profiles,
  public.enrollments,
  public.lesson_access,
  public.exams,
  public.exam_attempts,
  public.attempt_answers,
  public.questions,
  public.question_answers,
  public.lesson_media,
  public.subscription_requests,
  public.book_purchase_requests,
  public.book_purchases
 to authenticated;

-- Admin content management, restricted at the row level by admin_all.
grant insert, update, delete on table
  public.grades,
  public.app_settings,
  public.payment_methods,
  public.courses,
  public.course_plans,
  public.units,
  public.lessons,
  public.lesson_media,
  public.exams,
  public.questions,
  public.question_answers,
  public.books
 to authenticated;

-- Profile edits by owner; protect_profile trigger also forbids owner changing role/id/email.
grant update on table public.profiles to authenticated;

-- Admin management of records created by server-side RPC functions.
-- Students have SELECT-only policies on their own records and no write policy.
grant update, delete on table
  public.enrollments,
  public.lesson_access,
  public.exam_attempts,
  public.attempt_answers,
  public.subscription_requests,
  public.book_purchase_requests,
  public.book_purchases
 to authenticated;

-- Do not expose the following internal tables through the browser roles.
revoke all on table
  public.notification_outbox,
  public.phone_login_limits,
  public.storage_usage_cache
 from public, anon, authenticated;

-- Server-only service role needs table access for Edge Functions and background jobs.
-- Its key must NEVER be included in frontend environment variables.
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;

-- Defensive restriction: never allow browser callers to truncate any table.
revoke truncate on all tables in schema public from public, anon, authenticated;
