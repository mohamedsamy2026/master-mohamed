import { toArabicError } from "../../utils/arabicErrors";
import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faTrashCan } from "@fortawesome/free-solid-svg-icons";

import MasterConfirmModal from "../../Components/DashboardMaster/Shared/MasterConfirmModal";
import MasterEmptyState from "../../Components/DashboardMaster/Shared/MasterEmptyState";
import MasterField from "../../Components/DashboardMaster/Shared/MasterField";
import MasterNotice from "../../Components/DashboardMaster/Shared/MasterNotice";
import MasterPageHeader from "../../Components/DashboardMaster/Shared/MasterPageHeader";
import {
  cardClass,
  dangerButtonClass,
  primaryButtonClass,
} from "../../Components/DashboardMaster/Shared/masterStyles";
import useAsyncData from "../../hooks/useAsyncData";
import { formatBytes } from "../../utils/formatters";
import { getMasterStorageUsage } from "../../services/masterStorageService";
import {
  changeMasterPassword,
  changeMasterEmail,
  deleteAllMasterChatMessages,
  getMasterChatSummary,
  getMasterSettings,
  saveMasterPaymentMethod,
  saveMasterProfile,
} from "../../services/masterSettingsService";

const BAR_COLORS = { ok: "bg-success", warning: "bg-gold", danger: "bg-danger" };

function SectionCard({ title, description, children }) {
  return (
    <section className={`${cardClass} p-5 sm:p-6`}>
      <h2 className="text-lg font-black text-white">{title}</h2>
      {description && (
        <p className="mt-1 text-xs font-bold leading-6 text-white/45">{description}</p>
      )}
      <div className="mt-5">{children}</div>
    </section>
  );
}

// كل قسم له نموذجه وحفظه المستقل
function useSection(initial, save) {
  const [draft, setDraft] = useState(null);
  const [message, setMessage] = useState({ type: "", text: "" });
  const [isSaving, setIsSaving] = useState(false);

  const form = draft ?? initial;

  const update = (name, value) => setDraft({ ...form, [name]: value });

  const submit = async (event, successText, afterSave) => {
    event.preventDefault();
    setIsSaving(true);
    setMessage({ type: "", text: "" });

    try {
      await save(form);
      setMessage({ type: "success", text: successText });
      if (afterSave) afterSave();
      else setDraft(null);
    } catch (saveError) {
      setMessage({ type: "error", text: toArabicError(saveError) });
    } finally {
      setIsSaving(false);
    }
  };

  return { form, update, submit, message, isSaving, reset: () => setDraft(null), setDraft };
}

export default function MasterSettings() {
  const [refreshKey, setRefreshKey] = useState(0);
  const { data, loading, error } = useAsyncData(() => getMasterSettings(), [refreshKey]);
  const storageState = useAsyncData(() => getMasterStorageUsage(), [refreshKey]);
  const storageData = storageState.data;
  // A missing quota is not a reason to hide a real usage number.
  const providers = storageData?.storage ?? [];

  const profile = useSection(data?.profile ?? null, saveMasterProfile);
  const emailChange = useSection({ newEmail: "" }, changeMasterEmail);
  const password = useSection(
    { currentPassword: "", newPassword: "", confirmPassword: "" },
    changeMasterPassword,
  );
  const payment = useSection(data?.paymentMethods[0] ?? null, (form) =>
    saveMasterPaymentMethod(form.id, form),
  );

  const [chatConfirm, setChatConfirm] = useState(null);
  const [chatProgress, setChatProgress] = useState(null);
  const [isDeletingChat, setIsDeletingChat] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  const askDeleteChats = async () => {
    setActionError("");
    try {
      setChatConfirm(await getMasterChatSummary());
    } catch {
      setChatConfirm({ messagesCount: null });
    }
  };

  const confirmDeleteChats = async () => {
    if (isDeletingChat) return;
    setIsDeletingChat(true);
    setActionError("");
    setChatProgress(null);

    try {
      const result = await deleteAllMasterChatMessages(setChatProgress);

      setNotice(`تم حذف ${result.deletedMessages} رسالة.` +
        (result.warnings ? ` تعذّر حذف ${result.warnings} نسخة من Telegram.` : ""));
      setChatConfirm(null);
      setRefreshKey((value) => value + 1);
    } catch (deleteError) {
      setActionError(`${toArabicError(deleteError)} أكّد الحذف مجددًا لاستكمال النطاق المحفوظ.`);
      setChatConfirm(null);
    } finally {
      setIsDeletingChat(false);
    }
  };

  const reloadAfterSave = () => setRefreshKey((value) => value + 1);

  return (
    <div className="bg-midnight">
      <div className="mx-auto max-w-4xl px-5 py-8 sm:px-8 lg:py-10">
        <MasterPageHeader
          title="الإعدادات"
          description="بيانات حسابك، وبيانات الدفع اللي بتظهر للطلاب، ومتابعة المساحة المستخدمة."
        />

        <MasterNotice onClose={() => setNotice("")}>{notice}</MasterNotice>
        <MasterNotice type="error" onClose={() => setActionError("")}>
          {actionError || error}
        </MasterNotice>

        {loading || !data ? (
          <MasterEmptyState title={error || "جاري تحميل الإعدادات..."} />
        ) : (
          <div className="space-y-6">
            <SectionCard
              title="بيانات الحساب"
              description="الاسم ورابط Telegram بيظهروا في الشريط العلوي للوحة."
            >
              <form
                onSubmit={(event) =>
                  profile.submit(event, "تم حفظ بيانات الحساب.", () => { profile.setDraft(null); reloadAfterSave(); })
                }
                className="space-y-4"
              >
                <MasterNotice type={profile.message.type || "success"}>
                  {profile.message.text}
                </MasterNotice>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <MasterField
                    label="الاسم"
                    name="name"
                    value={profile.form.name}
                    onChange={profile.update}
                    required
                  />
                  <MasterField
                    label="رقم الهاتف"
                    name="phone"
                    dir="ltr"
                    value={profile.form.phone}
                    onChange={profile.update}
                    required
                  />
                  <MasterField
                    label="البريد الحالي (تسجيل الدخول)"
                    name="email"
                    type="email"
                    dir="ltr"
                    value={profile.form.email}
                    onChange={profile.update}
                    readOnly
                  />
                  <MasterField
                    label="تليجرام المستر (@username أو رابط t.me)"
                    name="telegramUrl"
                    dir="ltr"
                    value={profile.form.telegramUrl}
                    onChange={profile.update}
                    placeholder="https://t.me/username"
                    required
                  />
                </div>
                <p className="text-xs text-white/50">اكتب @اسم_المستخدم أو الرابط الكامل. تحديث البريد يتم من القسم المنفصل أدناه.</p>
                <button type="submit" disabled={profile.isSaving} className={primaryButtonClass}>
                  {profile.isSaving ? "جارٍ الحفظ..." : "حفظ بيانات الحساب"}
                </button>
              </form>
            </SectionCard>

            <SectionCard title="طلب تغيير البريد الإلكتروني" description="لتغيير بريد تسجيل الدخول، أرسل طلبًا منفصلًا واتبع رابط التأكيد في بريدك. قد تحتاج إلى تأكيد العنوانين حسب إعدادات الحساب.">
              <form onSubmit={(event) => emailChange.submit(event,
                "تم إرسال طلب تغيير البريد. افتح رسائل التأكيد قبل استخدام البريد الجديد.",
                () => emailChange.setDraft({ newEmail: "" }))} className="space-y-4">
                <MasterNotice type={emailChange.message.type || "success"}>{emailChange.message.text}</MasterNotice>
                <MasterField label="البريد الجديد" name="newEmail" type="email" dir="ltr" value={emailChange.form.newEmail} onChange={emailChange.update} required />
                <button type="submit" disabled={emailChange.isSaving} className={primaryButtonClass}>
                  {emailChange.isSaving ? "جارٍ إرسال الطلب..." : "طلب تغيير البريد الإلكتروني"}
                </button>
              </form>
            </SectionCard>

            <SectionCard
              title="تغيير كلمة المرور"
              description="غيّر كلمة مرور حساب المدرس بعد إدخال كلمة المرور الحالية."
            >
              <form
                onSubmit={(event) =>
                  password.submit(event, "تم تحديث كلمة المرور. سجّل دخول مجددًا باستخدام الكلمة الجديدة.", () =>
                    password.setDraft({
                      currentPassword: "",
                      newPassword: "",
                      confirmPassword: "",
                    }),
                  )
                }
                className="space-y-4"
              >
                <MasterNotice type={password.message.type || "success"}>
                  {password.message.text}
                </MasterNotice>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <MasterField
                    label="كلمة المرور الحالية"
                    name="currentPassword"
                    type="password"
                    value={password.form.currentPassword}
                    onChange={password.update}
                    required
                  />
                  <MasterField
                    label="كلمة المرور الجديدة"
                    name="newPassword"
                    type="password"
                    value={password.form.newPassword}
                    onChange={password.update}
                    required
                  />
                  <MasterField
                    label="تأكيد كلمة المرور"
                    name="confirmPassword"
                    type="password"
                    value={password.form.confirmPassword}
                    onChange={password.update}
                    required
                  />
                </div>
                <button type="submit" disabled={password.isSaving} className={primaryButtonClass}>
                  تغيير كلمة المرور
                </button>
              </form>
            </SectionCard>

            {payment.form && (
              <SectionCard
                title={`بيانات الدفع (${payment.form.name})`}
                description="الرقم ده بيظهر للطلاب في صفحات الاشتراك وشراء الكتب."
              >
                <form
                  onSubmit={(event) =>
                    payment.submit(event, "تم حفظ بيانات الدفع.", () => { payment.setDraft(null); reloadAfterSave(); })
                  }
                  className="space-y-4"
                >
                  <MasterNotice type={payment.message.type || "success"}>
                    {payment.message.text}
                  </MasterNotice>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <MasterField
                      label="رقم الحساب"
                      name="accountNumber"
                      dir="ltr"
                      value={payment.form.accountNumber}
                      onChange={payment.update}
                      required
                    />
                    <MasterField
                      label="واتساب الدعم"
                      name="supportWhatsApp"
                      dir="ltr"
                      value={payment.form.supportWhatsApp}
                      onChange={payment.update}
                      required
                    />
                  </div>
                  <MasterField
                    label="الحالة"
                    name="isActive"
                    as="select"
                    value={String(payment.form.isActive)}
                    onChange={(name, value) => payment.update(name, value === "true")}
                    options={[
                      { value: "true", label: "مفعّلة (تظهر للطلاب)" },
                      { value: "false", label: "موقوفة" },
                    ]}
                  />
                  <button type="submit" disabled={payment.isSaving} className={primaryButtonClass}>
                    {payment.isSaving ? "جارٍ الحفظ..." : "حفظ بيانات الدفع"}
                  </button>
                </form>
              </SectionCard>
            )}

            {(storageState.loading || storageState.error || Boolean(storageData)) && (
              <SectionCard
                title="المساحة المستخدمة"
                description="نعرض فقط قياسات الاستخدام المتاحة والموثوقة."
              >
              {storageState.loading && !storageData && (
                <p role="status" className="mb-4 text-sm font-bold text-white/50">جاري جلب قياسات التخزين...</p>
              )}
              {(storageState.error || storageData?.warning) && (
                <p role="alert" className="mb-4 text-sm font-bold text-gold">
                  {storageState.error || storageData?.warning}
                </p>
              )}
              {storageData?.updatedAt && (
                <p className="mb-4 text-xs font-bold text-white/45">
                  آخر قياس: {new Date(storageData?.updatedAt).toLocaleString("ar-EG")}
                  {storageData?.cached ? " (بيانات محفوظة لمدة تصل إلى ساعة)" : ""}
                </p>
              )}
              {providers.length === 0 && !storageState.loading && !storageState.error && (
                <p className="text-xs font-bold leading-6 text-white/50">
                  لا تتوفر قياسات موثوقة للمساحة حاليًا.
                </p>
              )}
              <ul className="space-y-5">
                {providers.map((item) => (
                  <li key={item.provider}>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-black text-white">{item.label}</p>
                      <p className="text-xs font-bold text-white/55">
                        {item.usedBytes == null ? "الاستخدام غير متاح" : `المستخدم: ${formatBytes(item.usedBytes)}`}
                        {item.limitBytes == null ? "" : ` من ${formatBytes(item.limitBytes)}`}
                      </p>
                    </div>
                    {item.percent != null && (
                      <div
                        className="h-2.5 overflow-hidden rounded-full bg-white/[0.06]"
                        role="progressbar"
                        aria-valuenow={item.percent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={item.label}
                      >
                        <div
                          className={`h-full rounded-full ${BAR_COLORS[item.level]}`}
                          style={{ width: `${item.percent}%` }}
                        />
                      </div>
                    )}
                    {item.remainingBytes != null && (
                      <p className="mt-2 text-xs font-bold text-white/40">
                        المتبقي: {formatBytes(item.remainingBytes)} ({100 - item.percent}%)
                      </p>
                    )}
                    {item.error && <p className="mt-1 text-xs text-gold">{item.error}</p>}
                    {item.note && <p className="mt-1 text-xs text-white/50">{item.note}</p>}
                    {Number.isFinite(item.creditsUsed) && <p className="mt-1 text-xs text-white/60">
                      أرصدة Cloudinary المستخدمة: {item.creditsUsed}{Number.isFinite(item.creditsLimit) ? ` من ${item.creditsLimit}` : ""}
                    </p>}
                    {Number.isFinite(item.firestoreReads) ? <p className="mt-1 text-xs text-white/60">
                      قراءات مستندات Firestore في آخر يوم مكتمل (UTC): {item.firestoreReads.toLocaleString("ar-EG")}
                    </p> : item.firestoreError && <p className="mt-1 text-xs text-gold">{item.firestoreError}</p>}
                  </li>
                ))}
              </ul>
              </SectionCard>
            )}

            <SectionCard
              title="حالة الإشعارات"
              description="متابعة إشعارات طلبات الاشتراك والكتب والنتائج."
            >
              {storageData?.notifications ? (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {[
                      { label: "تم إرسالها", value: storageData.notifications.delivered },
                      { label: "في الانتظار", value: storageData.notifications.pending },
                      { label: "تعذر إرسالها", value: storageData.notifications.failed },
                      { label: "رسائل الشات المنتظرة", value: storageData.notifications.chatPending },
                      { label: "رسائل الشات المتعثرة", value: storageData.notifications.chatFailed },
                      { label: "إرسال الشات غير مؤكّد", value: storageData.notifications.chatUncertain },
                    ].map((item) => (
                      <div key={item.label} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                        <p className="text-xs font-bold leading-5 text-white/55">{item.label}</p>
                        <p className="mt-2 text-2xl font-black text-white">{item.value ?? "غير متاح"}</p>
                      </div>
                    ))}
                  </div>
                  {(!storageData.notifications.workerLastRunAt || storageData.notifications.workerStale) &&
                    (storageData.notifications.pending > 0 || storageData.notifications.chatPending > 0) && (
                      <p role="status" className="mt-3 text-xs font-bold leading-6 text-gold">
                        يوجد إشعارات بانتظار الإرسال، والإرسال التلقائي غير نشط حاليًا.
                      </p>
                    )}
                  {storageData.notifications.workerLastRunAt && (
                    <p className="mt-3 text-xs font-bold leading-6 text-white/45">
                      آخر متابعة للإشعارات: {new Date(storageData.notifications.workerLastRunAt).toLocaleString("ar-EG")}
                    </p>
                  )}
                  {storageData.notifications.workerLastAckErrors > 0 && <p className="mt-2 text-xs text-gold">
                    تعذّر تأكيد {storageData.notifications.workerLastAckErrors} من تحديثات الإشعارات في آخر تشغيل.
                  </p>}
                  {storageData.notifications.chatLastError === true && <p role="alert" className="mt-2 text-xs text-gold">
                    تعذّرت متابعة طابور الشات في آخر تشغيل.
                  </p>}
                  {storageData.notifications.chatDue > 0 && <p className="mt-2 text-xs text-white/55">
                    رسائل شات حان موعد إرسالها: {storageData.notifications.chatDue}.
                  </p>}
                </>
              ) : (
                <p className="text-sm font-bold text-white/50">
                  {storageState.loading ? "جارٍ تحديث حالة الإشعارات..." : "حالة الإشعارات غير متاحة حاليًا."}
                </p>
              )}
            </SectionCard>

            <SectionCard title="منطقة الحذف" description="إجراءات نهائية لا يمكن التراجع عنها.">
              <div className="flex flex-col gap-3 rounded-xl border border-danger/20 bg-danger/[0.04] p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-black text-white">حذف كل المحادثات</p>
                  <p className="mt-1 text-xs font-bold text-white/45">
                    يُحسب عدد الرسائل عند طلب الحذف، لتسريع فتح الإعدادات.
                  </p>
                </div>
                <button type="button" onClick={askDeleteChats} className={dangerButtonClass}>
                  <FontAwesomeIcon icon={faTrashCan} />
                  حذف كل المحادثات
                </button>
              </div>
            </SectionCard>
          </div>
        )}
      </div>

      <MasterConfirmModal
        isOpen={Boolean(chatConfirm)}
        isDanger
        isLoading={isDeletingChat}
        title="حذف كل المحادثات"
        message={
          chatConfirm
            ? chatProgress && isDeletingChat
              ? `حُذفت ${chatProgress.removed} رسالة حتى الآن.`
              : `${chatConfirm.messagesCount == null ? "عدد الرسائل غير متاح حاليًا." : `عدد الرسائل عند العرض ${chatConfirm.messagesCount}.`} سيتم تثبيت النطاق عند التأكيد أو متابعة العملية المحفوظة. تبقى الرسائل الجديدة محفوظة.`
            : ""
        }
        confirmLabel="تأكيد الحذف"
        onConfirm={confirmDeleteChats}
        onCancel={() => !isDeletingChat && setChatConfirm(null)}
      />
    </div>
  );
}
