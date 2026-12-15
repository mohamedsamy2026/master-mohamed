import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { getCachedQuery, getCachedQuerySnapshot, invalidateQueryPrefixes, clearQueryCache } from "../src/lib/queryCache.js";

const read = (filename) => readFileSync(new URL(`../${filename}`, import.meta.url), "utf8");

// Covers cache cancellation/invalidation, complementing account-isolation tests in Batch 03.
test("admin list snapshots are invalidated on admin writes without affecting student entries", async () => {
  clearQueryCache();
  await getCachedQuery("master:list:admin1:requests", async () => ["old"], 30_000);
  await getCachedQuery("student:enrollments:student1", async () => ["keep"], 30_000);
  invalidateQueryPrefixes("master:dashboard:");
  assert.equal(getCachedQuerySnapshot("master:list:admin1:requests"), undefined);
  assert.deepEqual(getCachedQuerySnapshot("student:enrollments:student1"), ["keep"]);
  clearQueryCache();
});

test("staged read-only RPCs enforce is_admin and default to existing pages while absent", () => {
  const sql = read("supabase/migrations/202612140001_stage11_batch04_admin_pagination.sql");
  const helper = read("src/lib/adminRpc.js");
  for (const name of ["admin_subscriptions_summary", "admin_book_requests_summary", "admin_students_summary", "admin_enrollments_page", "admin_subscription_requests_page", "admin_book_requests_page"]) {
    assert.match(sql, new RegExp(`function public\\.${name}\\(`));
    assert.match(sql, new RegExp("if not public\\.is_admin\\(\\)"));
  }
  assert.match(sql, /from public,anon/);
  assert.match(sql, /to authenticated/);
  assert.match(helper, /error\.code === "PGRST202"/);
  assert.match(helper, /throw error/);
  assert.match(helper, /VITE_ENABLE_STAGE11_ADMIN_RPCS/);
  assert.match(helper, /userId/);
  assert.match(helper, /master:list:\$\{userId\}/);
});

test("subscriptions and book requests can use server pagination without a frontend scan", () => {
  const subscriptions = read("src/services/masterSubscriptionsService.jsx");
  const books = read("src/services/masterBookRequestsService.jsx");
  for (const [source, names] of [[subscriptions,["admin_enrollments_page","admin_subscription_requests_page"]],[books,["admin_book_requests_page"]]]) {
    for (const name of names) assert.ok(source.includes(`callOptionalAdminRpc("${name}"`));
    assert.match(source, /adminRpcPageResult\(/);
    assert.match(source, /getAdminCachedRead\(/);
  }
});

test("full CSV export streams paginated server results and checks for missing or duplicated records", () => {
  const source = read("src/services/masterResultsService.jsx");
  assert.match(source, /async function loadAllExportRows/);
  assert.match(source, /db\.rpc\("admin_results_page"/);
  assert.match(source, /pageSize = 100/);
  assert.match(source, /ids\.has\(String\(row\.id\)\)/);
  assert.match(source, /output\.length !== expectedTotal/);
  assert.match(source, /csvSafeCell\(/);
});

test("student detail only requests its own enrollments and does not mutate shared results", () => {
  const source = read("src/services/masterStudentsService.jsx");
  const detail = source.split("export async function getMasterStudentDetails(")[1].split("export async function updateMasterStudent")[0];
  assert.match(detail, /getEnrollmentsByStudentId\(studentId\)/);
  assert.doesNotMatch(detail, /getEnrollments\(\)/);
  assert.match(detail, /\[\.\.\.results\]/);
});

test("dialogs trap focus, restore their trigger, and have accessible labels", () => {
  const modal = read("src/Components/DashboardMaster/Shared/MasterModal.jsx");
  const confirm = read("src/Components/DashboardMaster/Shared/MasterConfirmModal.jsx");
  const focus = read("src/hooks/useModalFocus.js");
  for (const source of [modal, confirm]) {
    assert.match(source, /useModalFocus/);
    assert.match(source, /aria-labelledby=\{titleId\}/);
    assert.match(source, /ref=\{dialogRef\}/);
  }
  assert.match(focus, /event\.key !== "Tab"/);
  assert.match(focus, /previous\.focus\(\)/);
  assert.match(focus, /alertdialog/);
});

test("unexpected rendering failures have an error boundary and logout errors use a notice", () => {
  const app = read("src/App.jsx");
  assert.match(app, /AppErrorBoundary/);
  assert.match(app, /NotificationToasts/);
  for (const file of ["src/Components/Navbar.jsx", "src/Components/DashboardMaster/MasterSidebar.jsx", "src/Components/DashboardMaster/MasterTopbar.jsx", "src/Components/DashboardStudent/DashboardSidebar.jsx", "src/Page/DashboardStudent/ExamInterface.jsx"]) {
    const src = read(file);
    assert.match(src, /notifyError\(/);
    assert.doesNotMatch(src, /\b(?:window\.)?alert\(/);
  }
});
