import { Link } from "react-router-dom";

export default function PaymentStatus({ result, busy, onVerify, onRetry }) {
  const { state, receipt } = result;
  const reviewed = receipt?.status === "approved" || receipt?.status === "rejected";
  const saved = state === "saved";
  return (
    <main dir="rtl" className="mx-auto min-h-[70vh] max-w-3xl px-5 pb-20 pt-32 text-center">
      <section role="status" className="rounded-3xl border border-white/10 bg-[#0c1a2b] p-8">
        <h1 className="text-2xl font-black">
          {reviewed ? (receipt.status === "approved" ? "تم قبول طلبك" : "تم رفض طلبك")
            : saved ? "تم حفظ طلبك" : "لم نتأكد بعد من حفظ طلبك"}
        </h1>
        <p className="mt-4 text-sm leading-7 text-white/70">
          {reviewed ? "يمكنك التواصل مع الدعم لمراجعة التفاصيل."
            : saved ? (busy ? "جارٍ تحميل الرقم المرجعي." : "تعذّر تحميل الرقم المرجعي. يمكنك التحقق منه دون إعادة إرسال الطلب.")
            : state === "missing" ? "لم يظهر طلب مطابق حتى الآن. تحقّق مجددًا أو أعد إرسال بيانات التحويل نفسه."
            : "تعذّر التحقق من الطلب. راجع اتصالك ثم تحقّق من حالته."}
          {" "}لا تحوّل المبلغ مرة أخرى.
        </p>
        {receipt?.referenceNumber && <p dir="ltr" className="mt-4 font-black text-gold">{receipt.referenceNumber}</p>}
        <div className="mt-6 flex flex-wrap justify-center gap-4">
          {!reviewed && <button type="button" disabled={busy} onClick={onVerify}
            className="rounded-xl bg-gold px-5 py-3 text-sm font-bold text-midnight disabled:opacity-50">
            {busy ? "جارٍ التحقق..." : "التحقق من الطلب"}
          </button>}
          {state === "missing" && <button type="button" disabled={busy} onClick={onRetry}
            className="rounded-xl border border-white/20 px-5 py-3 text-sm font-bold disabled:opacity-50">
            إعادة إرسال بيانات التحويل نفسه
          </button>}
          <Link to="/dashboard-student/support" className="px-4 py-3 text-sm font-bold text-gold">الدعم والمساعدة</Link>
        </div>
      </section>
    </main>
  );
}
