import usePublicContacts from '../../hooks/usePublicContacts';
import { whatsappLink } from '../../utils/contactLinks';

export default function SuspendedAccount() {
  const contacts = usePublicContacts();
  const support = whatsappLink(contacts.supportWhatsApp) || contacts.telegramUrl;
  return (
    <div role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 p-4 text-sm text-red-200">
      <p>حساب الطالب موقوف مؤقتًا. تواصل مع الدعم لمراجعة حالته.</p>
      {support && <a href={support} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block font-bold underline">التواصل مع الدعم</a>}
    </div>
  );
}
