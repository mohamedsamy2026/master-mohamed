import { Suspense } from "react";
import { Outlet } from "react-router-dom";
import PageLoadState from "../Shared/PageLoadState";
import Navbar from "../Navbar";
import Footer from "../Footer";
import DashboardSidebar from "./DashboardSidebar";
import Chat from "../Chat";
import { useAuth } from "../../context/authContextValue";

export default function DashboardLayout() {
  const { profile } = useAuth();
  return (
    <div dir="rtl" className="min-h-screen bg-midnight text-white">
      <Navbar />

      <div className="flex w-full lg:min-h-screen">
        <DashboardSidebar />

        <main className="min-w-0 flex-1 bg-midnight">
          <Suspense fallback={<PageLoadState loading label="جاري فتح القسم..." />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      {profile?.id && <Chat key={profile.id} studentId={profile.id} />}

      <Footer />
    </div>
  );
}
