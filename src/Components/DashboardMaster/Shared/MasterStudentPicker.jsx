import { useState } from "react";
import MasterField from "./MasterField";
import useAsyncData from "../../../hooks/useAsyncData";
import useDebouncedValue from "../../../hooks/useDebouncedValue";
import { adminStudentOptions } from "../../../services/adminOptionsService";

export default function MasterStudentPicker({ value, onChange, optional = false }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const requested = useDebouncedValue(search);
  const { data, error, isFetching } = useAsyncData(
    () => adminStudentOptions(requested, page, value), [requested, page, value],
  );
  const options = data?.items ?? [];
  const selected = data?.selected;
  const visible = selected && !options.some(item => item.id === selected.id) ? [selected, ...options] : options;
  const busy = isFetching || search !== requested;
  return (
    <div className="space-y-2">
      <MasterField label="ابحث عن طالب" name="student-search" value={search}
        onChange={(_, text) => { setSearch(text); setPage(1); }} />
      <MasterField label="الطالب" name="studentId" as="select" value={value} onChange={(_, id) => onChange(id)}
        required={!optional} options={[
          { value: optional ? "all" : "", label: optional ? "كل الطلاب" : "اختر الطالب" },
          ...visible.map(item => ({ value: item.id, label: `${item.label} - ${item.gradeLabel}` })),
        ]} />
      <div className="flex flex-wrap items-center gap-3 text-xs text-white/70" aria-live="polite">
        {page > 1 && <button type="button" disabled={busy} onClick={() => setPage(page - 1)}>السابق</button>}
        {data?.hasMore && <button type="button" disabled={busy} onClick={() => setPage(page + 1)}>المزيد من الطلاب</button>}
        {busy ? "جاري البحث..." : error || (!options.length && "لا يوجد طلاب مطابقون.")}
      </div>
    </div>
  );
}
