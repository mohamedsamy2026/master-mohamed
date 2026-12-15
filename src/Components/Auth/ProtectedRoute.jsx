import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../../context/authContextValue";
import SuspendedAccount from './SuspendedAccount';

export default function ProtectedRoute({ children, admin = false }) {
  const { session, profile, loading, profileError, refreshProfile } = useAuth();
  const location = useLocation();

  if (loading) return <div role="status" className="p-6 text-center">جاري التحقق من الحساب...</div>;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (!profile) {
    return (
      <div dir="rtl" role="alert" className="mx-auto max-w-lg p-8 text-center text-white">
        <p>{profileError || "بيانات الحساب غير متاحة حاليًا."}</p>
        <button type="button" onClick={() => void refreshProfile()}
          className="mt-4 rounded-lg bg-gold px-5 py-2 font-bold text-midnight">
          إعادة المحاولة
        </button>
      </div>
    );
  }
  if (profile.isSuspended) {
    return (
      <div dir="rtl" className="mx-auto max-w-lg space-y-4 px-5 py-20">
        <SuspendedAccount />
        <button type="button" className="font-bold text-gold underline" onClick={() => void refreshProfile()}>تحقق من حالة الحساب</button>
      </div>
    );
  }
  if (admin && profile.role !== "admin") return <Navigate to="/dashboard-student" replace />;
  if (!admin && profile.role === "admin") return <Navigate to="/dashboard-master" replace />;
  return children;
}
