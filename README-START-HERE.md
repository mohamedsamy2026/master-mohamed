# منصة الغازي في التاريخ — ابدأ من هنا

**مهم:** هذا الملف يشرح حزمة الكود الجاهزة للتجهيز والربط. الحزمة لا تحتوي على مفاتيح حقيقية، ولم يتم تشغيلها على حسابات Supabase/Firebase/Telegram/Cloudinary فعلية أثناء إنشائها. لذلك لا تعتبر اجتياز اختبارات الربط أو الاستعداد للإطلاق مضمونًا.

## ما تحتويه الحزمة

- واجهات React + Vite + Tailwind الأصلية وصفحات الطالب ولوحة المدرس.
- خدمات `src/services/` للتعامل مع Supabase بدل البيانات التجريبية عند تفعيل متغيرات البيئة.
- ملفات قاعدة البيانات المنظمة في `supabase/migrations/`، وقواعد الأمان `RLS` وFunctions وSeeds.
- Supabase Edge Functions لإدارة الصور، وحذف الطالب، وقياس التخزين، والدخول بالهاتف، وشات Firebase وإشعارات Telegram والردود.
- Firebase Firestore/Storage rules التي **تمنع الاتصال المباشر من المتصفح**؛ جميع عمليات الشات تمر عبر Edge Function موثوقة.
- بيانات تجريبية اختيارية في `supabase/seed_demo.sql` دون حسابات طلاب وهمية.
- دليل خطوات الربط `SETUP_GUIDE.md`، وملف حالة التنفيذ `IMPLEMENTATION_STATUS.md`، والقيود `docs/KNOWN_LIMITS.md`.

## الاختبارات التي أمكن إجراؤها عند إنشاء الحزمة

- `node tests/check-project.mjs`: فحص بنية المشروع، وجود جميع الاستيرادات النسبية وملفات SQL وملفات الخدمات، دون الحاجة إلى npm.
- `tsc -p tsconfig.static-check.json --noEmit`: فحص صياغة ملفات TypeScript/JSX عبر TypeScript مثبت في بيئة الإنشاء. لا يثبت سلامة التنفيذ مع React/Firebase/Supabase.

**لم ينجح تنزيل حزم npm في بيئة الإنشاء، ولم يتم إجراء بناء Vite أو فحص ESLint أو اختبارات قواعد البيانات الفعلية أو اختبار Telegram/Firebase الحقيقي.** يجب إجراء هذه الاختبارات على بيئة تطوير قبل أي استخدام حقيقي. تراجع النتائج وحالة كل مكون في `IMPLEMENTATION_STATUS.md`.

## ابدأ بالأوامر التالية في مجلد `alghazi`

```powershell
node tests/check-project.mjs
npm install
npm run build
npm run lint
npm run dev
```

ثم اتبع `SETUP_GUIDE.md` حرفيًا، بدءًا بمشروع Supabase **تجريبي فارغ**.
