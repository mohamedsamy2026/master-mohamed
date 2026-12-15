import { useEffect, useState } from "react";

let sequence = 0;

export default function NotificationToasts() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const onNotice = (event) => {
      const message = event.detail?.message;
      if (!message) return;
      const item = { id: ++sequence, message, type: event.detail?.type || "error" };
      setItems((old) => [...old.slice(-2), item]);
    };
    window.addEventListener("alghazi:notice", onNotice);
    return () => window.removeEventListener("alghazi:notice", onNotice);
  }, []);
  return (
    <div dir="rtl" className="pointer-events-none fixed inset-x-3 top-3 z-[6000] mx-auto flex max-w-lg flex-col gap-2" aria-live="assertive" aria-atomic="false">
      {items.map((item) => (
        <div key={item.id} role="alert" className="pointer-events-auto flex items-start justify-between gap-4 rounded-xl border border-danger/30 bg-[#211923] px-4 py-3 text-sm font-bold leading-6 text-white shadow-xl">
          <span>{item.message}</span>
          <button type="button" className="shrink-0 rounded-lg border border-white/20 px-2 py-1 text-xs text-white hover:bg-white/10" onClick={() => setItems((old) => old.filter((entry) => entry.id !== item.id))}>إغلاق</button>
        </div>
      ))}
    </div>
  );
}
