# مرجع أسماء المتغيرات — لا تضف القيم هنا

## `.env.local` — بيانات Frontend عامة

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_CLOUDINARY_CLOUD_NAME`

## Supabase Edge Secrets — بيانات سيرفر سرية

- `FIREBASE_PROJECT_ID`
- `FIREBASE_STORAGE_BUCKET`
- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY`
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_ADMIN_CHAT_ID`
- `TELEGRAM_ADMIN_USER_ID`
- `TELEGRAM_WEBHOOK_SECRET`
- `NOTIFICATION_JOB_SECRET`
- `PUBLIC_SITE_URL`
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REFRESH_TOKEN`
- `LOGIN_RATE_LIMIT_SALT`

Supabase يدير `SUPABASE_URL` و`SUPABASE_ANON_KEY` و`SUPABASE_SERVICE_ROLE_KEY` بوظائف Edge. لا تحاول تعيينها كأسرار مخصصة ولا تضع Service Role في Frontend.

**كل الأسرار يجب أن تكون خارج الكود وخارج Git.**
