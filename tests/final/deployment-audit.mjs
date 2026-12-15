import assert from "node:assert/strict";

export async function checkDeploymentAudit(dev,db,sql,definitionsSql) {
  const runAudit=async (readingAs="")=>{
    const {stdout}=await dev.sql(db,readingAs+sql);
    const rows=stdout.split(/\r?\n/).filter(line=>line.startsWith("{"));
    assert.equal(rows.length,1,"deployment inventory must return a single JSON row");
    const row=JSON.parse(rows[0]);
    assert.ok(row.functions.some(fn=>fn.proname==="submit_exam"));
    assert.ok(row.protected_tables.some(table=>table.relname==="exam_sessions"&&table.relrowsecurity));
    assert.doesNotMatch(rows[0],/synthetic-(?:private|header|message|statement)/);
    return row;
  };
  let row=await runAudit();
  for (const name of ["migrations","telegram_cron","telegram_cron_runs"]) assert.equal(row[name].status,"missing");
  assert.ok(row.operational_objects.some(item=>item.name==="idx_notification_active_queue"&&item.valid));
  const {stdout}=await dev.sql(db,definitionsSql);
  const definitions=JSON.parse(stdout.split(/\r?\n/).find(line=>line.startsWith("{")));
  assert.ok(definitions.routines["public.claim_notification_jobs(integer)"]);
  assert.equal(definitions.routines["public.acquire_notification_worker()"],null);
  assert.equal(Object.keys(definitions.payment_routines).length,2);
  assert.deepEqual(definitions.lease_columns,[]);

  await dev.sql(db,`create schema supabase_migrations;
    create table supabase_migrations.schema_migrations(version text, statements text[]);
    insert into supabase_migrations.schema_migrations values ('202611180016',array['synthetic-statement']),
      ('202612150008',array['synthetic-statement']),('synthetic-private',null);
    create schema cron;
    create table cron.job(jobid bigint,active boolean,schedule text,command text);
    create table cron.job_run_details(jobid bigint,start_time timestamptz,end_time timestamptz,status text,return_message text);
    insert into cron.job values
      (1,true,'*/2 * * * *','select net.http_post(telegram-notify, vault.synthetic-header)'),
      (2,false,'synthetic-private','telegram-notify'),(3,true,'* * * * *','unrelated action');
    insert into cron.job_run_details values
      (1,now()-interval '1 second',now(),'succeeded','synthetic-message'),
      (2,now()-interval '1 minute',now(),'synthetic-private','synthetic-message'),
      (3,now(),now(),'failed','synthetic-message');`);
  row=await runAudit();
  assert.deepEqual(row.migrations,{status:"available",versions:["202611180016","202612150008"],omitted_versions:1});
  assert.deepEqual(row.telegram_cron.jobs.map(job=>[job.job_id,job.schedule,job.references_vault,job.posts_http]),
    [[1,"*/2 * * * *",true,true],[2,null,false,false]]);
  assert.deepEqual(row.telegram_cron_runs.latest.map(run=>[run.job_id,run.status]),[[1,"succeeded"],[2,"other"]]);

  row=await runAudit("set role authenticated;\n");
  for (const name of ["migrations","telegram_cron","telegram_cron_runs"]) assert.equal(row[name].status,"unavailable");
  console.log("Unified inventory returned one sanitized JSON row with missing, present, and inaccessible metadata.");
}
