import { useState } from 'react';
import { getOwnedBookFile } from '../../services/bookPurchasesService';
import { driveBookDestination, PERSONAL_BOOK_NOTICE } from '../../utils/bookDelivery';
import { toArabicError } from '../../utils/arabicErrors';

export default function BookDownload({ bookId, onAccessDenied }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function download(openOnDrive) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const file = await getOwnedBookFile(bookId);
      window.location.assign(driveBookDestination(file, openOnDrive));
    } catch (problem) {
      setError(toArabicError(problem, 'تعذّر فتح الكتاب. تحقق من ملكيتك وحاول مجددًا.'));
      if (problem?.code === '42501') onAccessDenied?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-2">
      <button type="button" disabled={busy} onClick={() => void download(false)}
        className="w-full rounded-xl bg-gold px-4 py-3 text-sm font-extrabold text-midnight disabled:opacity-60">
        {busy ? 'جارٍ التحقق من الملكية…' : 'تحميل الكتاب'}
      </button>
      <button type="button" disabled={busy} onClick={() => void download(true)} className="text-xs font-bold text-gold underline">
        فتح الملف في Google Drive
      </button>
      <p className="text-xs leading-5 text-white/55">{PERSONAL_BOOK_NOTICE}</p>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    </div>
  );
}
