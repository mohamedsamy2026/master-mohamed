import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { requireSupabase } from '../lib/supabaseClient';
import { toArabicError } from '../utils/arabicErrors';
import { getNewPasswordError, MIN_NEW_PASSWORD_LENGTH } from '../utils/passwordPolicy';
import { updateRecoveredPasswordAndVerify } from '../services/passwordRecoveryService';
import { getPasswordRecoveryLinkError, withoutPasswordRecoveryLinkError } from '../utils/passwordRecoveryLink';

const inputClass = 'w-full rounded-xl border border-white/15 bg-[#081525] px-4 py-3 text-white outline-none focus:border-gold';
const tenMinutes = 10 * 60_000;
function isRecoveryReturn() {
  const url = new URL(window.location.href);
  return url.searchParams.get('mode') === 'recover' ||
    (url.searchParams.has('code') && url.pathname === '/reset-password') ||
    new URLSearchParams(url.hash.replace(/^#/, '')).get('type') === 'recovery';
}
function hasVerifiedRecoverySession(session) {
  // Keep the same recovery marker for older stage12 tests, but bind it to the user.
  const stamp = Number(sessionStorage.getItem('alghazi:recovery-time'));
  return Boolean(session?.user?.id && stamp > Date.now() - tenMinutes &&
    sessionStorage.getItem('alghazi:recovery-user') === session.user.id);
}
function clearRecoveryMarker() {
  sessionStorage.removeItem('alghazi:recovery-time');
  sessionStorage.removeItem('alghazi:recovery-user');
}

export default function PasswordRecovery() {
  const [email, setEmail] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  // Never flash the email request form while Supabase is verifying a reset link.
  const [stage, setStage] = useState(() =>
    !getPasswordRecoveryLinkError(window.location.href) && isRecoveryReturn() ? 'checking' : 'request');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(() => getPasswordRecoveryLinkError(window.location.href));

  useEffect(() => {
    let active = true;
    const failedUrl = window.location.href;
    const failedLink = Boolean(getPasswordRecoveryLinkError(failedUrl));
    if (failedLink) {
      clearRecoveryMarker();
      window.history.replaceState(window.history.state, '', withoutPasswordRecoveryLinkError(failedUrl));
    }
    const auth = requireSupabase().auth;
    const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
      if (!active || failedLink) return;
      if (event === 'PASSWORD_RECOVERY' && session?.user) {
        sessionStorage.setItem('alghazi:recovery-time', String(Date.now()));
        sessionStorage.setItem('alghazi:recovery-user', session.user.id);
        setRecoveryEmail(session.user.email || '');
        setError('');
        setStage('reset');
      }
    });

    if (!failedLink && isRecoveryReturn()) {
      // Handles the event arriving before this lazy-loaded page mounts.
      void auth.getSession().then(({ data, error: sessionError }) => {
        if (!active) return;
        if (!sessionError && hasVerifiedRecoverySession(data?.session)) {
          setRecoveryEmail(data.session.user.email || '');
          setError('');
          setStage('reset');
        } else {
          setStage(previous => previous === 'reset' ? previous : 'request');
          setError(previous => previous || 'تعذّر التحقق من رابط الاسترجاع. اطلب رابطًا جديدًا، وافتح أحدث رسالة مرة واحدة.');
        }
      }).catch(() => {
        if (active) {
          setStage(previous => previous === 'reset' ? previous : 'request');
          setError('تعذّر التحقق من الرابط. تحقق من الإنترنت وحاول مجددًا.');
        }
      });
    }
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setError(''); setMessage(''); setBusy(true);
    try {
      if (stage === 'request') {
        const { error: sendError } = await requireSupabase().auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/reset-password?mode=recover`,
        });
        if (sendError) throw sendError;
        setMessage('لو البريد مسجل، هتوصلك رسالة فيها رابط الاسترجاع. افتح أحدث رسالة مرة واحدة.');
      } else if (stage === 'reset') {
        const passwordError = getNewPasswordError(next);
        if (passwordError) throw new Error(passwordError);
        if (next !== confirm) throw new Error('تأكيد كلمة المرور غير مطابق.');
        const auth = requireSupabase().auth;
        const { data: { session }, error: sessionError } = await auth.getSession();
        if (sessionError || !hasVerifiedRecoverySession(session)) {
          throw new Error('جلسة الاسترجاع غير صالحة أو انتهت. اطلب رابطًا جديدًا.');
        }
        await updateRecoveredPasswordAndVerify(auth, next);
        clearRecoveryMarker();
        const { error: signOutError } = await auth.signOut({ scope: 'local' });
        setNext(''); setConfirm('');
        setStage('done');
        setMessage(signOutError
          ? 'اتغيرت كلمة المرور، واتأكدنا إن الدخول بيها نجح. سجّل خروج يدويًا قبل الدخول مرة تانية.'
          : 'تم تغيير كلمة المرور والتأكد إن تسجيل الدخول بها نجح. تقدر تدخل بالحساب دلوقتي.');
      }
    } catch (caught) {
      if (caught?.code === 'post_reset_verification_failed') {
        // Updating and verifying are separate actions: don't claim a confirmed login.
        clearRecoveryMarker();
        await requireSupabase().auth.signOut({ scope: 'local' }).catch(() => {});
        setStage('verification-error');
        setError(caught.message);
      } else {
        setError(toArabicError(caught, 'تعذر تنفيذ الطلب. حاول مرة أخرى.'));
      }
    } finally { setBusy(false); }
  }

  return <main dir="rtl" className="flex min-h-screen items-center justify-center bg-midnight px-4 text-white">
    <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0c1a2b] p-6 sm:p-8">
      <h1 className="text-2xl font-black text-gold">{stage === 'checking' ? 'جاري التحقق من الرابط...' : stage === 'reset' ? 'تعيين كلمة مرور جديدة' : stage === 'done' ? 'تم تغيير كلمة المرور' : stage === 'verification-error' ? 'راجع حالة الحساب' : 'نسيت كلمة المرور؟'}</h1>
      <p className="mt-3 text-sm leading-7 text-white/55">{stage === 'checking' ? 'بنتأكد من رابط الاسترجاع قبل عرض أي حقول.' : stage === 'reset' ? `اكتب كلمة مرور جديدة لا تقل عن ${MIN_NEW_PASSWORD_LENGTH} أحرف، مثل شروط إنشاء الحساب.` : stage === 'done' ? 'تم حفظ كلمة المرور واختبار الدخول بها.' : stage === 'verification-error' ? 'حفظ كلمة المرور والتحقق من الدخول خطوتان مختلفتان؛ لا تكرر التغيير قبل مراجعة حالة الحساب.' : 'اكتب البريد الإلكتروني المسجل عشان توصلك رسالة الاسترجاع.'}</p>
      {stage === 'reset' && recoveryEmail && <p className="mt-2 break-all text-xs text-white/70" dir="ltr">{recoveryEmail}</p>}
      {error && <p role="alert" className="mt-4 rounded-lg border border-red-500/25 bg-red-500/10 p-3 text-sm leading-7 text-red-300">{error}</p>}
      {message && <p role="status" className="mt-4 rounded-lg border border-green-500/20 bg-green-500/10 p-3 text-sm leading-7 text-green-300">{message}</p>}
      {(stage === 'request' || stage === 'reset') && <form onSubmit={handleSubmit} className="mt-5 space-y-5">
        {stage === 'request' ? <label className="block text-sm">البريد الإلكتروني<input type="email" required dir="ltr" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} className={`${inputClass} mt-2`} /></label>
          : <><label className="block text-sm">كلمة المرور الجديدة<input type="password" minLength={MIN_NEW_PASSWORD_LENGTH} required autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} className={`${inputClass} mt-2`} /></label>
          <label className="block text-sm">تأكيد كلمة المرور<input type="password" minLength={MIN_NEW_PASSWORD_LENGTH} required autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className={`${inputClass} mt-2`} /></label></>}
        <button type="submit" disabled={busy} className="min-h-11 w-full rounded-xl bg-gold px-5 py-3 font-black text-midnight disabled:opacity-50">{busy ? 'جارٍ التنفيذ...' : stage === 'reset' ? 'حفظ كلمة المرور والتحقق من الدخول' : 'إرسال رابط الاسترجاع'}</button>
      </form>}
      {stage === 'checking' && <div role="status" className="mt-5 text-center text-sm text-white/60">جاري التحقق...</div>}
      {(stage === 'done' || stage === 'verification-error') && <Link to="/login" className="mt-5 block rounded-xl border border-gold/40 p-3 text-center text-sm font-bold text-gold">الذهاب لتسجيل الدخول</Link>}
      {stage !== 'done' && <Link to="/login" className="mt-5 block text-center text-sm font-bold text-gold">العودة لتسجيل الدخول</Link>}
    </div>
  </main>;
}
