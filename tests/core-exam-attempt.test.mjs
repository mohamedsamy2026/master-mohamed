import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  examDeadline, secondsLeft, draftKey, restoreAnswers, createDraftWriter, confirmExamSubmission,
} from "../src/utils/examAttempt.js";

const session = {
  status: "active",
  started_at: "2026-12-15T10:00:00Z",
  deadline_at: "2026-12-15T10:10:00Z",
  server_now: "2026-12-15T10:09:00Z",
  draft_revision: 4,
  draft_answers: { essay: "original", tf: false },
  questions: [{ id: "essay", type: "essay" }, { id: "tf", type: "true-false" }],
};

function storage(t) {
  const entries = new Map();
  const fake = {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  };
  t.mock.method(globalThis, "setTimeout", () => 1);
  t.mock.method(globalThis, "clearTimeout", () => {});
  const desc = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: fake });
  t.after(() => {
    if (desc) Object.defineProperty(globalThis, "sessionStorage", desc);
    else delete globalThis.sessionStorage;
  });
  return fake;
}

test("deadline uses server time and elapsed time and never restarts on reload", (t) => {
  t.mock.method(Date, "now", () => -123456);
  const deadline = examDeadline(session, 2000);
  assert.equal(secondsLeft(deadline, 2000), 60);
  assert.equal(secondsLeft(deadline, 62_000), 0);
  const reopened = { ...session, server_now: "2026-12-15T10:09:59Z" };
  assert.equal(secondsLeft(examDeadline(reopened, 51), 51), 1);
  assert.equal(examDeadline({ ...reopened, deadline_at: "2026-12-15T09:59:00Z" }, 51), 51);
  assert.throws(() => examDeadline({ ...session, server_now: "bad" }, 1));
});

test("local drafts are scoped to the account and start time and retain non-conflicting edits", (t) => {
  const local = storage(t);
  const key = draftKey("student", "exam");
  local.setItem(key, JSON.stringify({
    start: session.started_at, base: { essay: "base", tf: false },
    answers: { essay: "local", tf: true, other: "ignored" },
  }));
  assert.deepEqual(restoreAnswers(session, key), { answers: { essay: "original", tf: true }, conflict: true });
  assert.deepEqual(restoreAnswers(session, draftKey("other", "exam")).answers, session.draft_answers);
  assert.deepEqual(restoreAnswers({ ...session, started_at: "different" }, key).answers, session.draft_answers);
});

test("a draft with a lost acknowledgement is retried before sending newer edits", async (t) => {
  const local = storage(t);
  const key = draftKey("student", "exam");
  const writes = [];
  const statuses = [];
  const writer = createDraftWriter({
    key, session, answers: session.draft_answers, deadline: () => 60_000, now: () => 0,
    save: async (answers, revision) => {
      writes.push({ answers, revision });
      if (writes.length === 1) throw Error("connection lost");
      return revision + 1;
    },
    report: (state) => statuses.push(state),
  });
  writer.edit({ essay: "checkpoint", tf: false });
  await writer.flush();
  writer.edit({ essay: "latest", tf: false });
  const restored = restoreAnswers({
    ...session, draft_revision: 5, draft_answers: { essay: "checkpoint", tf: false },
  }, key);
  assert.equal(restored.answers.essay, "latest");
  assert.equal(restored.conflict, false);
  await writer.flush();
  await writer.flush();
  assert.deepEqual(writes.map(item => [item.answers.essay, item.revision]),
    [["checkpoint", 4], ["checkpoint", 4], ["latest", 5]]);
  assert.ok(statuses.includes("offline"));
  assert.equal(statuses.at(-1), "saved");
  assert.equal(local.getItem(key), null);
  writer.stop();
});

test("the draft writer never submits an edit at the deadline", async (t) => {
  storage(t);
  let now = 1;
  let writes = 0;
  const writer = createDraftWriter({
    key: "draft", session, answers: {}, deadline: () => 10, now: () => now,
    save: async () => { writes++; return 5; },
    report: () => {},
  });
  writer.edit({ essay: "local" });
  now = 10;
  await writer.flush();
  assert.equal(writes, 0);
  writer.stop();
});

test("submission acknowledges the identifier, reconciles a lost response, and does not retry writes", async () => {
  let writes = 0;
  let reads = 0;
  const check = async () => { reads++; return true; };
  assert.equal(await confirmExamSubmission(async () => { writes++; return { id: "id" }; }, check), true);
  assert.equal(reads, 0);
  const lost = async () => { writes++; throw Error("offline"); };
  assert.equal(await confirmExamSubmission(lost, check), true);
  assert.equal(await confirmExamSubmission(lost, async () => false), false);
  assert.equal(await confirmExamSubmission(lost, async () => { throw Error("offline"); }), false);
  assert.equal(writes, 4);
});

function source(path) {
  return readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r", "");
}
const migration = source("../supabase/migrations/202612150002_exam_attempt_integrity.sql");
const candidate = source("./fixtures/exam-submit-shared-lock.dev.sql");

test("the migration preserves old attempts, bounds the clock, and grades only saved answers after expiry", () => {
  assert.match(migration, /primary key \(exam_id, student_id\)/);
  assert.match(migration, /on conflict \(exam_id, student_id\) do nothing/);
  assert.match(migration, /least\(v_now \+ make_interval\(mins => v_exam\.duration_minutes\), v_exam\.ends_at\)/);
  assert.match(migration, /if v_received_at >= v_deadline then\s+v_answers := v_session\.draft_answers/);
  assert.match(migration, /p_revision = v_revision - 1 and p_answers = v_saved/);
  assert.match(migration, /historical_exam_id = p_exam_id and a\.student_id = v_student;\s+if v_attempt is not null then return v_attempt;/);
  assert.match(migration, /alter table public\.exam_sessions enable row level security/);
  assert.match(migration, /before insert or update or delete on public\.question_answers/);
  assert.match(migration, /not v_allow_prune or a\.status = 'needs_review'/);
  assert.match(migration, /revoke all on function public\.finish_exam_session_internal[\s\S]*?from public, anon, authenticated/);
});

test("the shared-lock experiment only changes the parent lock", () => {
  const submit = /create or replace function public\.submit_exam\([\s\S]*?\n\$\$;/;
  const baseline = migration.match(submit)[0];
  assert.match(baseline, /where e\.id = p_exam_id for update/);
  assert.equal(candidate.match(submit)[0], baseline.replace(/^  -- Retain production serialization.*\n/m, "").replace("for update;", "for share;"));
  assert.match(migration, /where s\.exam_id = p_exam\.id and s\.student_id = p_student for update/);
});
