REVOKE EXECUTE ON FUNCTION public.queue_book_notice()
FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.queue_essay_notice()
FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.queue_subscription_notice()
FROM PUBLIC, anon, authenticated;

-- The platform helper can be absent when replaying on plain PostgreSQL.
DO $$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated';
  END IF;
END;
$$;
