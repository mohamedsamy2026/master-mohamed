import { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faImage, faCheck } from '@fortawesome/free-solid-svg-icons';
import { getChatImage } from '../../services/chatService';

export default function ChatMessage({ message }) {
  const isStudent = message.senderRole === 'student';
  const imageContainerRef = useRef(null);
  const [loadedImage, setLoadedImage] = useState(null);
  const imageUrl = message.imageUrl || loadedImage;
  const [imageStatus, setImageStatus] = useState('loading');
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    if (message.type !== 'image') return undefined;
    if (message.imageUrl) return undefined;

    let active = true;
    let started = false;
    let observer;
    const fetchImage = () => {
      if (started || !active) return;
      started = true;
      void getChatImage(message.id, message.revision).then((url) => {
        if (!active) return;
        setLoadedImage(url);
        setImageStatus(url ? 'ready' : 'error');
      });
    };

    if (typeof IntersectionObserver === 'undefined' || !imageContainerRef.current) {
      fetchImage();
    } else {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          fetchImage();
          observer.disconnect();
        }
      }, { rootMargin: '200px 0px' });
      observer.observe(imageContainerRef.current);
    }
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [message.id, message.type, message.imageUrl, message.revision, retryKey]);

  return (
    <div className={`flex ${isStudent ? 'justify-start' : 'justify-end'}`}>
      <div className={`max-w-[82%] ${isStudent ? 'items-start' : 'items-end'}`}>
        {message.type === 'text' && (
          <div className={`whitespace-pre-wrap break-words rounded-2xl px-4 py-3 text-sm leading-7 ${isStudent ? 'rounded-tr-md bg-gold text-midnight' : 'rounded-tl-md border border-white/10 bg-[#142438] text-white/80'}`}>
            {message.text}
          </div>
        )}
        {message.type === 'image' && (
          <div ref={imageContainerRef} className={`overflow-hidden rounded-2xl border border-white/10 bg-[#142438] ${isStudent ? 'rounded-tr-md' : 'rounded-tl-md'}`}>
            {imageUrl ? (
              <img src={imageUrl} alt="صورة ضمن المحادثة" loading="lazy" decoding="async" className="max-h-64 max-w-full object-contain" />
            ) : (
              <div className="flex h-32 flex-col items-center justify-center gap-2 bg-white/[0.03] px-4 text-center text-white/40">
                <FontAwesomeIcon icon={faImage} className="text-2xl" />
                {imageStatus === 'error' ? (
                  <button type="button" className="text-xs text-gold underline" onClick={() => { setImageStatus('loading'); setRetryKey((n) => n + 1); }}>تعذّر تحميل الصورة، إعادة المحاولة</button>
                ) : (
                  <p className="text-xs">جاري تحميل الصورة...</p>
                )}
              </div>
            )}
            {message.text && <div className="whitespace-pre-wrap break-words px-4 py-3 text-xs leading-6 text-white/70">{message.text}</div>}
          </div>
        )}
        <div className={`mt-1.5 flex items-center gap-1.5 text-[10px] text-white/40 ${isStudent ? 'justify-start' : 'justify-end'}`}>
          <span>{message.createdAt}</span>
          {isStudent && <FontAwesomeIcon icon={faCheck} className="text-gold" />}
        </div>
      </div>
    </div>
  );
}
