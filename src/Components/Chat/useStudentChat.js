import { useEffect, useRef, useState } from 'react';
import { getMessages } from '../../services/chatService';
import { toArabicError } from '../../utils/arabicErrors';
import { mergeChatPage } from '../../utils/chatMessages';
import { applyChatActivity, markChatMessagesRead, readChatReceipt, soundChatMessage } from '../../utils/chatUnread';

function browserStorage() {
  try { return window.localStorage; } catch { return null; }
}

function save(storage, key, value) {
  try { storage?.setItem(key, JSON.stringify(value)); } catch { /* Keep the live session usable. */ }
}

function isMuted(key) {
  try { return browserStorage()?.getItem(key) === 'true'; } catch { return false; }
}

export function useStudentChat(studentId) {
  const key = `alghazi:chat-receipt:${studentId}`;
  const soundKey = `${key}:muted`;
  const [unread, setUnread] = useState(() => readChatReceipt(browserStorage(), key).unread);
  const [muted, setMuted] = useState(() => isMuted(soundKey));
  const [view, setView] = useState('closed');
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const controls = useRef(null);
  const cursor = useRef(null);

  useEffect(() => {
    if (!studentId) return;
    const storage = browserStorage();
    const controller = new AbortController();
    let state = readChatReceipt(storage, key);
    let scan = null;
    let view = 'closed';
    let requestedView = null;
    let snapshotHead = 0;
    let lastActivity = performance.now();
    let lastFetched = -Infinity;
    let timer;
    let running = false;
    let more = false;
    let failures = 0;
    let soundReady = false;
    let muted = isMuted(soundKey);
    let audio;

    function setReceipt(next) {
      if (state === next) return;
      state = next;
      setUnread(state.unread);
      save(storage, key, state);
    }

    function schedule() {
      clearTimeout(timer);
      if (controller.signal.aborted || document.visibilityState !== 'visible') return;
      const idle = performance.now() - lastActivity;
      const closedDelay = idle >= 180_000 ? 60_000 : 30_000;
      const openDelay = idle >= 180_000 ? 20_000 : idle >= 60_000 ? 10_000 : 3000;
      const delay = failures ? Math.min(60_000, 10_000 * 2 ** (failures - 1))
        : (requestedView || more) ? 300 : view === 'closed' ? closedDelay : openDelay;
      timer = setTimeout(() => void refresh(), delay);
    }

    async function refresh() {
      if (controller.signal.aborted || running || document.visibilityState !== 'visible') return;
      clearTimeout(timer);
      running = true;
      const display = requestedView;
      const after = display ? display.after : scan?.cursor ?? state.cursor;
      const summary = !display && (view !== 'latest' || Boolean(scan));
      try {
        const page = await getMessages(after, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
          { changes: after != null, summary });
        if (controller.signal.aborted) return;
        if (display) {
          if (requestedView === display) {
            requestedView = null;
            setMessages(mergeChatPage([], page));
            cursor.current = page.cursor;
            if (view === 'latest') {
              snapshotHead = page.cursor;
              more = more || page.cursor > state.cursor;
            }
            setLoading(false);
          }
        } else {
          const next = applyChatActivity(state, scan, page);
          if (next.arrived && soundReady && !muted && document.visibilityState === 'visible') soundChatMessage(audio);
          more = next.more || snapshotHead > next.state.cursor;
          if (!more) soundReady = true;
          scan = next.scan;
          setReceipt(next.state);
          if (!summary && view === 'latest' && !requestedView) {
            if (page.resetAt || page.reset) requestedView = { after: undefined };
            else {
              cursor.current = Math.max(cursor.current ?? 0, page.cursor);
              setMessages(previous => mergeChatPage(previous, page));
            }
          }
        }
        setError('');
        failures = 0;
      } catch (problem) {
        if (!controller.signal.aborted) {
          if (view !== 'closed') setError(toArabicError(problem, 'تعذّر تحميل المحادثة. حاول مرة أخرى.'));
          failures++;
          setLoading(false);
        }
      } finally {
        running = false;
        lastFetched = performance.now();
        schedule();
      }
    }

    function onVisible() {
      if (document.visibilityState === 'hidden') clearTimeout(timer);
      else if (performance.now() - lastFetched >= 1500 || requestedView) void refresh();
      else if (!running) schedule();
    }

    function unlockAudio() {
      if (muted) return;
      try {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) return;
        audio ??= new Context();
        if (audio.state === 'suspended') void audio.resume().catch(() => {});
      } catch { /* Audio is optional on this browser. */ }
    }

    controls.current = {
      refresh,
      show(next, after) {
        view = next;
        setView(next);
        requestedView = next === 'closed' ? null : { after };
        setLoading(Boolean(requestedView));
        if (requestedView) {
          failures = 0;
          lastActivity = performance.now();
          setError('');
          setMessages([]);
          cursor.current = null;
          void refresh();
        } else if (!running) schedule();
      },
      activity() {
        const idle = performance.now() - lastActivity >= 60_000;
        lastActivity = performance.now();
        if (idle && !running && !failures) onVisible();
      },
      read(visible) {
        if (view === 'closed' || document.visibilityState !== 'visible') return;
        const next = markChatMessagesRead(state, scan, visible);
        scan = next.scan;
        setReceipt(next.state);
      },
      toggleMute() {
        muted = !muted;
        setMuted(muted);
        save(storage, soundKey, muted);
        if (!muted) unlockAudio();
      },
    };
    void refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio);
    return () => {
      controller.abort();
      clearTimeout(timer);
      controls.current = null;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      if (audio) void audio.close().catch(() => {});
    };
  }, [studentId, key, soundKey]);

  return { unread, muted, view, messages, setMessages, error, loading, controls, cursor };
}
