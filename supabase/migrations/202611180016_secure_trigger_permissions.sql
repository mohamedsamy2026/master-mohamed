REVOKE EXECUTE ON FUNCTION public.queue_book_notice()
FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.queue_essay_notice()
FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.queue_subscription_notice()
FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.rls_auto_enable()
FROM PUBLIC, anon, authenticated;