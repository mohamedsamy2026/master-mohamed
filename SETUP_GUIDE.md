# دليل تشغيل وصيانة منصة الغازي في التاريخ

ابدأ من [بنية المشروع](README.md) و[حالة الإصدار](IMPLEMENTATION_STATUS.md). نفّذ إجراءات التطوير في مشروع معزول. يتولى مالك الحساب خطوات الإنتاج المجدولة بعد التحقق من الهدف والنسخة الاحتياطية.

## تشغيل التطوير على Windows

1. استخدم Node.js 24 كما في بيئة الاختبارات النهائية، مع npm وGit. ثبّت Supabase CLI وPostgreSQL 17 عند الحاجة إلى الترحيلات وفحوص التكامل.
2. من جذر المشروع نفّذ أوامر التثبيت والتشغيل. ضع عنوان مشروع Supabase التجريبي والمفتاح العام المناسب في `VITE_SUPABASE_URL` و`VITE_SUPABASE_ANON_KEY` ضمن إعدادات الواجهة المحلية. ضع بيانات الخادم في Supabase Edge Secrets أو مخزن أسرار مخصص. يضم Vite متغيرات `VITE_*` في حزمة المتصفح.
3. إذا احتجت إلى مشروع Supabase تجريبي كامل، ابدأ بمشروع فارغ، وراجع الترحيلات ثم طبّقها بالترتيب. استخدم `supabase/seed.sql` للبيانات المرجعية عند الحاجة، و`supabase/seed_demo.sql` في DEV فقط. أنشئ حسابات الاختبار وأسنِد دور المستر إلى الحساب المقصود من جلسة إدارية موثوقة بعد مطابقة هويته. اختبر بصلاحيات زائر وطالبين ومستر.

```powershell
npm ci
npm run dev
npm test
npm run test:final:edge
npm run lint
npm run check:preflight
npm run build
```

لتشغيل PostgreSQL محليًا على `127.0.0.1` ببيانات اصطناعية، غيّر مسار الأدوات إذا اختلف على جهاز الصيانة.

```powershell
node scripts/final-dev.mjs integration --pg-bin 'F:\postgresql17\pgsql\bin'
node scripts/final-dev.mjs administration --pg-bin 'F:\postgresql17\pgsql\bin'
node scripts/final-dev.mjs backup --pg-bin 'F:\postgresql17\pgsql\bin'
```

أوامر إعادة قياسات التحسينات. يستخدم اختبار Chrome مزودًا محاكى ويقصر الاتصال على الخادم المحلي. يمكن تمرير مسار Chrome إلى السكربت عند اختلاف مكان تثبيته.

```powershell
node scripts/final-dev.mjs exam-locks --pg-bin 'F:\postgresql17\pgsql\bin'
node scripts/final-dev.mjs optimization-plans --pg-bin 'F:\postgresql17\pgsql\bin'
node scripts/final-dev.mjs optimization-load 10,25,50,100,200 600 1 --pg-bin 'F:\postgresql17\pgsql\bin'
node scripts/final-dev.mjs optimization-compare 10,25 --pg-bin 'F:\postgresql17\pgsql\bin'
node tests/final/optimization-browser.mjs
```

## إعداد الخدمات

| الخدمة | نقاط التشغيل |
| --- | --- |
| Supabase Auth | فعّل مسار البريد وكلمة المرور، واضبط `Site URL` و`Redirect URLs` بما يطابق دومين كل بيئة ومسار استعادة كلمة المرور. اختبر الاستعادة من رسالة بريد فعلية قبل اعتماد تغييرات الدومين. |
| Edge Functions | راجع `supabase/config.toml` ومسارات الاستدعاء. وظائف الطالب والمستر تتحقق من الهوية والصلاحيات. يُحمى `telegram-webhook` و`telegram-notify` بمصادقة خاصة بالخدمة. اضبط `BROWSER_ALLOWED_ORIGINS` و`PUBLIC_SITE_URL` على النطاقات المعتمدة. |
| Firestore | استخدم حساب خدمة بصلاحيات خادمية محدودة. راجع `firebase/firestore.rules` و`firebase/storage.rules`. استخدم إعدادات مشروع DEV منفصلة حتى تبقى المحادثات التجريبية في بيئتها. إذا فعّلت مؤشر Firebase Storage الاختياري، راجع تفعيل Cloud Monitoring وصلاحية القراءة لحساب الخدمة على المشروع المعني. |
| Cloudinary | اضبط إعدادات الحساب على الخادم. اختبر رفع صور المحتوى الموقّع وقراءة مرفقات الشات الخاصة وحذفها في DEV. |
| Telegram | راجع هوية البوت والمستر، ووجهة Webhook وتطابق سرها، ومهمة Cron الحالية في Supabase. تحقق من آخر تشغيل ومن تسليم إشعار اختباري في البيئة المناسبة. تجنّب إنشاء مهمة ثانية لنفس العامل. احتفظ بجدولة Cron وإعدادات Vault في جرد تشغيل آمن وبقيمها في مخزن الأسرار. |
| Drive وYouTube | راجع مشاركة الكتب والمرفقات ومقاطع الدروس من الحساب المالك. للكتاب الإلكتروني استخدم رابط ملف Drive، واضبط وصول المستفيدين واختبر التنزيل والمتابعة إلى Drive. إذا فُعّل قياس مساحة Drive، فاحتفظ بتفويض OAuth للقياس على الخادم وبأقل نطاق قراءة يلزم. يستمر تنزيل الكتب حسب صلاحيات مشاركة الملفات. |
| Vercel | راجع مشروع الإنتاج والدومين وHTTPS ومسارات SPA ومتغيرات البناء العامة في البيئة الصحيحة. استخدم مشروعًا أو إعدادات منفصلة للمعاينة، مع الحفاظ على `vercel.json` وملفات الفهرسة. |

الوظائف التسع هي `resolve-login` و`delete-student` و`cloudinary-sign` و`cloudinary-delete` و`chat-api` و`telegram-webhook` و`telegram-notify` و`storage-usage` و`student-account-status`. يستخدم دخول الواجهة مسار البريد الإلكتروني الحالي.

## إصدار تحديث أو التراجع عنه

1. ثبّت مرجع الإصدار المستهدف وسجّل نشر Vercel السابق. راجع [قائمة الاستلام](docs/DELIVERY_CHECKLIST.md) وخذ النسخ اللازمة قبل تغيير البيانات.
2. اختبر الترحيلات والوظائف والواجهة في DEV. عاين الترحيلات المعلّقة في المشروع المقصود باستخدام `supabase db push --remote --dry-run`. طبّق الترحيلات الجديدة المراجَعة فقط، بالترتيب، ثم انشر وظائف Edge المتغيرة، ثم ابنِ الواجهة بإعدادات الإنتاج وانشرها على Vercel.
3. أعد فحوص الدخول واستعادة كلمة المرور، والدفع، وتسليم الامتحان وتصحيحه، والحذف، والشات والإشعارات بعد أي إصدار يؤثر عليها. راجع سجلات العامل والرسائل المتعثرة وواجهات قياس الخدمة.
4. عند طارئ في الواجهة، استخدم Instant Rollback إلى إصدار Vercel المتوافق مع دوال الدفع والبيانات الحالية. تبقى ترحيلات Supabase منفصلة، وتعالج بتعديل لاحق مدروس يحفظ البيانات والعمليات اللاحقة ويُبقي استدعاء مسارات الدفع القديمة محجوبًا. [التراجع في Vercel](https://vercel.com/docs/instant-rollback)

في إصدار الشات الحالي، طبّق الترحيلات أولًا، ثم حدّث `telegram-notify` وتحقق من انتهاء تشغيلات العامل القديم قبل تحديث `chat-api`. بعد اكتمال تحديث وظائف Edge انشر الواجهة. يستطيع التبويب القديم متابعة قراءة الشات وإرسال صورة مع نص يصل إلى 4,000 حرف. إذا فتح المستر إعدادات الحذف في تبويب قديم، تطلب منه الوظيفة تحديث الصفحة وتأكيد الحذف مجددًا من الواجهة الجديدة. احفظ دفاتر منع التكرار ومعرّفات الدفعات أثناء التراجع، وتحقق من اكتمال تسليم نصوص الصور المؤجلة قبل إرجاع عامل Telegram إلى إصدار سابق.

## النسخ الاحتياطية والاستعادة

### PostgreSQL وSupabase

1. في خطة Supabase Free، صدّر نسخة من الأدوار والمخطط والبيانات بانتظام وقبل التغييرات المهمة. يستخدم المسؤول اتصالًا مصرحًا به، ويُمرر عنوانه من مخزن الأسرار الخاص به. احفظ الناتج خارج المستودع في مكان مشفّر ومقيّد الوصول مع تاريخ النسخة ومعرّف الإصدار. [نسخ قاعدة البيانات](https://supabase.com/docs/guides/platform/backups)
2. استخدم مثال التصدير من مجلد آمن. يشير `$backupSourceConnection` إلى عنوان الاتصال الذي يحصل عليه المسؤول بشكل خاص، دون نسخه في التوثيق أو سجل الأوامر.

```powershell
supabase db dump --remote="$backupSourceConnection" -f roles.sql --role-only
supabase db dump --remote="$backupSourceConnection" -f schema.sql
supabase db dump --remote="$backupSourceConnection" -f data.sql --use-copy --data-only -x "storage.buckets_vectors" -x "storage.vector_indexes"
```

3. استعد إلى مشروع Supabase منفصل وفارغ ومُهيأ بالامتدادات اللازمة. استخدم اتصال الوجهة الخاصة في `$backupRestoreConnection` بعد مطابقة معرّفها، واستورد الأدوار ثم المخطط ثم البيانات في معاملة واحدة.

```powershell
psql --dbname="$backupRestoreConnection" --single-transaction --set=ON_ERROR_STOP=1 --file=roles.sql --file=schema.sql --command='SET session_replication_role = replica' --file=data.sql
```

   استعد سجل الترحيلات وتعديلات المخططات المُدارة بالخطوات المخصصة في الدليل، ومنها Trigger مزامنة إيقاف الحساب على `auth.users`. جهّز إعدادات Auth وEdge وVault وCron وWebhook للوجهة على حدة، واترك الاتصالات الحية خارج تجربة الاستعادة. [خطوات Supabase للنسخ والاستعادة](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)

4. تحقّق بعد الاستعادة من سجل الترحيلات والصلاحيات وRLS وحساب المستر وعيّنة من البيانات والدفعات. اختبر العزل بين طالبين، ثم قارن آخر نسخة سليمة مع العمليات اللاحقة قبل اتخاذ قرار أي استعادة فعلية. اختُبرت الاستعادة محليًا على PostgreSQL ببيانات اصطناعية وفي عنقود منفصل.

### الأصول والخدمات الخارجية

- نسخة PostgreSQL لا تشمل ملفات Supabase Storage نفسها ولا محتوى Firestore وCloudinary وDrive وYouTube وTelegram. صدّر ما تتطلبه سياسة الاحتفاظ من كل خدمة واحفظ الأصول الأصلية وإعدادات المشاركة وربطها بسجل الإصدار. [حدود نسخ Supabase](https://supabase.com/docs/guides/platform/backups)
- يتطلب تصدير Firestore المُدار تفعيل الفوترة وBucket مناسبًا، وتترتب عليه رسوم قراءة وكتابة وتخزين بحسب العملية. احتفظ بقواعد Firestore وفهارسه وإعداداته بصورة مستقلة. [استيراد Firestore وتصديره](https://firebase.google.com/docs/firestore/manage-data/export-import)
- احتفظ بأصول Cloudinary وملفات Drive ومقاطع الفيديو الأصلية وفق الخطة المتاحة. فكّر في زمن الاستعادة والفجوة منذ آخر نسخة صالحة، وراجع [حدود الخدمات](docs/KNOWN_LIMITS.md).
