import { useEffect, useState } from 'react';
import { isBackendConfigured, requireSupabase, unwrap } from '../lib/supabaseClient';
import { getCachedQuery, getCachedQuerySnapshot } from '../lib/queryCache';
import { normalizeTelegramUrl } from '../utils/contactLinks';

const defaults = { telegramUrl: '', supportWhatsApp: '' };

function loadContacts() {
  return getCachedQuery('public:contacts', async () => {
    const data = await unwrap(requireSupabase().rpc('public_contact_links'));
    let telegramUrl = '';
    if (data?.telegramUrl) {
      try { telegramUrl = normalizeTelegramUrl(data.telegramUrl); } catch { /* Ignore invalid URLs. */ }
    }
    return { telegramUrl, supportWhatsApp: data?.supportWhatsApp || '' };
  }, 60_000);
}

export default function usePublicContacts() {
  const [contacts, setContacts] = useState(() => getCachedQuerySnapshot('public:contacts') ?? defaults);
  useEffect(() => {
    let active = true;
    async function refresh() {
      if (!isBackendConfigured) return;
      try {
        const updated = await loadContacts();
        if (active) setContacts(updated);
      } catch { /* Keep the last successfully loaded public contacts. */ }
    }
    void refresh();
    window.addEventListener('alghazi:contact-updated', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('alghazi:contact-updated', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  return contacts;
}
