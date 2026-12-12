import { toArabicError } from '../utils/arabicErrors';
import { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faComments, faXmark, faPaperPlane, faImage, faRotateRight } from '@fortawesome/free-solid-svg-icons';
import ChatMessage from './Chat/ChatMessage';
import { getMessages, sendMessage } from '../services/chatService';

export default function Chat() {
  const messagesContainerRef = useRef(null);
  const fileRef = useRef(null);
  const [isOpen, setIsOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    let refreshing = false;

    async function refreshMessages() {
      if (refreshing || document.visibilityState === 'hidden') return;
      refreshing = true;
      try {
        const result = await getMessages();
        if (active) {
          setMessages(result);
          setError('');
        }
      } catch (loadError) {
        if (active) setError(toArabicError(loadError, 'تعذّر تحميل المحادثة. حاول مرة أخرى.'));
      } finally {
        refreshing = false;
        if (active) setIsLoading(false);
      }
    }
    function onVisible() {
      if (document.visibilityState === 'visible') void refreshMessages();
    }
    void refreshMessages();
    const interval = setInterval(refreshMessages, 10000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refreshMessages);
    return () => {
      active = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refreshMessages);
    };
  }, [isOpen, refreshKey]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [messages, isOpen]);

  async function send(type = 'text', file = null) {
    if (sending) return;
    setSending(true);
    setError('');
    setNotice('');
    try {
      const sent = await sendMessage({
        senderRole: 'student', type, text: message, file,
      });
      setMessages((prev) => prev.some((item) => item.id === sent.id) ? prev : [...prev, sent]);
      setMessage('');
      if (sent.telegramQueued) setNotice('تم حفظ رسالتك. إشعار المستر في انتظار الإرسال.');
      else if (sent.telegramDelivered === false) setNotice('تم حفظ رسالتك، لكن إشعار المستر غير متاح حاليًا.');
    } catch (sendError) {
      setError(toArabicError(sendError, 'تعذّر إرسال الرسالة. تأكد من الاتصال وحاول مرة أخرى.'));
    } finally {
      setSending(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (message.trim()) await send('text');
  }

  async function handleImage(event) {
    const file = event.target.files?.[0];
    if (file) await send('image', file);
    event.target.value = '';
  }

  return (
    <>
      <button type="button" onClick={() => { setIsLoading(true); setIsOpen(true); }} aria-label="فتح محادثة المستر"
        className="fixed bottom-6 right-6 z-50 flex h-14 w-14 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-gold/30 bg-midnight text-gold shadow-[0_10px_35px_rgba(0,0,0,0.4)] transition-all duration-300 hover:-translate-y-1 hover:border-gold/60 hover:bg-[#13263b]">
        <FontAwesomeIcon icon={faComments} className="text-xl" />
      </button>

      {isOpen && (
        <div dir="rtl" className="fixed inset-0 z-100 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[2px] sm:items-end sm:justify-start sm:p-5">
          <div className="flex h-full w-full flex-col overflow-hidden border border-gold/20 bg-midnight shadow-[0_25px_80px_rgba(0,0,0,0.55)] sm:h-[620px] sm:w-[390px] sm:rounded-2xl" role="dialog" aria-label="محادثة المستر">
            <div className="relative flex shrink-0 items-center justify-between border-b border-white/10 bg-[#0d1b2c] px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-gold/20 bg-gold/10 text-gold"><FontAwesomeIcon icon={faComments} /></div>
                <div>
                  <h3 className="text-sm font-extrabold text-warm-white">محادثة المستر</h3>
                  <p className="mt-1 text-[11px] text-white/45">اسأل عن دروسك وتابع الرد هنا</p>
                </div>
              </div>
              <button type="button" onClick={() => setIsOpen(false)} aria-label="إغلاق الشات" className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg bg-red-500 text-white transition-colors hover:bg-red-600"><FontAwesomeIcon icon={faXmark} /></button>
            </div>
            <div className="flex shrink-0 items-center justify-between border-b border-white/5 bg-[#0b1828] px-5 py-2.5">
              <p className="text-[11px] font-semibold text-white/55">ردود المستر تظهر هنا عند وصولها</p>
              <button type="button" onClick={() => { setIsLoading(true); setRefreshKey((value) => value + 1); }} disabled={isLoading} aria-label="تحديث المحادثة" className="text-gold disabled:opacity-40"><FontAwesomeIcon icon={faRotateRight} /></button>
            </div>
            <div ref={messagesContainerRef} className="flex-1 space-y-4 overflow-y-auto bg-[radial-gradient(circle_at_top,rgba(212,175,55,0.035),transparent_45%)] px-4 py-5" aria-live="polite">
              {isLoading && messages.length === 0 && <p className="text-center text-xs text-white/45">جاري تحميل المحادثة...</p>}
              {!isLoading && !error && messages.length === 0 && (
                <div className="mx-auto max-w-[260px] py-10 text-center">
                  <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-gold/20 bg-gold/10 text-gold"><FontAwesomeIcon icon={faComments} /></div>
                  <p className="text-xs font-bold text-white/65">ابدأ محادثتك مع المستر</p>
                  <p className="mt-2 text-xs leading-6 text-white/40">اكتب سؤالك أو أرفق صورة للجزء اللي محتاج مساعدة فيه.</p>
                </div>
              )}
              {messages.map((item) => <ChatMessage key={item.id} message={item} />)}
            </div>
            <form onSubmit={handleSubmit} className="shrink-0 border-t border-white/10 bg-[#0d1b2c] p-3">
              <div className="flex items-end gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-2 transition-colors focus-within:border-gold/30">
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleImage} />
                <button type="button" onClick={() => fileRef.current?.click()} disabled={sending} aria-label="إرفاق صورة" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white/50 transition-colors hover:bg-gold/10 hover:text-gold disabled:opacity-40"><FontAwesomeIcon icon={faImage} /></button>
                <textarea value={message} onChange={(event) => setMessage(event.target.value)} maxLength={4000} placeholder="اكتب سؤالك هنا..." rows={1} disabled={sending}
                  className="max-h-24 min-h-10 flex-1 resize-none bg-transparent px-1 py-2 text-sm leading-6 text-white outline-none placeholder:text-white/25 disabled:opacity-60" />
                <button type="submit" aria-label="إرسال الرسالة" disabled={!message.trim() || sending}
                  className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-gold text-midnight transition-colors hover:bg-gold-light disabled:cursor-not-allowed disabled:opacity-40"><FontAwesomeIcon icon={faPaperPlane} className="text-sm" /></button>
              </div>
              {error && <p role="alert" className="mt-2 text-center text-xs text-red-400">{error}</p>}
              {notice && <p role="status" className="mt-2 text-center text-xs text-amber-300">{notice}</p>}
              {sending && <p role="status" className="mt-2 text-center text-xs text-white/45">جاري إرسال الرسالة...</p>}
              <p className="mt-2 text-center text-[10px] text-white/35">الصور تُضغط قبل إرسالها، وحد الحجم النهائي 500 كيلوبايت</p>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
