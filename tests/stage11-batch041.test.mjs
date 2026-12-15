import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { GOVERNORATES, getGovernorateLabel } from "../src/utils/governorates.js";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("book-request fallback loads grade options when optional RPCs are disabled", () => {
  const service = read("src/services/masterBookRequestsService.jsx");
  const fallback = service.split("const [requests, lookups, grades] = await Promise.all(")[1]?.split(");")[0];
  assert.ok(fallback, "fallback must provide its own grades instead of using an undefined variable");
  assert.match(fallback, /getBookPurchaseRequests\(\)/);
  assert.match(fallback, /loadLookups\(\)/);
  assert.match(fallback, /getGrades\(\)/);
  assert.match(service, /grades:\s*grades\.map\(/);
  assert.match(service, /VITE_ENABLE_STAGE11_ADMIN_RPCS|callOptionalAdminRpc\("admin_book_requests_page"/);
});

test("navigation preserves dashboard shells and supplies dark loading fallbacks", () => {
  const app = read("src/App.jsx");
  const master = read("src/Components/DashboardMaster/MasterLayout.jsx");
  const student = read("src/Components/DashboardStudent/DashboardLayout.jsx");
  const boundary = read("src/Components/Shared/AppErrorBoundary.jsx");
  const html = read("index.html");
  assert.match(app, /<AppErrorBoundary resetKey=\{pathname\}>/);
  assert.doesNotMatch(app, /<AppErrorBoundary key=\{pathname\}>/);
  assert.match(app, /<Suspense fallback=\{<div dir="rtl" className="min-h-screen bg-midnight/);
  for (const layout of [master, student]) {
    assert.match(layout, /<Suspense fallback=\{<PageLoadState loading/);
    assert.match(layout, /<Outlet\s*\/>/);
  }
  assert.match(boundary, /getDerivedStateFromProps/);
  assert.match(boundary, /props\.resetKey !== state\.resetKey/);
  assert.match(html, /background-color:\s*#0a1628/);
});

test("governorates display Arabic but retain canonical values for editing", () => {
  assert.equal(getGovernorateLabel("faiyum"), "الفيوم");
  assert.equal(getGovernorateLabel("beni-suef"), "بني سويف");
  assert.equal(getGovernorateLabel("cairo"), "القاهرة");
  assert.equal(getGovernorateLabel(""), "غير متوفر");
  assert.ok(GOVERNORATES.some((row) => row.value === "faiyum"));
  const details = read("src/Page/DashboardMaster/MasterStudentDetails.jsx");
  assert.match(details, /getGovernorateLabel\(draft\?\.governorate\)/);
  assert.match(details, /onChange=\{\(event\) => updateDraft\("governorate", event\.target\.value\)\}/);
  assert.match(details, /GOVERNORATES\.map/);
});

test("phone and parent-phone fields align under their labels without reversing numerals", () => {
  const details = read("src/Page/DashboardMaster/MasterStudentDetails.jsx");
  assert.match(details, /label="هاتف الطالب"[\s\S]*?dir="ltr"/);
  assert.match(details, /label="هاتف ولي الأمر"[\s\S]*?dir="ltr"/);
  assert.match(details, /<div className="min-w-0 text-right">/);
  assert.match(details, /<span className="block text-xs font-bold/);
  assert.match(details, /<p className="mt-2 break-words text-right/);
  assert.match(details, /<bdi dir="ltr">\{value\}<\/bdi>/);
});
