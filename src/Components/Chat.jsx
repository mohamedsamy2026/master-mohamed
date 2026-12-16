import { toArabicError } from '../utils/arabicErrors';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faComments, faXmark, faPaperPlane, faImage, faRotateRight, faVolumeHigh, faVolumeXmark } from '@fortawesome/free-solid-svg-icons';
import ChatMessage from './Chat/ChatMessage';
import { prepareMessage, sendMessage } from '../services/chatService';
import { mergeChatPage } from '../utils/chatMessages';
import { useStudentChat } from './Chat/useStudentChat';

export default function Chat({ studentId }) {
  const messagesContainerRef = useRef(null);
  const fileRef = useRef(null);
  const buttonRef = useRef(null);
  const closeRef = useRef(null);
  const { view, muted, unread, loading: isLoading, messages, setMessages, error, controls, cursor: cursorRef } = useStudentChat(studentId);
  const isOpen = view !== 'closed';
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const pendingRef = useRef(null);
  const sendingRef = useRef(false);
  const [sendError, setSendError] = useState('');
  const [canRetrySend, setCanRetrySend] = useState(false);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (container) container.scrollTop = view === 'older' ? 0 : container.scrollHeight;
  }, [messages, view]);

  useEffect(() => {
    if (isOpen && window.matchMedia('(min-width: 64rem)').matches) closeRef.current?.focus({ preventScroll: true });
  }, [isOpen]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const items = [...container.querySelectorAll('[data-chat-incoming]')];
    function checkVisible(candidates) {
      const bounds = container.getBoundingClientRect();
      const visible = candidates.filter(item => {
        const rect = item.getBoundingClientRect();
        const image = item.dataset.chatImage && item.querySelector('img');
        if (item.dataset.chatImage && !(image?.complete && image.naturalWidth)) return false;
        return rect.height > 0 &&
          Math.min(bounds.bottom, rect.bottom) - Math.max(bounds.top, rect.top) >= Math.min(rect.height * 0.15, 24);
      });
      controls.current?.read(visible.map(item => ({ id: item.dataset.chatIncoming, revision: Number(item.dataset.revision) })));
    }
    const recheck = () => checkVisible(items);
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      checkVisible(entries.filter(entry => entry.isIntersecting).map(entry => entry.target));
    }, { root: container, threshold: [0, 0.02, 0.15] });
    items.forEach(item => observer?.observe(item));
    if (!observer) container.addEventListener('scroll', recheck, { passive: true });
    container.addEventListener('load', recheck, true);
    document.addEventListener('visibilitychange', recheck);
    recheck();
    return () => {
      observer?.disconnect();
      container.removeEventListener('scroll', recheck);
      container.removeEventListener('load', recheck, true);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [messages, view, controls]);

  function closeChat() {
    controls.current?.show('closed');
    if (window.matchMedia('(min-width: 64rem)').matches) buttonRef.current?.focus({ preventScroll: true });
  }

  async function send(attempt) {
    if (sendingRef.current) return;
    sendingRef.current = true;
    pendingRef.current = attempt;
    setSending(true);
    setSendError('');
    setNotice('');
    try {
      attempt.payload ??= await prepareMessage(attempt);
      const sent = await sendMessage(attempt.payload);
      pendingRef.current = null;
      setCanRetrySend(false);
      if (view === 'older') controls.current?.show('latest');
      else if (cursorRef.current == null || sent.revision > cursorRef.current) {
        setMessages(previous => mergeChatPage(previous, { messages: [sent] }));
      }
      setMessage('');
      if (sent.telegramQueued) setNotice('تم حفظ رسالتك. إشعار المستر في انتظار الإرسال.');
      else if (!sent.alreadySaved && sent.telegramDelivered === false) setNotice('تم حفظ رسالتك، لكن إشعار المستر غير متاح حاليًا.');
    } catch (failure) {
      setSendError(toArabicError(failure, 'تعذّر تأكيد حفظ الرسالة. حاول مرة أخرى.'));
      setCanRetrySend(Boolean(attempt.payload));
      if (!attempt.payload) pendingRef.current = null;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (pendingRef.current) await send(pendingRef.current);
    else if (message.trim()) await send({ id: crypto.randomUUID(), type: 'text', text: message });
  }

  async function handleImage(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file && !pendingRef.current) await send({ id: crypto.randomUUID(), type: 'image', text: message, file });
  }

  const unreadEntries = Object.entries(unread);
  const firstInView = messages.reduce((first, item) => Math.min(first, item.revision ?? Infinity), Infinity);
  const visibleIds = new Set(messages.map(item => item.id));
  const olderUnread = unreadEntries.reduce((first, [id, revision]) =>
    !visibleIds.has(id) && (view === 'older' || revision < firstInView) ? Math.min(first, revision) : first, Infinity);
  const showOlder = !isLoading && !error && Number.isFinite(olderUnread) && messages.length > 0;

  return createPortal(
    <>
      <button ref={buttonRef} type="button" onClick={() => controls.current?.show('latest')}
        aria-label={unreadEntries.length && !isOpen ? `فتح محادثة المستر، ${unreadEntries.length} رسائل غير مقروءة` : 'فتح محادثة المستر'}
        aria-expanded={isOpen}
        className="fixed bottom-6 right-6 z-50 flex h-14 w-14 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-gold/30 bg-midnight text-gold shadow-[0_10px_35px_rgba(0,0,0,0.4)] transition-all duration-300 hover:-translate-y-1 hover:border-gold/60 hover:bg-[#13263b] lg:right-auto lg:left-6">
        <FontAwesomeIcon icon={faComments} className="text-xl" />
        {!isOpen && unreadEntries.length > 0 && <span aria-hidden="true" className="absolute -top-1 -left-1 min-w-6 rounded-full bg-red-500 px-1 text-xs leading-6 font-black text-white">{unreadEntries.length}</span>}
      </button>

      {isOpen && (
        <div dir="rtl" className="fixed inset-0 z-100 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[2px] sm:items-end sm:justify-start sm:p-5 lg:z-[110] lg:justify-end">
          <div onPointerDown={() => controls.current?.activity()} onKeyDown={event => {
            controls.current?.activity();
            if (event.key === 'Escape' && window.matchMedia('(min-width: 64rem)').matches) closeChat();
          }} className="flex h-full w-full flex-col overflow-hidden border border-gold/20 bg-midnight shadow-[0_25px_80px_rgba(0,0,0,0.55)] sm:h-[620px] sm:w-[390px] sm:rounded-2xl lg:max-h-[calc(100dvh-2.5rem)]" role="dialog" aria-label="محادثة المستر">
            <div className="relative flex shrink-0 items-center justify-between border-b border-white/10 bg-[#0d1b2c] px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-gold/20 bg-gold/10 text-gold"><FontAwesomeIcon icon={faComments} /></div>
                <div>
                  <h3 className="text-sm font-extrabold text-warm-white">محادثة المستر</h3>
                  <p className="mt-1 text-[11px] text-white/45">اسأل عن دروسك وتابع الرد هنا</p>
                </div>
              </div>
              <button ref={closeRef} type="button" onClick={closeChat} aria-label="إغلاق الشات" className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg bg-red-500 text-white transition-colors hover:bg-red-600"><FontAwesomeIcon icon={faXmark} /></button>
            </div>
            <div className="flex shrink-0 items-center justify-between border-b border-white/5 bg-[#0b1828] px-5 py-2.5">
              <div className="flex items-center gap-2 text-[11px] font-semibold text-white/55">
                {view === 'older' && <button type="button" onClick={() => controls.current?.show('latest')} className="text-gold underline">أحدث الرسائل</button>}
                {showOlder && <button type="button" onClick={() => controls.current?.show('older', olderUnread - 1)} className="text-gold underline">رسائل غير مقروءة</button>}
                {view === 'latest' && !showOlder && <p>يتم تحديث الردود تلقائيًا أثناء فتح المحادثة</p>}
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <button type="button" onClick={() => controls.current?.toggleMute()} aria-pressed={muted} aria-label="كتم صوت الإشعارات" className="text-gold"><FontAwesomeIcon icon={muted ? faVolumeXmark : faVolumeHigh} /></button>
                <button type="button" onClick={() => { void controls.current?.refresh(); }} disabled={isLoading} aria-label="تحديث المحادثة" className="text-gold disabled:opacity-40"><FontAwesomeIcon icon={faRotateRight} /></button>
              </div>
            </div>
            <div ref={messagesContainerRef} onScroll={() => controls.current?.activity()} className="flex-1 space-y-4 overflow-y-auto bg-[radial-gradient(circle_at_top,rgba(212,175,55,0.035),transparent_45%)] px-4 py-5" aria-live="polite">
              {isLoading && messages.length === 0 && <p className="text-center text-xs text-white/45">جاري تحميل المحادثة...</p>}
              {!isLoading && !error && messages.length === 0 && (
                <div className="mx-auto max-w-[260px] py-10 text-center">
                  <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-gold/20 bg-gold/10 text-gold"><FontAwesomeIcon icon={faComments} /></div>
                  <p className="text-xs font-bold text-white/65">ابدأ محادثتك مع المستر</p>
                  <p className="mt-2 text-xs leading-6 text-white/40">اكتب سؤالك أو أرفق صورة للجزء اللي محتاج مساعدة فيه.</p>
                </div>
              )}
              {messages.map((item) => <div key={`${item.id}:${item.revision || ''}`}
                data-chat-incoming={item.senderRole === 'master' && item.revision ? item.id : undefined}
                data-chat-image={item.type === 'image' ? 'true' : undefined} data-revision={item.revision}>
                <ChatMessage message={item} />
              </div>)}
            </div>
            <form onSubmit={handleSubmit} className="shrink-0 border-t border-white/10 bg-[#0d1b2c] p-3">
              <div className="flex items-end gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-2 transition-colors focus-within:border-gold/30">
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleImage} />
                <button type="button" onClick={() => fileRef.current?.click()} disabled={sending || canRetrySend} aria-label="إرفاق صورة" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white/50 transition-colors hover:bg-gold/10 hover:text-gold disabled:opacity-40"><FontAwesomeIcon icon={faImage} /></button>
                <textarea value={message} onChange={(event) => setMessage(event.target.value)} placeholder="اكتب سؤالك هنا..." rows={1} disabled={sending || canRetrySend}
                  className="max-h-24 min-h-10 flex-1 resize-none bg-transparent px-1 py-2 text-sm leading-6 text-white outline-none placeholder:text-white/25 disabled:opacity-60" />
                <button type="submit" aria-label={canRetrySend ? 'إعادة إرسال الرسالة' : 'إرسال الرسالة'} disabled={(!message.trim() && !canRetrySend) || sending}
                  className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-gold text-midnight transition-colors hover:bg-gold-light disabled:cursor-not-allowed disabled:opacity-40"><FontAwesomeIcon icon={faPaperPlane} className="text-sm" /></button>
              </div>
              {error && <p role="alert" className="mt-2 text-center text-xs text-red-400">{error}</p>}
              {sendError && <p role="alert" className="mt-2 text-center text-xs text-red-400">{sendError}</p>}
              {canRetrySend && !sending && <button type="button" className="mx-auto mt-2 block text-xs text-white/70" onClick={() => {
                pendingRef.current = null;
                setCanRetrySend(false);
                setSendError('');
                setMessage('');
              }}>تجاهل إعادة المحاولة</button>}
              {notice && <p role="status" className="mt-2 text-center text-xs text-amber-300">{notice}</p>}
              {sending && <p role="status" className="mt-2 text-center text-xs text-white/45">جاري إرسال الرسالة...</p>}
              <p className="mt-2 text-center text-[10px] text-white/50">الحد 900 حرف مع الصورة و4000 للرسالة النصية. تُضغط الصور حتى 500 كيلوبايت.</p>
            </form>
          </div>
        </div>
      )}
    </>, document.body
  );
}
