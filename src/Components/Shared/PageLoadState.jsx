/** Consistent UI for pending requests and failed requests (never report empty until success). */
export default function PageLoadState({
  loading = false,
  error = "",
  onRetry,
  label = "جاري تحميل البيانات...",
  className = "",
}) {
  return (
    <section dir="rtl" aria-busy={loading} aria-live="polite" role={error ? "alert" : "status"}
      className={`mx-auto w-full max-w-5xl px-5 py-10 sm:px-8 ${className}`}>
      <div className="rounded-2xl border border-white/10 bg-[#0c1a2b] p-6 shadow-[0_12px_40px_rgba(0,0,0,0.15)] sm:p-8">
        {error ? (
          <div className="text-center">
            <h2 className="text-lg font-black text-white">تعذر تحميل البيانات</h2>
            <p className="mx-auto mt-3 max-w-lg text-sm leading-7 text-white/65">{error}</p>
            {onRetry && <button type="button" onClick={onRetry}
              className="mt-5 rounded-xl bg-gold px-6 py-3 text-sm font-extrabold text-midnight hover:bg-gold-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold">
              إعادة المحاولة
            </button>}
          </div>
        ) : (
          <>
            <p className="mb-6 text-sm font-bold text-gold">{label}</p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
              {[0, 1, 2].map((item) => (
                <div key={item} className="animate-pulse rounded-xl border border-white/5 bg-white/[0.025] p-4 motion-reduce:animate-none">
                  <div className="h-24 rounded-lg bg-white/10" />
                  <div className="mt-4 h-4 w-3/4 rounded bg-white/10" />
                  <div className="mt-3 h-3 w-1/2 rounded bg-white/10" />
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
