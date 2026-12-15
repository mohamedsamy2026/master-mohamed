-- الغازي في التاريخ — Stage 11.6 — قراءة فقط (لا تعدّل البيانات أو الفهارس)
-- انسخ الاستعلامات إلى Supabase SQL Editor بعد مراجعتها. لا حاجة لتشغيلها
-- الآن لاختبار واجهة Batch 05؛ هي جزء من تدقيق الفهارس قبل أي تغيير DB.

-- 1) توافر pg_trgm (مهم للبحث النصي باستخدام ILIKE '%...%')
select extname, extversion from pg_extension where extname in ('pg_trgm','pg_stat_statements');

-- 2) أسماء وتعريفات الفهارس الموجودة في الجداول المستخدمة في البحث
select schemaname, tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename in ('profiles','courses','exams','books','enrollments',
                    'subscription_requests','book_purchase_requests','exam_attempts','lesson_access')
order by tablename, indexname;

-- 3) إحصاءات تقريبية، وليست بيانات طلاب
select relname as table_name,
       n_live_tup as estimated_rows,
       seq_scan, idx_scan, n_tup_ins, n_tup_upd,
       last_analyze, last_autoanalyze
from pg_stat_user_tables
where schemaname = 'public'
  and relname in ('profiles','courses','exams','books','enrollments',
                  'subscription_requests','book_purchase_requests','exam_attempts','lesson_access')
order by n_live_tup desc;

-- 4) استخدام الفهارس المتوفرة: قد تكون الإحصاءات صفرًا في قاعدة اختبار صغيرة
select relname as table_name, indexrelname as index_name,
       idx_scan, idx_tup_read, idx_tup_fetch
from pg_stat_user_indexes
where schemaname='public'
  and relname in ('profiles','courses','exams','books','enrollments',
                  'subscription_requests','book_purchase_requests','exam_attempts','lesson_access')
order by relname, idx_scan desc;

-- 5) EXPLAIN فقط: لا ينفذ البحث ولا يغير بيانات
explain select id from public.profiles
where role='student' and name ilike '%اختبار%'
order by created_at desc limit 20;

explain select id from public.courses
where title ilike '%تاريخ%' and published=true
order by created_at desc limit 12;

explain select id from public.books
where title ilike '%تاريخ%'
order by created_at desc limit 12;

-- لا تشغّل CREATE INDEX / CREATE EXTENSION على الإنتاج تلقائيًا.
-- نتيجة هذه القراءات، مع حجم البيانات ومقاييس وقت الطلبات الفعلي، هي التي
-- تحدد هل فهارس GIN/pg_trgm مطلوبة أم ستزيد تكلفة الكتابة بلا فائدة.
