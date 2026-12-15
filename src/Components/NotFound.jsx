import { Link } from "react-router-dom";

export default function NotFound() {
  return (
    <main dir="rtl" className="flex min-h-screen flex-col items-center justify-center gap-5 bg-[#081626] px-5 text-center text-white">
      <h1 className="text-5xl font-black text-gold">404</h1>
      <p className="text-xl font-bold">الصفحة المطلوبة غير موجودة</p>
      <Link to="/" className="rounded-xl bg-gold px-6 py-3 font-bold text-midnight">العودة للرئيسية</Link>
    </main>
  );
}
