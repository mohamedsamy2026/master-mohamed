# خطوات الإعداد على Windows — مشروع الغازي

> ابدأ على حسابات **تجريبية** فقط. وجود الملفات لا يثبت نجاح الـBackend قبل الاختبار. لا ترسل مفاتيح سرية في المحادثة ولا ترفع `.env*` إلى Git.

## 1. المتطلبات

- Node.js (الإصدار الذي يدعمه Vite حسب `package.json`).
- Supabase CLI لتطبيق migrations ونشر Edge Functions.
- Firebase CLI لنشر القواعد، وحساب Google/Firebase مفعل فيه Firestore وStorage.
- مشروع Supabase تجريبي فارغ، حساب Cloudinary، بوت Telegram من BotFather.

افتح PowerShell في فولدر المشروع:

```powershell
node scripts/check-project.mjs
npm install
Copy-Item .env.example .env.local
npm run build
```

تأكد من وجود `src/` و`supabase/` و`firebase/` قبل المتابعة.

## 2. Supabase

أنشئ مشروعًا **DEV** من لوحة Supabase. افتح Project Settings → API وخذ Project URL والمفتاح العام (anon / publishable وفق توافق إصدار SDK). ضع القيم العامة فقط في `.env.local` بالأسماء المحددة.

بعد تسجيل الدخول إلى Supabase CLI:

```powershell
supabase login
supabase link --project-ref YOUR_DEV_PROJECT_REF
supabase db push
```

> `supabase db push` ينفّذ ملفات `supabase/migrations` بالترتيب، ولا تنفّذ نفس الأوامر مرة ثانية يدويًا من SQL Editor. استخدم مشروعًا فارغًا أولًا.

بعد نجاح الجداول، نفّذ `supabase/seed.sql` يدويًا من SQL Editor. الملف `supabase/seed_demo.sql` اختياري للاختبار ولا ينشئ طلابًا وهميين.

سجّل طالب اختبار من الواجهة، ثم أنشئ حساب المدرس بالطريقة الموثقة؛ امنحه `admin` من SQL Editor بعد التأكد من UUID الصحيح.

## 3. أسرار Edge Functions

أنشئ `.env.secrets` محليًا، وضع فيه القيم **السيرفرية فقط** بحسب `docs/SECRETS_REFERENCE.md`، ولا تضع فيه أي اسم يبدأ بـ`SUPABASE_` لأن Supabase يدير متغيرات النظام دي بنفسه.

```powershell
supabase secrets set --env-file .env.secrets
supabase functions deploy chat-api
supabase functions deploy resolve-login
supabase functions deploy delete-student
supabase functions deploy cloudinary-sign
supabase functions deploy cloudinary-delete
supabase functions deploy storage-usage
supabase functions deploy telegram-webhook
supabase functions deploy telegram-notify
```

راجع `supabase/config.toml`: وظيفتا Telegram Webhook وNotify تستخدمان Secret Header بدل JWT، وباقي الوظائف الخاصة بالمستخدم تحتاج صلاحيات صحيحة. لا تنس ضبط `LOGIN_RATE_LIMIT_SALT` للدخول برقم الهاتف.

## 4. Firebase

أنشئ Firebase Project، فعّل Firestore وFirebase Storage، وجهّز Service Account مخصصًا للـBackend، وخزّن معلوماته في Supabase Edge Secrets لا في React.

من داخل فولدر المشروع، وبعد تثبيت Firebase CLI:

```powershell
firebase login
firebase use --add
firebase deploy --only firestore:rules,firestore:indexes,storage
```

قواعد Firebase ترفض الوصول المباشر من المتصفح عمدًا؛ رسائل الطلاب تُدار عبر `chat-api` بعد التحقق من Supabase JWT.

## 5. Cloudinary

من Cloudinary Dashboard احصل على Cloud Name العام وضعه في `.env.local`. ضع `CLOUDINARY_CLOUD_NAME` و`CLOUDINARY_API_KEY` و`CLOUDINARY_API_SECRET` في Edge Secrets. جرّب رفع صورة كورس واستبدالها وحذفها من حساب المدرس بعد تسجيل الدخول.

## 6. Telegram

من BotFather أنشئ بوتًا، ابدأ محادثة مع البوت من حساب المدرس، واستخرج `TELEGRAM_ADMIN_USER_ID` و`TELEGRAM_ADMIN_CHAT_ID`. خزّن التوكن والـIDs والـWebhook Secret في Edge Secrets. اربط Webhook باستخدام Bot API `setWebhook` وعنوان:

```
https://YOUR_DEV_PROJECT_REF.supabase.co/functions/v1/telegram-webhook
```

ضع `secret_token` مساويًا تمامًا لـ`TELEGRAM_WEBHOOK_SECRET`؛ اختبر رسالة طالب، زر «الرد على الطالب»، وReply وصور الطرفين.

تنبيهات الطلبات لا تصل تلقائيًا ما لم توجد جدولة تستدعي `telegram-notify` دوريًا عبر `x-job-secret: NOTIFICATION_JOB_SECRET`. جهّز Scheduler موثوقًا (من Supabase أو استضافة خارجية) وتأكد أنه لا يكشف السر. `PUBLIC_SITE_URL` هو رابط الواجهة المنشورة ويُستخدم في روابط الإشعارات.

## 7. Google Drive ومراقبة المساحة

استخدم Google OAuth لإذن قراءة بيانات التخزين فقط (Drive metadata readonly). ضع Client ID / Client Secret / Refresh Token في Edge Secrets، وجرب `storage-usage` من المدرس. بيانات Firebase المعروضة تعتمد على Cloud Monitoring وقد تتأخر ولا تشمل كل حصص Firestore.

## 8. التحقق قبل الإطلاق

- `npm run build` و`npm run lint` بدون مشكلات حرجة جديدة.
- تسجيل ودخول طالب ومدرس، والـRLS بعميل زائر وطالبين مختلفين.
- إرسال طلب اشتراك ومراجعته، وإشعار Telegram المباشر.
- تقديم الامتحان مرة واحدة، وتصحيح المقالي، وحذف الامتحان مع الاحتفاظ بالدرجة.
- حذف الكتاب مع حفظ ملكيته، وحذف المحادثات وصورها، وحذف الطالب.
- اختبارات سرعة/ضغط ومراقبة حدود خدمات الاستضافة.

**لا تستخدم بيانات طلاب حقيقيين قبل اجتياز كل الاختبارات على بيئة تجريبية.**
