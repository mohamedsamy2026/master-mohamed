import { useEffect, useRef } from "react";
import { markAdminRequestsSeen } from "../services/masterUnreadService";

export default function useViewedAdminRequests(kind, rows, enabled = true) {
  const seen = useRef(new Set());
  useEffect(() => {
    if (!enabled || !rows?.length || typeof IntersectionObserver !== "function") return;
    const pending = new Set();
    let timer;
    let busy = false;
    let active = true;
    async function flush() {
      if (!active || busy || document.hidden || !pending.size) return;
      busy = true;
      const ids = [...pending];
      try {
        await markAdminRequestsSeen(kind, ids);
        ids.forEach(id => { seen.current.add(id); pending.delete(id); });
      } catch {
        if (active) timer = setTimeout(() => void flush(), 10_000);
        return;
      } finally {
        busy = false;
      }
      if (active && pending.size) timer = setTimeout(() => void flush(), 250);
    }
    const observer = new IntersectionObserver(entries => {
      if (document.hidden) return;
      for (const entry of entries) {
        const id = entry.target.dataset.requestReceipt;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.25 && !seen.current.has(id)) pending.add(id);
      }
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), 250);
    }, { threshold: 0.25 });
    const elements = [...document.querySelectorAll("[data-request-receipt]")];
    const observe = () => {
      observer.disconnect();
      if (!document.hidden) {
        elements.forEach(element => observer.observe(element));
        void flush();
      }
    };
    observe();
    document.addEventListener("visibilitychange", observe);
    return () => {
      active = false;
      observer.disconnect();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", observe);
    };
  }, [kind, rows, enabled]);
}
