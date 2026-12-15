import { useEffect, useRef } from "react";

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled])',
  'select:not([disabled])', 'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

// Focus stays inside the active dialog, and returns to the trigger on close.
// When a confirmation dialog is stacked on top of a regular dialog, only the
// confirmation handles Tab and Escape.
export default function useModalFocus(isOpen, onClose, busy = false, isConfirm = false) {
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => { busyRef.current = busy; }, [busy]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const previous = document.activeElement;
    const dialog = dialogRef.current;
    const initial = dialog?.querySelector(FOCUSABLE) || dialog;
    initial?.focus();

    function onKeyDown(event) {
      if (!dialogRef.current) return;
      if (!isConfirm && document.querySelector('[role="alertdialog"]')) return;
      if (event.key === "Escape") {
        if (busyRef.current) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = [...dialogRef.current.querySelectorAll(FOCUSABLE)]
        .filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!dialogRef.current.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previous?.isConnected && typeof previous.focus === "function") previous.focus();
    };
  }, [isOpen, isConfirm]);

  return dialogRef;
}
