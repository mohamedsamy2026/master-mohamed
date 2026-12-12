import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faImage, faCheck } from '@fortawesome/free-solid-svg-icons';

export default function ChatMessage({ message }) {
  const isStudent = message.senderRole === 'student';
  return (
    <div className={`flex ${isStudent ? 'justify-start' : 'justify-end'}`}>
      <div className={`max-w-[82%] ${isStudent ? 'items-start' : 'items-end'}`}>
        {message.type === 'text' && (
          <div className={`whitespace-pre-wrap break-words rounded-2xl px-4 py-3 text-sm leading-7 ${isStudent ? 'rounded-tr-md bg-gold text-midnight' : 'rounded-tl-md border border-white/10 bg-[#142438] text-white/80'}`}>
            {message.text}
          </div>
        )}
        {message.type === 'image' && (
          <div className={`overflow-hidden rounded-2xl border border-white/10 bg-[#142438] ${isStudent ? 'rounded-tr-md' : 'rounded-tl-md'}`}>
            {message.imageUrl ? (
              <img src={message.imageUrl} alt="صورة ضمن المحادثة" loading="lazy" className="max-h-64 max-w-full object-contain" />
            ) : (
              <div className="flex h-32 flex-col items-center justify-center gap-2 bg-white/[0.03] text-white/40">
                <FontAwesomeIcon icon={faImage} className="text-2xl" />
                <p className="text-xs">تعذّر عرض الصورة حاليًا</p>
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
