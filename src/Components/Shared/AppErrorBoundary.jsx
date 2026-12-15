import { Component } from "react";

// A crash in one lazy-loaded route should not leave an unresponsive blank page.
export default class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false, resetKey: props.resetKey };
  }
  static getDerivedStateFromError() { return { failed: true }; }
  static getDerivedStateFromProps(props, state) {
    // Reset on navigation without unmounting the persistent dashboard layout.
    if (props.resetKey !== state.resetKey) {
      return { failed: false, resetKey: props.resetKey };
    }
    return null;
  }
  componentDidCatch(error, info) {
    console.error("Route rendering failed", error, info.componentStack);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main dir="rtl" role="alert" className="flex min-h-screen flex-col items-center justify-center gap-5 bg-midnight px-5 text-center text-white">
        <h1 className="text-xl font-black">تعذر عرض الصفحة</h1>
        <p className="max-w-lg text-sm leading-7 text-white/70">حصل خطأ أثناء عرض الصفحة. لم يتم حذف بياناتك. حاول إعادة تحميلها، ولو استمر الخطأ تواصل مع الدعم.</p>
        <div className="flex flex-wrap justify-center gap-3">
          <button className="rounded-xl bg-gold px-5 py-3 font-extrabold text-midnight" type="button" onClick={() => window.location.reload()}>إعادة تحميل الصفحة</button>
          <a className="rounded-xl border border-white/20 px-5 py-3 font-extrabold" href="/">العودة للرئيسية</a>
        </div>
      </main>
    );
  }
}
