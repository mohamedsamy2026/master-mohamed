import { spawn } from "node:child_process";
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { connectNative } from "./final-dev-postgres.mjs";
import { checkExamContention } from "../tests/final/exam-contention.mjs";
import { checkDeploymentAudit } from "../tests/final/deployment-audit.mjs";
import { checkBatch1Concurrency } from "../tests/final/batch1-concurrency.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const fixture = name => readFile(join(root,"tests","final",name),"utf8");
const migrations = join(root,"supabase","migrations");
const oldBaseline = "202612150001";
const paymentBaseline = "202612150011";
const finalPaymentMigration = "202612150012_finalize_payment_security.sql";
const localDaemon = process.platform==="win32" ? "npipe:////./pipe/docker_engine" : "unix:///var/run/docker.sock";
const docker = (...args) => run("docker",["--host",localDaemon,...args]);
const name = "alghazi-final-dev";
const label = "alghazi-final-disposable";
const stamp = randomBytes(4).toString("hex");
const loadExam = "40000000-0000-0000-0000-000000000003";
const loadQuestionIds = ["50000000-0000-0000-0000-000000000003",...Array.from({length:29},(_,i)=>
  `51000000-0000-0000-0000-${String(i+1).padStart(12,"0")}`)];

function run(command,args,{input="",timeout=180_000,tolerate=false,env,detachedOutput=false}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{windowsHide:true,stdio:detachedOutput?"ignore":["pipe","pipe","pipe"],shell:false,env});
    let stdout="",stderr="",timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;child.kill();},timeout);
    child.stdout?.setEncoding("utf8").on("data",text=>{ stdout+=text; });
    child.stderr?.setEncoding("utf8").on("data",text=>{ stderr+=text; });
    child.on("error",error=>{clearTimeout(timer);reject(error);});
    child.on("close",code=>{
      clearTimeout(timer);
      if (timedOut||(!tolerate&&code!==0)) reject(new Error(`${command} failed (${timedOut?"timeout":code}). ${stderr.slice(-950)}`));
      else resolve({stdout,stderr,code});
    });
    child.stdin?.on("error",()=>{});
    child.stdin?.end(input);
  });
}

export function inspectDisposable(value) {
  const [id,marker,network,mountTypes,ports]=value.trim().split("|");
  if (!/^[a-f0-9]{64}$/.test(id||"")||marker!=="true"||network!=="none"||
      (mountTypes||"").split(",").some(type=>type && type!=="volume")||
      (ports!=="{}"&&ports!=="null")) throw new Error("Expected an isolated, labelled container with no bind mounts or published ports.");
  return id;
}

async function connect(container=name) {
  const info=await docker("inspect","--type","container","--format",`{{.Id}}|{{index .Config.Labels "${label}"}}|{{.HostConfig.NetworkMode}}|{{range .Mounts}}{{.Type}},{{end}}|{{json .HostConfig.PortBindings}}`,container);
  const id=inspectDisposable(info.stdout);
  const exec=(args,options={})=>run("docker",["--host",localDaemon,"exec","-i","--user","postgres",id,...args],options);
  const connection=["-h","/var/run/postgresql","-U","postgres"];
  const sql=(database,text)=>exec(["psql","-X","-w",...connection,"-v","ON_ERROR_STOP=1","-A","-t","-d",database],{input:text});
  return {
    id,exec,sql,connection,workspace:null,
    create:(db,template)=>exec(["createdb","-w",...connection,...(template?["-T",template]:[]),db]),
    writeText:(file,input)=>exec(["tee",file],{input}),
    readText:async file=>(await exec(["cat",file])).stdout,
    readLogs:async prefix=>(await exec(["sh","-c",`cat ${prefix}.[0-9]*`],{tolerate:true})).stdout,
    sample:async ()=>(await docker("stats","--no-stream","--format","{{.CPUPerc}}|{{.MemUsage}}|{{.BlockIO}}",id)).stdout.trim(),
  };
}
const dbName = suffix => `alghazi_dev_${stamp}_${suffix}`;
const workFile = (dev,file) => dev.workspace ? join(dev.workspace,file) : `/tmp/${file}`;

async function replay(dev,through,suffix="schema") {
  const db=dbName(suffix);
  await dev.create(db);
  await dev.sql(db,await fixture("auth-fixture.sql"));
  for (const file of (await readdir(migrations)).filter(path=>/^\d{12}_.+\.sql$/.test(path)).sort()) {
    if (through && file.slice(0,12)>through) continue;
    console.log(`Applying ${file} to disposable PostgreSQL`);
    await dev.sql(db,await readFile(join(migrations,file),"utf8"));
  }
  return db;
}

async function paymentFinalization(dev,db) {
  const auditPath=join(root,"supabase","audit");
  const [migration,audit,rollback]=await Promise.all([
    readFile(join(migrations,finalPaymentMigration),"utf8"),
    readFile(join(auditPath,"inspect_payment_finalization_readonly.sql"),"utf8"),
    readFile(join(auditPath,"rollback_finalize_payment_security.sql"),"utf8"),
  ]);
  const inspect=async database=>{
    const {stdout}=await dev.sql(database,audit);
    return JSON.parse(stdout.split(/\r?\n/).find(line=>line.startsWith("{")));
  };
  await dev.sql(db,`begin; set local role authenticated;
    select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
    select set_config('request.jwt.claim.role','authenticated',true);
    select public.create_subscription_request('20000000-0000-0000-0000-000000000001','monthly','payment-old-sub','fixture');
    select public.create_book_request('30000000-0000-0000-0000-000000000001','payment-old-book','fixture');
    commit;`);
  const before=await inspect(db);
  if (!before.ready_to_apply||!before.procedures.every(row=>row.legacy_authenticated_execute)||
      !before.sender_phone.every(row=>row.historical_nulls===1&&!row.validated)) throw Error("Invalid payment upgrade fixture.");

  const dirty=dbName("invalid_payment");
  await dev.create(dirty,db);
  await dev.sql(dirty,`begin;
    alter table public.book_purchase_requests drop constraint book_purchase_requests_sender_phone_format;
    update public.book_purchase_requests set sender_phone='invalid' where transaction_id='payment-old-book';
    alter table public.book_purchase_requests add constraint book_purchase_requests_sender_phone_format
      check (sender_phone is null or sender_phone ~ '^01[0125][0-9]{8}$') not valid;
    commit;`);
  const blocked=await inspect(dirty);
  if (blocked.ready_to_apply||!blocked.sender_phone.some(row=>row.invalid_non_nulls===1)) throw Error("Preflight missed a malformed old request.");
  const rejected=await dev.exec(["psql","-X","-w",...dev.connection,"-v","ON_ERROR_STOP=1","-d",dirty],
    {input:"\\set VERBOSITY verbose\n"+migration,tolerate:true});
  const preserved=await inspect(dirty);
  if (!rejected.code||!/23514/.test(rejected.stderr)||!preserved.procedures.every(row=>row.legacy_authenticated_execute)||
      !preserved.sender_phone.every(row=>!row.validated)||!preserved.sender_phone.some(row=>row.invalid_non_nulls===1)) {
    throw Error("Failed validation did not preserve the original permissions, constraints, or data.");
  }
  console.log("Invalid history blocks validation and rolls back the authorization changes.");

  await dev.sql(db,migration);
  await dev.sql(db,await fixture("payment-security.sql"));
  console.log("Both legacy RPCs reject clients, both phone RPCs work, and historical NULLs survive validation.");

  await dev.sql(db,rollback);
  const recovered=await inspect(db);
  if (!recovered.ready_to_apply||!recovered.sender_phone.every(row=>row.validated)||
      !recovered.procedures.every(row=>row.legacy_authenticated_execute&&!row.legacy_anon_execute&&!row.legacy_public_execute)) {
    throw Error("Emergency rollback did not restore exactly the authenticated entry points.");
  }
  console.log("The emergency rollback restores authenticated access only and keeps the checks validated.");
}

async function administrationConcurrency(dev,db) {
  const student="10000000-0000-0000-0000-000000000002";
  const book=`select public.admin_grant_book('${student}','30000000-0000-0000-0000-000000000001');`;
  const course=`select public.admin_grant_course_enrollment('${student}','20000000-0000-0000-0000-000000000001','monthly');`;
  for (const [statement, duplicate] of [[book,/book already owned/],[course,/active enrollment already exists/]]) {
    const invoke=()=>dev.exec(["psql","-X","-w",...dev.connection,"-v","ON_ERROR_STOP=1","-d",db],{tolerate:true,
      input:`begin; set local role authenticated;
        select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000099',true);
        ${statement} select pg_sleep(0.2); commit;`});
    const replies=await Promise.all([invoke(),invoke()]);
    if (replies.filter(result=>result.code===0).length!==1||!replies.some(result=>duplicate.test(result.stderr))) {
      throw Error(`Concurrent grants were not deduplicated: ${replies.map(result=>result.stderr).join(" ")}`);
    }
  }
  const {stdout}=await dev.sql(db,`select (select count(*)=2 from public.admin_access_events where student_id='${student}')
    and not exists(select from public.notification_outbox);`);
  if (stdout.trim()!=="t") throw Error("Concurrent grants did not record exactly two grants without notifications.");
  console.log("Concurrent book and course grants each commit once, with one audit event per grant.");
}

export function summarize(log,expected) {
  const times=log.split(/\r?\n/).filter(Boolean).map(line=>line.split(/\s+/)[2])
    .filter(value=>/^\d+$/.test(value)).map(value=>Number(value)/1000).sort((a,b)=>a-b);
  const pct=p=>times.length?times[Math.ceil(times.length*p)-1]:null;
  return {attempted:expected,successful:times.length,errorRate:Math.max(0,(expected-times.length)/expected),
    p50Ms:pct(.5),p95Ms:pct(.95),p99Ms:pct(.99)};
}

function loadSeed(count, includeSessions=true) {
  return `
insert into public.questions(id,exam_id,position,type,body,score) values
${loadQuestionIds.slice(1).map((id,i)=>`('${id}','${loadExam}',${i+1},'true-false','Synthetic load question',2)`).join(",\n")};
insert into public.question_answers(question_id,correct_answer)
select id,'true'::jsonb from public.questions where exam_id='${loadExam}' and position>0;
insert into auth.users(id,email,raw_user_meta_data)
select md5('ag-final-load-'||i)::uuid,'load-'||i||'@example.invalid',
  jsonb_build_object('name','Synthetic Load','phone','010'||lpad((5000+i)::text,8,'0'),'guardian_phone','011'||lpad((5000+i)::text,8,'0'))
from generate_series(1,${count}) i;
insert into public.enrollments(student_id,course_id,plan_key,ends_at)
select md5('ag-final-load-'||i)::uuid,'20000000-0000-0000-0000-000000000001','monthly',now()+interval '1 day'
from generate_series(1,${count}) i;
${includeSessions ? `insert into public.exam_sessions(exam_id,student_id,started_at,deadline_at)
select '${loadExam}',md5('ag-final-load-'||i)::uuid,now(),now()+interval '1 hour'
from generate_series(1,${count}) i;` : ""}`;
}

async function wave(dev,template,kind,count,trial,minimumSlo,reuseIdentity=false) {
  const db=dbName(`${kind}_${count}_${trial}`);
  await dev.create(db,template);
  if(kind==="candidate") await dev.sql(db,await readFile(join(root,"tests","fixtures","exam-submit-shared-lock.dev.sql"),"utf8"));
  await dev.sql(db,loadSeed(count));
  const prefix=workFile(dev,`ag_${stamp}_${kind}_${count}_${trial}`);
  const answers=JSON.stringify(Object.fromEntries(loadQuestionIds.map(id=>[id,true])));
  await dev.writeText(prefix+".sql",(await fixture("submit.pgbench")).replace("__ANSWERS__",answers));
  const samples=[];
  async function sample() {
    try {
      const value=await dev.sample();
      if (value) samples.push(value);
    } catch { /* retain unavailable sample as absent */ }
  }
  let pending;
  let timer;
  if (dev.sample) {
    await sample();
    timer=setInterval(()=>{if(!pending) pending=sample().finally(()=>{pending=null;});},1000);
  }
  let benchmark;
  try {
    benchmark=await dev.exec(["pgbench","-n",...dev.connection,"-c",String(count),"-j",String(Math.min(count,8)),
      "-t","1","-D","reuse_identity="+Number(reuseIdentity),"-l","--log-prefix="+prefix,"-f",prefix+".sql",db],{tolerate:true});
  } finally { clearInterval(timer); await pending; }
  if (dev.sample) await sample();
  const observed=summarize(await dev.readLogs(prefix),count);
  const checks=await dev.sql(db,`select count(*)||'|'||count(distinct student_id)||'|'||
    count(*) filter(where score=${loadQuestionIds.length*2} and status='graded')||'|'||
    (select count(*) from public.attempt_answers aa join public.exam_attempts e on e.id=aa.attempt_id
      where e.historical_exam_id='${loadExam}' and aa.answer='true'::jsonb)
    from public.exam_attempts where historical_exam_id='${loadExam}';`);
  const [stored,unique,correct,answersStored]=checks.stdout.trim().split("|").map(Number);
  const counters=(await dev.sql(db,"select json_build_object('deadlocks',deadlocks,'tempBytes',temp_bytes,'blocksRead',blks_read,'blocksHit',blks_hit) from pg_stat_database where datname=current_database();")).stdout.trim();
  const expectedStored=reuseIdentity?1:count;
  const integrity=stored===expectedStored&&unique===expectedStored&&correct===expectedStored&&
    answersStored===expectedStored*loadQuestionIds.length;
  return {kind,count,trial,reuseIdentity,...observed,stored,unique,correct,answersStored,processExit:benchmark.code,
    tps:Number(benchmark.stdout.match(/^tps = ([\d.]+)/m)?.[1])||null,
    databaseCounters:JSON.parse(counters),containerSamples:samples.length?samples:null,
    integrity,meetsSlo:benchmark.code===0&&observed.successful===count&&observed.p95Ms<=minimumSlo&&integrity};
}

async function optimizationWave(dev, template, flow, count, trial, slo) {
  const db=dbName(`opt_${flow}_${count}_${trial}`);
  await dev.create(db, template);
  await dev.sql(db,loadSeed(count,false));
  const essay="50000000-0000-0000-0000-000000000100";
  if (flow==="exam") await dev.sql(db,`insert into public.questions(id,exam_id,type,body,score,position)
    values('${essay}','${loadExam}','essay','Synthetic benchmark essay',2,100);`);
  const answers=JSON.stringify({...Object.fromEntries(loadQuestionIds.map(id=>[id,true])),[essay]:"Synthetic answer"});
  const prefix=workFile(dev,`ag_opt_${stamp}_${flow}_${count}_${trial}`);
  await dev.writeText(prefix+".sql",(await fixture(`optimization-${flow}.pgbench`)).replaceAll("__ANSWERS__",answers));
  let maxWaitMs=0;
  let samples=0;
  let pending;
  const timer=setInterval(()=>{
    if (pending) return;
    pending=dev.sql(db,"select coalesce(max(extract(epoch from clock_timestamp()-waitstart)*1000),0) from pg_locks where not granted;")
      .then(({stdout})=>{maxWaitMs=Math.max(maxWaitMs,Number(stdout.trim())||0); samples++;})
      .catch(()=>{}).finally(()=>{pending=null;});
  },75);
  let benchmark;
  try {
    benchmark=await dev.exec(["pgbench","-n",...dev.connection,"-c",String(count),"-j",String(Math.min(count,8)),
      "-t","1","-l","--log-prefix="+prefix,"-f",prefix+".sql",db],{tolerate:true});
  } finally {
    clearInterval(timer);
    await pending;
  }
  const observed=summarize(await dev.readLogs(prefix),count);
  const expected=flow==="exam" ? `select count(*)=${count} and count(distinct student_id)=${count}
    and bool_and(status='graded' and score=total and total=${2*(loadQuestionIds.length+1)})
    from public.exam_attempts where historical_exam_id='${loadExam}';`
    : `select (select count(*)=${count} from public.subscription_requests where status='approved')
      and (select count(*)=${count} from public.book_purchase_requests where status='approved')
      and (select count(*)=${count} from public.book_purchases where grant_source='manual' and revoked_at is null)
      and (select count(*)=${2*count} from public.approved_transfer_references);`;
  const integrity=(await dev.sql(db,expected)).stdout.trim()==="t";
  const deadlocks=Number((await dev.sql(db,"select deadlocks from pg_stat_database where datname=current_database();")).stdout.trim());
  const tps=Number(benchmark.stdout.match(/^tps = ([\d.]+)/m)?.[1])||null;
  const timeouts=benchmark.stderr.split(/\r?\n/).filter(line=>/due to (statement|lock) timeout/i.test(line)).length;
  return {flow,count,trial,...observed,tps,maxObservedLockWaitMs:samples?maxWaitMs:null,lockSamples:samples,
    deadlocks,timeouts,integrity,exitCode:benchmark.code,
    meetsSlo:benchmark.code===0&&observed.successful===count&&observed.p95Ms<=slo&&integrity&&deadlocks===0,
    ...(benchmark.stderr && benchmark.code!==0 ? {stderr:benchmark.stderr.trim().split(/\r?\n/).slice(0,4)} : {})};
}

async function backup(dev,db,restore) {
  const archive=workFile(dev,`ag_${stamp}.sql`);
  const target=dbName("restore");
  if (dev.id===restore.id) throw Error("Restore requires a different isolated PostgreSQL cluster.");
  await dev.sql(db,await fixture("backup-seed.sql"));
  await dev.exec(["pg_dump","-w",...dev.connection,"--format=plain","--file",archive,db]);
  await restore.create(target);
  const bootstrap=await fixture("auth-fixture.sql");
  await restore.sql(target,bootstrap.slice(0,bootstrap.indexOf("create schema auth;")));
  await restore.sql(target,await dev.readText(archive));
  const proof=`select json_build_object(
    'tables',(select count(*) from pg_tables where schemaname='public'),
    'students',(select count(*) from public.profiles where role='student'),
    'exams',(select md5(string_agg(id::text||title,',' order by id)) from public.exams),
    'payments',(select md5(string_agg(transaction_id||':'||amount||':'||coalesce(sender_phone,''),',' order by transaction_id)) from public.subscription_requests),
    'results',(select md5(string_agg(historical_exam_id::text||':'||score,',' order by id)) from public.exam_attempts),
    'notices',(select count(*) from public.notification_outbox),
    'media',(select count(*) from public.lesson_media),
    'rls',(select relrowsecurity from pg_class where oid='public.exam_sessions'::regclass),
    'submit',(select md5(prosrc) from pg_proc where oid='public.submit_exam(uuid,jsonb)'::regprocedure));`;
  const [before,after]=await Promise.all([dev.sql(db,proof),restore.sql(target,proof)]);
  if (before.stdout.trim()!==after.stdout.trim()) throw Error("Restore content or schema differs.");
  await restore.sql(target,`begin; set local role authenticated;
    select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
    do $$ begin if exists(select from public.subscription_requests) or exists(select from public.exam_attempts)
      then raise exception 'restored private data is visible to another student'; end if; end $$;
    rollback;`);
  console.log(`Synthetic backup + restore verified in ${target}. Archive retained at ${archive}.`);
}

function loadOptions(args) {
  const levels=(args[0]??"5,15,30,60,100").split(",").map(Number);
  const slo=Number(args[1]??1000),trials=Number(args[2]??2);
  if (args.length>3||levels.length>10||levels.some((n,i)=>!Number.isInteger(n)||n<1||n>200||(i&&n<=levels[i-1]))||
      !Number.isFinite(slo)||slo<1||slo>60000||!Number.isInteger(trials)||trials<1||trials>5) throw Error("Use ascending groups of 1–200 students, a valid millisecond SLO, and 1–5 trials.");
  return {levels,slo,trials};
}

async function main([mode,...args]) {
  if (mode==="inventory") {
    const names=["claim_notification_jobs","finish_notification_job","acquire_notification_worker",
      "release_notification_worker","rls_auto_enable","sync_profile_email_from_auth"];
    const found=new Map();
    const syntax=/create\s+(?:or replace\s+)?function\s+public\.(\w+)\([\s\S]*?\bas\s+(\$\w*\$)([\s\S]*?)\2/gi;
    for(const file of (await readdir(migrations)).filter(path=>/^\d{12}_.+\.sql$/.test(path)).sort()) {
      const source=(await readFile(join(migrations,file),"utf8")).replaceAll("\r\n","\n");
      for(const match of source.matchAll(syntax)) if(names.includes(match[1])) {
        found.set(match[1],{migration:file,bodyFingerprint:createHash("md5").update(match[3]).digest("hex")});
      }
    }
    console.log(JSON.stringify(Object.fromEntries(names.map(key=>[key,found.get(key)??null])),null,2));
    return;
  }
  if (!["legacy","integration","load","backup","exam-locks","audit","inventory-db","operational","payment","administration","optimization-plans","optimization-load","optimization-compare"].includes(mode)) {
    console.log("Usage: node scripts/final-dev.mjs <inventory|legacy|integration|load|backup|exam-locks|audit|inventory-db|operational|payment|administration|optimization-plans|optimization-load|optimization-compare> [clients] [p95-ms] [trials] [--pg-bin <absolute path>]");
    console.log("With --pg-bin, starts fresh loopback-only PostgreSQL clusters in the temp directory and stops them when the run finishes.");
    console.log("Without --pg-bin, use local labelled Docker container alghazi-final-dev with --network none and no bind mounts or published ports.");
    console.log("Docker backup also requires alghazi-final-restore with identical isolation and labels.");
    console.log("Synthetic databases and backup artifacts are retained locally. Production data is never used.");
    return;
  }
  const pgBinIndex=args.indexOf("--pg-bin");
  const pgBin=pgBinIndex===-1?null:args[pgBinIndex+1];
  if (pgBinIndex!==-1) {
    if (!pgBin || pgBin.startsWith("--")) throw Error("Pass the absolute PostgreSQL bin directory after --pg-bin.");
    args.splice(pgBinIndex,2);
  }
  const isLoad=["load","optimization-load","optimization-compare"].includes(mode);
  if (args.some(value=>value.startsWith("--")) || (!isLoad && args.length)) throw Error("Unexpected final DEV arguments.");
  const loadSettings=isLoad?loadOptions(args):null;
  const open=container=>pgBin?connectNative(pgBin,run):connect(container);
  const dev=await open();
  let destination;
  try {
    if (mode==="backup") destination=await open("alghazi-final-restore");
    await exercise(mode,dev,destination,loadSettings);
  } finally {
    const cleanup=await Promise.allSettled([dev,destination].map(cluster=>cluster?.stop?.()));
    for (const result of cleanup) if (result.status==="rejected") {
      console.error(`Could not stop a disposable cluster: ${result.reason.message}`);
      process.exitCode=1;
    }
  }
}

async function exercise(mode,dev,destination,loadSettings) {
  const through=mode==="legacy"?oldBaseline:["operational","payment"].includes(mode)?paymentBaseline:undefined;
  const db=await replay(dev,through);
  if (mode==="inventory-db") {
    const sql=await readFile(join(root,"supabase","audit","inspect_deployment_readonly.sql"),"utf8");
    const {stdout}=await dev.sql(db,sql);
    console.log(stdout.split(/\r?\n/).find(line=>line.startsWith("{")));
    return;
  }
  await dev.sql(db,await fixture("seed.sql"));
  if (mode==="optimization-plans") {
    const {stdout}=await dev.sql(db,await fixture("optimization-plans.sql"));
    console.log(stdout);
  }
  else if (mode==="payment") await paymentFinalization(dev,db);
  else if (mode==="administration") {
    const {stderr}=await dev.sql(db,await fixture("administration.sql"));
    for (const line of stderr.split(/\r?\n/)) if (line.includes("fixture measurement:")) console.log(line);
    console.log("Administrative grants, revocation, book formats, Drive access and suspension passed.");
    await administrationConcurrency(dev,db);
  }
  else if (mode==="operational") {
    await dev.sql(db,await fixture("operational-rpcs.sql"));
    const baselineSql=await readFile(join(root,"supabase","audit","verify_release_baseline_readonly.sql"),"utf8");
    const {stdout}=await dev.sql(db,baselineSql);
    const baseline=JSON.parse(stdout.split(/\r?\n/).find(line=>line.startsWith("{")));
    if (!baseline["202611300001_foundation_ready"]||!baseline["202612020010_foundation_ready"]||
        !baseline["202612150001_foundation_ready"]||
        baseline.sender_phone.some(row=>row.validated||row.invalid!==0)) {
      throw Error(`Unexpected release baseline: ${JSON.stringify(baseline)}`);
    }
    console.log("Captured payment, lease and notification RPCs and the baseline audit passed.");
  } else if (mode==="legacy") {
    await dev.sql(db,await fixture("legacy-contract.sql"));
    console.log("Legacy RPC contract passed against the pre-timing schema.");
  } else if (mode==="integration") {
    await dev.sql(db,await fixture("database-integration.sql"));
    await dev.sql(db,await fixture("batch1-reliability.sql"));
    await dev.sql(db,await fixture("optimization-regressions.sql"));
    console.log("Optimization regressions passed on the isolated PostgreSQL cluster.");
    await checkBatch1Concurrency(dev,db);
    console.log("Batch 1 regressions and concurrent exam, Telegram, transfer and bulk-deletion checks passed.");
    console.log("Database integration, RLS, and legacy RPC compatibility passed in the disposable schema.");
  } else if (mode==="audit") {
    const auditPath=join(root,"supabase","audit");
    const [inventorySql,definitionsSql]=await Promise.all([
      readFile(join(auditPath,"inspect_deployment_readonly.sql"),"utf8"),
      readFile(join(auditPath,"inspect_notification_definitions_readonly.sql"),"utf8"),
    ]);
    await checkDeploymentAudit(dev,db,inventorySql,definitionsSql);
    const migration=await readFile(join(migrations,"202611180016_secure_trigger_permissions.sql"),"utf8");
    await dev.sql(db,`begin;
      create function public.rls_auto_enable() returns event_trigger language plpgsql as $$ begin null; end; $$;
      grant execute on function public.rls_auto_enable() to public, anon, authenticated;
      ${migration}
      do $$ begin
        if has_function_privilege('anon','public.rls_auto_enable()','EXECUTE') or
           has_function_privilege('authenticated','public.rls_auto_enable()','EXECUTE') then
          raise exception 'migration 016 left browser execution on the optional helper';
        end if;
      end; $$;
      rollback;`);
    console.log("Migration 016 replayed without the helper and revoked browser privileges when the helper existed.");
  } else if (mode==="exam-locks") {
    await checkExamContention(dev,db);
  } else if (mode==="backup") await backup(dev,db,destination);
  else if (mode==="optimization-load") {
    const {levels,slo,trials}=loadSettings;
    for (const flow of ["exam","commerce"]) for (const count of levels) {
      let passed=true;
      for (let trial=1;trial<=trials;trial++) {
        const metrics=await optimizationWave(dev,db,flow,count,trial,slo);
        console.log(JSON.stringify(metrics));
        if (!metrics.integrity || metrics.deadlocks) throw Error("The load run stopped because data or lock integrity failed.");
        passed&&=metrics.meetsSlo;
      }
      if (!passed) break;
    }
  }
  else if (mode==="optimization-compare") {
    const baseline=await replay(dev,"202612150020","comparison_baseline");
    await dev.sql(baseline,await fixture("seed.sql"));
    const {levels,slo,trials}=loadSettings;
    for (const count of levels) for (let trial=1;trial<=trials;trial++) {
      for (const [label,schema] of [["before",baseline],["after",db]]) {
        const metrics=await wave(dev,schema,label,count,trial,slo);
        console.log(JSON.stringify(metrics));
        if (!metrics.integrity||metrics.databaseCounters.deadlocks) throw Error("The comparison failed an integrity check.");
      }
    }
  }
  else {
    const {levels,slo,trials}=loadSettings;
    const output=[];
    for(const kind of ["baseline","candidate"]){
      const duplicate=await wave(dev,db,kind,10,0,slo,true);
      output.push(duplicate);
      console.log(JSON.stringify(duplicate));
      if(!duplicate.integrity||duplicate.successful!==10||duplicate.processExit!==0){
        throw Error("Concurrent retries did not produce exactly one confirmed result.");
      }
    }
    const largestPassing={baseline:null,candidate:null};
    for (const kind of ["baseline","candidate"]) for (const count of levels) {
      let passed=true;
      for(let trial=1;trial<=trials;trial++){
        const result=await wave(dev,db,kind,count,trial,slo);
        console.log(JSON.stringify(result));
        output.push(result);
        passed&&=result.meetsSlo;
      }
      if(!passed) break;
      largestPassing[kind]=count;
    }
    const reports=join(root,"artifacts","final-dev");
    await mkdir(reports,{recursive:true});
    const report=join(reports,`capacity-${stamp}.json`);
    await writeFile(report,JSON.stringify({scope:"Local PostgreSQL exam-submit bursts, excludes browser/network/Auth",
      runtime:dev.workspace?"native":"docker",questions:loadQuestionIds.length,slo,trials,largestPassing,output},null,2),{flag:"wx"});
    console.log(report);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
}
