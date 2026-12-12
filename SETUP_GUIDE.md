# دليل الربط خطوة بخطوة — منصة الغازي

هذا الدليل خاص بربط **نسخة تجريبية جديدة وفارغة**. لا تنفذ أوامر حذف/إعادة ضبط على قاعدة إنتاجية، ولا تنشر مفاتيحك في المحادثات أو داخل Git أو الكود الأمامي. راجع `README-START-HERE.md` و`IMPLEMENTATION_STATUS.md` أولًا.

## أ. تجهيز جهاز Windows

1. افتح فولدر `alghazi` في VS Code، ثم `Terminal > New Terminal`.
2. شغّل `node -v` و`npm -v`، ثم `node tests/check-project.mjs`.
3. شغّل `npm install` لتثبيت التبعيات وإنشاء `package-lock.json` جديد. **لا تستخدم `npm ci` أول مرة** لأن الحزمة لا تحتوي على ملف Lock معتمد مطابق للمكتبات الجديدة.
4. شغّل `npm run build` ثم `npm run lint`، وسجّل أي أخطاء قبل المتابعة؛ لا تستنتج نجاح الربط من ظهور صفحة Vite وحده.
5. انسخ `.env.example` إلى `.env.local`؛ اتركه فارغًا حتى تجهّز Supabase DEV. لا تنسخ `.env.admin.example` إلى ملف يقرأه Vite.

## ب. إنشاء Supabase تجريبي

1. افتح https://supabase.com/dashboard ثم أنشئ `New project` في مساحة حسابك، وكلمة مرور قاعدة بيانات قوية، ومنطقة ملائمة.
2. من إعدادات المشروع افتح قسم API/Connect وانسخ Project URL و**المفتاح العام anon/publishable المناسب للكود** إلى `.env.local`:

```env
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR-PUBLIC-ANON-KEY
VITE_CLOUDINARY_CLOUD_NAME=YOUR-CLOUD-NAME
```

3. ثبّت Supabase CLI بالطريقة المدعومة في موقع Supabase. من Terminal شغّل `supabase login`، ثم `supabase link --project-ref YOUR_DEV_PROJECT_REF`.
4. راجع جميع ملفات `supabase/migrations/` بالترتيب الرقمي؛ عددها قد يزيد مع تحديث المشروع. **لا تُطبقها على مشروع موجود به جداول بنفس الأسماء**.
5. بعد التأكد من مشروع DEV الفارغ نفّذ `supabase db push` وراجع تقرير CLI. إذا فشل Migration واحد، أصلح السبب قبل تشغيل الباقي. ملف `supabase/seed.sql` يُطبق يدويًا في SQL Editor أو عبر أدوات ترحيل بيانات مناسبة؛ `seed_demo.sql` اختياري و**لا يضيف طلابًا وهميين**.
6. من `Authentication > Providers` فعّل Email/Password واضبط تأكيد البريد بما يتفق مع بيئة التجربة، ثم `Authentication > URL Configuration` اضبط Site URL وRedirect URLs الخاصة بالموقع والتجربة.
7. سجّل حساب المدرس مرة واحدة عبر صفحة Signup أو إنشاء المستخدم من لوحة Supabase. بعد التأكد من الـAuth UUID من لوحة Authentication، نفّذ في SQL Editor **على DEV فقط**:

```sql
update public.profiles set role = 'admin'
where id = 'PUT_THE_REAL_ADMIN_AUTH_UUID_HERE';
```

8. أنشئ طالبين للتجربة، ولا تختبر العمليات الإدارية بحساب الطالب. راجع سياسات `RLS` قبل الانتقال للخدمات الخارجية.

## ج. Edge Functions وأسرار الخدمة

1. انسخ `.env.secrets.example` إلى `.env.secrets` ثم املأ **القيم الحقيقية على جهازك فقط**؛ لا تشارك الملف ولا ترفعه إلى Git. لا تضع أي متغير `SUPABASE_` داخله؛ توفر Supabase القيم الخاصة بها لوظائف Edge.
2. ارفع الأسرار: `supabase secrets set --env-file .env.secrets` بعد التأكد أن CLI مربوط بـ**DEV**.
3. انشر الوظائف بالترتيب الذي يناسب متطلبات تجربتك:

```powershell
supabase functions deploy resolve-login
supabase functions deploy delete-student
supabase functions deploy cloudinary-sign
supabase functions deploy cloudinary-delete
supabase functions deploy chat-api
supabase functions deploy telegram-webhook
supabase functions deploy telegram-notify
supabase functions deploy storage-usage
```

4. راجع `supabase/config.toml`: Telegram webhook والوظيفة المجدولة لهما secret headers خاصة؛ وظائف المستخدمين يجب أن تستخدم مصادقة Supabase JWT.
5. تحقق أن `PUBLIC_SITE_URL` عنوان موقعك الصحيح وبدون `/` زائد أو مسار داخلي. ستُستخدم هذه القيمة لروابط Telegram المباشرة.

## د. Cloudinary

1. افتح https://cloudinary.com وسجل الدخول أو أنشئ Cloud.
2. انسخ Cloud Name إلى `.env.local` و`.env.secrets` حسب الأسماء المحددة، وضع `CLOUDINARY_API_KEY` و`CLOUDINARY_API_SECRET` في `.env.secrets` **فقط**.
3. أعِد نشر Edge Functions الخاصة بالصور عند تغيير أسرارها؛ جرّب صورة كورس مضغوطة، استبدلها ثم تحقق من حذف النسخة القديمة ضمن حدود الخدمة.

## هـ. Firebase Chat وStorage

1. افتح https://console.firebase.google.com ، أنشئ Project وفَعّل Firestore Database وCloud Storage. قد تتطلب Storage إعداد الفوترة حسب سياسة Firebase الحالية.
2. من Google Cloud IAM أنشئ Service Account مخصصًا للخدمة، وأعطه أقل صلاحيات لازمة لقراءة وكتابة مستندات Firestore وملفات Bucket. احتفظ ببيانات البريد والمفتاح الخاص خارج Git.
3. ضع `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` في **Supabase Edge Secrets فقط**. عند إدخال Private Key احتفظ بفواصل الأسطر الصحيحة أو صيغة `\\n` المقبولة بالكود.
4. انشر `firebase/firestore.rules` و`firebase/storage.rules` عبر Firebase Console أو Firebase CLI؛ هي قواعد **Deny All** للمتصفح عن قصد؛ وظيفة `chat-api` تحقق Supabase JWT ثم تنفذ عمليات Firebase REST من الخادم. لا تضع مفتاح Service Account في Vite.
5. جرّب دخول طالبين مختلفين وإرسال نص وصورة، وتأكد أن المحادثة لا تُقرأ بحساب طالب آخر؛ اختبر حذف المحادثات والصور.
6. لعرض **حجم Firebase Storage فقط** عبر `storage-usage`: فعّل Cloud Monitoring API ومنح Service Account دور قراءة القياسات (Monitoring Viewer) في المشروع. قد يتأخر ظهور الأرقام؛ Firestore والحصص الأخرى تحتاج Firebase Console.

## و. بوت Telegram وردود المدرس

1. افتح Telegram وابحث عن `@BotFather`، واستخدم `/newbot` لإنشاء بوت واحفظ `TELEGRAM_BOT_TOKEN` في Edge Secrets فقط.
2. من حساب المدرس افتح البوت وأرسل `/start`. احصل على `chat_id` و`user_id` الخاصين بحساب المدرس بواسطة أدوات Telegram Bot API المسموح بها. لا تنشر هذه القيم في الواجهة.
3. ضع `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_ADMIN_USER_ID` وباقي أسرار Telegram في `.env.secrets`. أنشئ `TELEGRAM_WEBHOOK_SECRET` عشوائيًا ثم أعد نشر الوظائف.
4. نفذ `setWebhook` لبوت Telegram على URL وظيفة `telegram-webhook` المنشورة؛ مرر `secret_token` المطابق لـ`TELEGRAM_WEBHOOK_SECRET`. لا تضع Bot Token في المتصفح أو صفحات React.
5. اختبر طالبًا يرسل نصًا وصورة، ورد المدرس على **رسالة الطالب باستخدام Reply** وعلى **زر الرد على الطالب**، ثم تحقق أن الرد وصل للطالب الصحيح فقط.
6. إشعارات الطلبات الثلاثة لا تعمل دون استدعاء مجدول آمن لوظيفة `telegram-notify`. أنشئ مجدولًا مناسبًا (مثل Supabase Cron أو مجدول خارجي موثوق)، واستدعِ الوظيفة من الخادم باستخدام Header `x-job-secret` المطابق لـ`NOTIFICATION_JOB_SECRET`. اختبر طلب كورس وكتاب وامتحان مقالي، وتأكد أن كل إشعار له رابط يفتح العنصر بعد تسجيل الدخول.

## ز. Google Drive وYouTube

1. ارفع ملفات PDF إلى Drive واحفظ روابطها عبر لوحة المدرس بعد ضبط المشاركة المطلوبة. لا تنسَ أن مشاركة الرابط قد تسمح للطالب بإعادة نشره.
2. ارفع الفيديوهات على YouTube بإعداد Unlisted واحفظ روابطها في الدروس. لا يمكن إخفاء رابط فيديو مسموح للطالب بمشاهدته عن أدوات المتصفح بشكل مضمون.
3. إذا أردت قراءة مساحة Drive: أنشئ OAuth Client في Google Cloud وفعّل Drive API، واسمح بنطاق قراءة `drive.metadata.readonly` أو ما يلزم حسب سياسة Google. أجرِ موافقة OAuth داخل متصفحك، وضع `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` في Edge Secrets فقط. انتبه لاحتمال انتهاء صلاحية Refresh Token في وضع اختبار OAuth.
4. لا ترفع ملف OAuth credentials أو Token أو Service Account إلى ZIP مشترك.

## ح. الاختبار قبل الإنتاج

- تحقق من أمان RLS بحساب زائر وطالب A وطالب B وحساب المدرس.
- جرّب رصيد كل امتحان ومرة تقديم واحدة، ولاحظ عدم إرسال الإجابات الصحيحة للواجهة قبل التصحيح.
- جرّب حذف امتحان وكورس وسؤال ثم التأكد من **بقاء ملخص النتيجة**؛ وحذف كتاب ثم **بقاء سجل ملكيته للطالب**.
- جرّب تغيير كلمة مرور المدرس والحذف الجماعي للشات والصور ومحاولة إزالة نسخ Telegram المتاحة.
- نفذ اختبارات تحميل تدريجية ولا تفترض أن الخطة المجانية تسمح بعدد غير محدود من المستخدمين.
- بعد نجاح تجربة DEV، أنشئ بيئة إنتاج منفصلة ومفاتيح جديدة، ثم انشر الواجهة على Vercel أو استضافة Vite مناسبة؛ أضف متغيرات Vite العامة في إعدادات الاستضافة وأعد مراجعة Auth Redirect URLs و`PUBLIC_SITE_URL` ودومين CORS.

**إذا فشل Build أو Migration أو اختبار أمان، فلا تستخدم الموقع مع طلاب حقيقيين قبل معالجة السبب وإعادة الاختبار.**
