import { getNewPasswordError } from '../../utils/passwordPolicy';
import { getGradeLabel } from "../../utils/gradeUtils";
import { GOVERNORATES, getGovernorateLabel } from "../../utils/governorates";
import { toArabicError } from "../../utils/arabicErrors";
import { studentContactEditError } from "../../utils/studentContactValidation";
// COMPONENTS

import DashboardEmptyState from "../../Components/DashboardStudent/EmptyState";

// SERVICES

import { updateStudent } from "../../services/studentService";
import { studentFromProfile } from "../../utils/studentProfile";
import PageLoadState from "../../Components/Shared/PageLoadState";
import { useAuth } from "../../context/authContextValue";

// ICONS

import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";

import {
  faEnvelope,
  faGraduationCap,
  faIdCard,
  faLocationDot,
  faPhone,
  faUser,
} from "@fortawesome/free-solid-svg-icons";

// HOOKS

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { changePassword } from "../../services/authService";

export default function DashboardProfile() {
  const { profile, refreshProfile } = useAuth();
  if (!profile) return <PageLoadState error="تعذر قراءة بيانات الحساب. حاول تحديث الصفحة." onRetry={refreshProfile} className="pt-32" />;
  // Changing accounts remounts the form, so a previous student's fields cannot leak.
  return <DashboardProfileContent key={profile.id} profile={profile} refreshProfile={refreshProfile} />;
}

function DashboardProfileContent({ profile, refreshProfile }) {
  const navigate = useNavigate();
  const [passwords, setPasswords] = useState({ current: "", next: "", confirm: "" });
  const [passwordError, setPasswordError] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const currentStudent = studentFromProfile(profile);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => ({
    name: currentStudent?.name || "",
    phone: currentStudent?.phone || "",
    guardianPhone: currentStudent?.guardianPhone || "",
    governorate: currentStudent?.governorate || "",
  }));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");

  async function saveProfile(event) {
    event.preventDefault();
    if (saving || !currentStudent) return;
    setSaveError("");
    setSaveMessage("");
    const normalized = { name: form.name.trim(), phone: form.phone.trim() || null,
      guardianPhone: form.guardianPhone.trim() || null, governorate: form.governorate.trim() || null };
    const changes = Object.fromEntries(Object.entries(normalized).map(([field, value]) => [
      field, String(currentStudent[field] ?? "").trim() === String(value ?? "") ? currentStudent[field] : value,
    ]));
    const validation = studentContactEditError(changes, currentStudent);
    if (validation) { setSaveError(validation); return; }
    setSaving(true);
    try {
      await updateStudent(currentStudent.id, changes);
      await refreshProfile();
      setEditing(false);
      setSaveMessage("تم حفظ بياناتك بنجاح.");
    } catch (error) {
      setSaveError(toArabicError(error, "تعذر حفظ البيانات. حاول مرة أخرى."));
    } finally {
      setSaving(false);
    }
  }

  async function savePassword(event) {
    event.preventDefault();
    setPasswordError("");
    if (getNewPasswordError(passwords.next)) { setPasswordError(getNewPasswordError(passwords.next)); return; }
    if (passwords.next !== passwords.confirm) { setPasswordError("تأكيد كلمة المرور غير مطابق."); return; }
    setPasswordBusy(true);
    try {
      await changePassword(passwords.current, passwords.next);
      navigate("/login", { replace: true });
    } catch (error) {
      setPasswordError(toArabicError(error, "تعذر تغيير كلمة المرور."));
    } finally { setPasswordBusy(false); }
  }

  // حالة عدم وجود بيانات

  if (!currentStudent) {
    return (
      <>
        {/* Header */}

        <section className="relative overflow-hidden border-b border-white/10 bg-[#091726] pt-20 lg:pt-24">
          <div className="absolute -right-20 -top-20 h-72 w-72 rounded-full bg-gold/10 blur-[100px] will-change-transform" />

          <div className="absolute -left-24 bottom-0 h-72 w-72 rounded-full bg-[#10243a]/55 blur-[110px] will-change-transform" />

          <div className="relative z-10 px-5 py-12 sm:px-8 sm:py-14 lg:px-10 lg:py-16">
            <div className="mx-auto max-w-7xl">
              <div className="max-w-2xl">
                <span className="mt-12 inline-flex items-center gap-2 rounded-full border border-gold/20 bg-gold/10 px-4 py-2 text-xs font-bold text-gold lg:mt-3">
                  <FontAwesomeIcon icon={faUser} />
                  الملف الشخصي
                </span>

                <h1 className="mt-5 text-3xl font-black leading-tight text-white sm:text-4xl lg:text-5xl">
                  الملف الشخصي
                </h1>

                <p className="mt-4 max-w-xl text-sm leading-8 text-white/60 sm:text-base">
                  راجع بيانات حسابك المسجلة على المنصة.
                </p>
              </div>
            </div>
          </div>
        </section>

        <div className="mx-auto w-full max-w-7xl px-5 py-10 sm:px-8 lg:px-10 lg:py-12">
          <DashboardEmptyState
            icon={faUser}
            title="لا توجد بيانات للملف الشخصي"
            description="تعذر العثور على بيانات الطالب حاليًا."
          />
        </div>
      </>
    );
  }

  return (
    <>
      {/* Header */}

      <section className="relative overflow-hidden border-b border-white/10 bg-[#091726] pt-20 lg:pt-24">
        <div className="absolute -right-20 -top-20 h-72 w-72 rounded-full bg-gold/10 blur-[100px] will-change-transform" />

        <div className="absolute -left-24 bottom-0 h-72 w-72 rounded-full bg-[#10243a]/55 blur-[110px] will-change-transform" />

        <div className="relative z-10 px-5 py-12 sm:px-8 sm:py-14 lg:px-10 lg:py-16">
          <div className="mx-auto max-w-7xl">
            <div className="max-w-2xl">
              <span className="mt-12 inline-flex items-center gap-2 rounded-full border border-gold/20 bg-gold/10 px-4 py-2 text-xs font-bold text-gold lg:mt-3">
                <FontAwesomeIcon icon={faUser} />
                الملف الشخصي
              </span>

              <h1 className="mt-5 text-3xl font-black leading-tight text-white sm:text-4xl lg:text-5xl">
                الملف الشخصي
              </h1>

              <p className="mt-4 max-w-xl text-sm leading-8 text-white/60 sm:text-base">
                راجع بيانات حسابك المسجلة على المنصة.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Profile Content */}

      <div className="mx-auto w-full max-w-7xl px-5 py-10 sm:px-8 lg:px-10 lg:py-12">
        <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#0c1a2b] shadow-[0_18px_50px_rgba(0,0,0,0.16)]">
          {/* Profile Intro */}

          <div className="border-b border-white/10 bg-[radial-gradient(circle_at_85%_20%,rgba(212,175,55,0.09),transparent_35%)] p-6 sm:p-8">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-gold/20 bg-gold/10 text-2xl text-gold">
                <FontAwesomeIcon icon={faUser} />
              </div>

              <div>
                <p className="text-xs font-bold text-gold">بيانات الطالب</p>

                <h2 className="mt-1 text-2xl font-black text-white">
                  {currentStudent.name}
                </h2>

                <p className="mt-2 text-sm text-white/45">
                  بيانات الحساب المسجلة على المنصة
                </p>
              </div>
            </div>
          </div>

          {/* Profile Fields */}

          <div className="grid grid-cols-1 gap-px bg-white/5 md:grid-cols-2">
            <ProfileItem
              icon={faUser}
              label="الاسم"
              value={currentStudent.name}
            />

            <ProfileItem
              icon={faEnvelope}
              label="البريد الإلكتروني"
              value={currentStudent.email}
            />

            <ProfileItem
              icon={faPhone}
              label="رقم الهاتف"
              value={currentStudent.phone}
            />

            <ProfileItem
              icon={faGraduationCap}
              label="المرحلة الدراسية"
              value={getGradeLabel(currentStudent.grade)}
            />

            <ProfileItem
              icon={faLocationDot}
              label="المحافظة"
              value={getGovernorateLabel(currentStudent.governorate)}
            />

            <ProfileItem
              icon={faIdCard}
              label="معرّف الطالب"
              value={currentStudent.id}
            />
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-white/10 bg-[#0c1a2b] p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-xl font-black text-white">تعديل البيانات الشخصية</h2>
            {!editing && <button type="button" onClick={() => { setSaveMessage(""); setSaveError(""); setForm({ name: currentStudent.name || "", phone: currentStudent.phone || "", guardianPhone: currentStudent.guardianPhone || "", governorate: currentStudent.governorate || "" }); setEditing(true); }} className="rounded-xl bg-gold px-5 py-2 font-bold text-midnight">تعديل بياناتي</button>}
          </div>
          {saveMessage && <p role="status" className="mt-4 text-sm text-green-300">{saveMessage}</p>}
          {saveError && <p role="alert" className="mt-4 text-sm text-red-300">{saveError}</p>}
          {editing && <form onSubmit={saveProfile} className="mt-6 grid gap-5 sm:grid-cols-2">
            {[
              { key: "name", label: "الاسم" },
              { key: "phone", label: "الهاتف" },
              { key: "guardianPhone", label: "هاتف ولي الأمر" },
              { key: "governorate", label: "المحافظة" },
            ].map(({ key, label }) => (
              <label key={key} className="flex flex-col gap-2 text-sm font-bold text-white/80">
                {label}
                {key === "governorate" ? (
                  <select value={form.governorate} onChange={(event) => setForm((prev) => ({ ...prev, governorate: event.target.value }))}
                    className="w-full rounded-xl border border-white/15 bg-[#081525] px-4 py-3 text-white outline-none focus:border-gold/70">
                    <option value="">اختر المحافظة</option>
                    {GOVERNORATES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                ) : (
                  <input type="text" value={form[key]} maxLength={key === "name" ? 100 : 80}
                    onChange={(event) => setForm((prev) => ({ ...prev, [key]: event.target.value }))}
                    className="w-full rounded-xl border border-white/15 bg-[#081525] px-4 py-3 text-white outline-none focus:border-gold/70" />
                )}
              </label>
            ))}
            <div className="flex flex-wrap gap-3 sm:col-span-2">
              <button type="submit" disabled={saving} className="rounded-xl bg-gold px-6 py-3 font-extrabold text-midnight disabled:opacity-50">{saving ? "جارٍ الحفظ..." : "حفظ التغييرات"}</button>
              <button type="button" disabled={saving} onClick={() => { setEditing(false); setSaveError(""); }} className="rounded-xl border border-white/20 px-6 py-3 font-bold text-white">إلغاء</button>
            </div>
          </form>}
          <p className="mt-4 text-xs text-white/50">تغيير الصف الدراسي والبريد الإلكتروني والصلاحيات يتم من الإدارة فقط.</p>
        </section>

        <section className="mt-6 rounded-2xl border border-white/10 bg-[#0c1a2b] p-6 sm:p-8">
          <h2 className="text-xl font-black text-white">تغيير كلمة المرور</h2>
          <p className="mt-2 text-sm text-white/50">اكتب كلمة المرور الحالية والجديدة. بعد التغيير هتسجّل دخول من جديد.</p>
          {passwordError && <p role="alert" className="mt-4 text-sm font-bold text-red-300">{passwordError}</p>}
          <form onSubmit={savePassword} className="mt-5 grid gap-4 sm:grid-cols-3">
            {[
              ["current", "كلمة المرور الحالية", "current-password"],
              ["next", "كلمة المرور الجديدة", "new-password"],
              ["confirm", "تأكيد كلمة المرور", "new-password"],
            ].map(([key, label, autoComplete]) => (
              <label key={key} className="flex flex-col gap-2 text-sm font-bold text-white/75">
                {label}
                <input type="password" required autoComplete={autoComplete} value={passwords[key]}
                  onChange={(event) => setPasswords((values) => ({ ...values, [key]: event.target.value }))}
                  className="min-h-11 w-full rounded-xl border border-white/15 bg-[#081525] px-3 py-2 text-white outline-none focus:border-gold" />
              </label>
            ))}
            <button type="submit" disabled={passwordBusy} className="min-h-11 rounded-xl bg-gold px-5 py-2 text-sm font-extrabold text-midnight disabled:opacity-60 sm:col-span-3 sm:justify-self-start">
              {passwordBusy ? "جارٍ التغيير..." : "تغيير كلمة المرور"}
            </button>
          </form>
          <p className="mt-4 text-xs leading-6 text-white/50">نسيت كلمة المرور؟ <a href="/reset-password" className="text-gold underline">استعادتها عبر البريد الإلكتروني</a>.</p>
        </section>

        {/* Account Note */}

        <div className="mt-6 rounded-2xl border border-gold/10 bg-gold/[0.03] px-5 py-4">
          <p className="text-center text-sm font-bold leading-7 text-white">
            هذه الصفحة مخصصة لعرض بيانات الحساب الحالية فقط. كلمة المرور لا يتم
            عرضها ضمن بيانات الملف الشخصي.
          </p>
        </div>
      </div>
    </>
  );
}

function ProfileItem({ icon, label, value }) {
  return (
    <div className="bg-[#0c1a2b] p-5 sm:p-6">
      <div className="flex items-start gap-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gold/10 text-gold">
          <FontAwesomeIcon icon={icon} />
        </span>

        <div className="min-w-0">
          <p className="text-xs font-bold text-white/35">{label}</p>

          <p className="mt-2 break-words text-sm font-bold leading-7 text-white/80 sm:text-base">
            {value || "غير متوفر"}
          </p>
        </div>
      </div>
    </div>
  );
}
