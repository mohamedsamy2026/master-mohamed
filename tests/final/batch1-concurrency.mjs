import assert from "node:assert/strict";

const a = "10000000-0000-0000-0000-000000000001";
const b = "10000000-0000-0000-0000-000000000002";
const admin = "10000000-0000-0000-0000-000000000099";
const exam = "40000000-0000-0000-0000-000000000001";
const job = "80000000-0000-0000-0000-000000000100";

export async function checkBatch1Concurrency(dev, db) {
  const adminTx = sql => `begin; set local role authenticated;
    select set_config('request.jwt.claim.sub','${admin}',true);
    ${sql}
    select pg_sleep(0.15); commit;`;
  const jsonLine = stdout => JSON.parse(stdout.split(/\r?\n/).find(line => line.startsWith("{")));
  await dev.sql(db, `insert into public.exam_sessions(exam_id,student_id,started_at,deadline_at,draft_answers)
    values('${exam}','${a}',now()-interval '40 minutes',now()-interval '1 minute',
    '{"50000000-0000-0000-0000-000000000001":true}');`);
  const finalizations = await Promise.all([1, 2].map(() => dev.sql(db, adminTx(
    `select json_build_object('count', public.finalize_expired_exam_sessions('${exam}',20));`,
  ))));
  assert.deepEqual(finalizations.map(({ stdout }) => jsonLine(stdout).count).sort(), [0, 1]);

  const routes = await Promise.all([a, b].map(student => dev.sql(db, `begin; set local role service_role;
    select json_build_object('student',public.pin_telegram_reply(65001,'${student}'));
    select pg_sleep(0.15); commit;`)));
  const recipients = routes.map(({ stdout }) => jsonLine(stdout).student);
  assert.equal(recipients[0], recipients[1]);
  assert.ok([a, b].includes(recipients[0]));

  const transactions = [
    `insert into public.subscription_requests(student_id,course_id,course_title,plan_key,amount,transaction_id)
      values('${a}','20000000-0000-0000-0000-000000000001','Synthetic','monthly',90,'concurrent-ref');`,
    `insert into public.book_purchase_requests(student_id,book_id,book_title,amount,transaction_id)
      values('${b}','30000000-0000-0000-0000-000000000001','Synthetic',42,'concurrent-ref');`,
  ];
  const transfers = await Promise.all(transactions.map(input => dev.exec(
    ["psql","-X","-w",...dev.connection,"-v","ON_ERROR_STOP=1","-d",db],
    { tolerate:true, input:`begin; ${input} select pg_sleep(0.15); commit;` },
  )));
  assert.equal(transfers.filter(result => result.code===0).length, 1);
  assert.ok(transfers.some(result => /transaction id already used/.test(result.stderr)));

  await dev.sql(db, adminTx(`select public.start_admin_bulk_cleanup('results','${job}');`));
  const steps = await Promise.all([1, 2].map(() => dev.sql(db, adminTx(
    `select public.step_admin_bulk_cleanup('${job}');`,
  ))));
  assert.ok(steps.every(({ stdout }) => {
    const status = jsonLine(stdout);
    return status.done && status.removed === 1;
  }));
}
