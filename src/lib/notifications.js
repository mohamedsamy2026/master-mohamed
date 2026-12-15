// Centralized UI feedback. Keep sensitive exception objects out of the event.
export function notifyError(message) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("alghazi:notice", {
    detail: { type: "error", message: String(message || "حدث خطأ غير متوقع.") },
  }));
}
