import { useState } from 'react';
import { Link } from 'react-router-dom';
import { grantStudentBook, grantStudentCourse, revokeStudentBook, setStudentSuspended } from '../../services/studentAccessService';
import { BOOK_DELIVERY_LABELS } from '../../utils/bookDelivery';
import { toArabicError } from '../../utils/arabicErrors';
import MasterModal from './Shared/MasterModal';
import MasterConfirmModal from './Shared/MasterConfirmModal';
import MasterField from './Shared/MasterField';
import MasterNotice from './Shared/MasterNotice';
import { cardClass, dangerButtonClass, ghostButtonClass, primaryButtonClass } from './Shared/masterStyles';

const labels = {
  book: 'منح كتاب', course: 'منح اشتراك', revoke: 'إلغاء ملكية الكتاب',
  suspend: 'إيقاف حساب الطالب', activate: 'إعادة تفعيل الحساب',
};

export default function StudentAccessPanel({ student, ownedBooks, grantBooks, grantCourses, onRefresh }) {
  const [action, setAction] = useState(null);
  const [selected, setSelected] = useState('');
  const [plan, setPlan] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const suspended = student.isSuspended;
  const kind = action?.kind;
  const grant = kind === 'book' || kind === 'course';
  const source = kind === 'course' ? grantCourses : grantBooks;
  const options = source.map(item => ({ value: item.id, label: item.title }));
  const plans = grantCourses.find(item => item.id === selected)?.subscriptionPlans ?? [];

  function open(next, book = null) {
    setError('');
    setNotice('');
    setSelected(book?.bookId ?? '');
    setPlan('');
    setAction({ kind: next, book });
  }

  async function submit(event) {
    event?.preventDefault();
    if (busy || !kind) return;
    setBusy(true);
    setError('');
    try {
      if (kind === 'book') await grantStudentBook(student.id, selected);
      else if (kind === 'course') await grantStudentCourse(student.id, selected, plan);
      else if (kind === 'revoke') {
        if (!await revokeStudentBook(student.id, selected, null, action.book?.ownershipVersion)) {
          throw Error('الملكية تغيّرت. حدّث بيانات الطالب وراجعها قبل الإلغاء.');
        }
      } else await setStudentSuspended(student.id, kind === 'suspend');
      setAction(null);
      setNotice('تم حفظ التغيير.');
      try { await onRefresh(kind); } catch { setNotice('تم حفظ التغيير. تعذّر تحديث العرض، أعد تحميل الصفحة.'); }
    } catch (problem) {
      setError(toArabicError(problem, 'تعذّر تنفيذ الإجراء.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${cardClass} mt-5 space-y-4 p-4 sm:p-5`} aria-label="إدارة وصول الطالب">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-black text-white">إدارة وصول الطالب</h2>
          <p className={`mt-1 text-sm font-bold ${suspended ? 'text-red-300' : 'text-emerald-300'}`}>
            {suspended ? 'الحساب موقوف' : 'الحساب نشط'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className={primaryButtonClass} onClick={() => open('course')}>منح اشتراك</button>
          <button type="button" disabled={busy} className={ghostButtonClass} onClick={() => open('book')}>منح كتاب</button>
          <button type="button" disabled={busy} className={suspended ? ghostButtonClass : dangerButtonClass}
            onClick={() => open(suspended ? 'activate' : 'suspend')}>{suspended ? labels.activate : labels.suspend}</button>
        </div>
      </div>
      {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}
      <h3 className="text-sm font-bold text-white">الكتب المملوكة</h3>
      {ownedBooks.length ? <ul className="space-y-2">{ownedBooks.map(book => (
        <li key={book.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/5 p-3">
          <div className="min-w-0 break-words">
            <p className="text-sm font-bold text-white">{book.title}</p>
            <p className="text-xs text-white/55">{BOOK_DELIVERY_LABELS[book.deliveryType] ?? BOOK_DELIVERY_LABELS.paper} · {book.grantSource === 'manual' ? 'منح يدوي' : 'شراء'}</p>
          </div>
          <button type="button" disabled={busy} className={dangerButtonClass} onClick={() => open('revoke', book)}>إلغاء الملكية</button>
        </li>
      ))}</ul> : <p className="text-sm text-white/55">لا توجد ملكيات فعّالة لهذا الطالب.</p>}
      <Link className="text-sm font-bold text-gold underline" to="/dashboard-master/subscriptions">تمديد الاشتراكات أو إنهاؤها</Link>

      <MasterModal isOpen={grant} title={labels[kind]} size="sm" isBusy={busy} onClose={() => setAction(null)}>
        <form className="space-y-4" onSubmit={submit}>
          <MasterNotice type="error">{error}</MasterNotice>
          <MasterField label={kind === 'course' ? 'الكورس' : 'الكتاب'} name="selected" as="select" value={selected}
            required onChange={(_, value) => { setSelected(value); setPlan(''); }}
            options={[{ value: '', label: 'اختر' }, ...options]} />
          {kind === 'course' && <MasterField label="المدة" name="plan" as="select" required value={plan}
            onChange={(_, value) => setPlan(value)} options={[{ value: '', label: 'اختر المدة' }, ...plans.map(item => ({
              value: item.id, label: item.id === 'monthly' ? 'شهر' : 'أربعة أشهر',
            }))]} />}
          <button type="submit" className={primaryButtonClass} disabled={busy || !selected || (kind === 'course' && !plan)}>
            {busy ? 'جارٍ الحفظ…' : labels[kind]}
          </button>
        </form>
      </MasterModal>
      <MasterConfirmModal isOpen={Boolean(kind && !grant)} title={labels[kind]} isLoading={busy} isDanger={kind !== 'activate'}
        onCancel={() => setAction(null)} onConfirm={submit} confirmLabel={labels[kind]}
        message={<>{kind === 'revoke' ? `ستتوقف ملكية «${action?.book?.title}» والوصول إلى التحميل من المنصة. تظل المدفوعات محفوظة.`
          : kind === 'suspend' ? 'يتوقف الوصول إلى الحساب وموارده. تبقى البيانات ومواعيد انتهاء الاشتراكات محفوظة.'
            : 'سيتمكن الطالب من تسجيل الدخول واستخدام الاشتراكات والملكيات السارية.'}
          {error && <span role="alert" className="mt-2 block text-red-300">{error}</span>}</>} />
    </section>
  );
}
