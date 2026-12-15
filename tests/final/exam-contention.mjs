import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const studentA="10000000-0000-0000-0000-000000000001";
const studentB="10000000-0000-0000-0000-000000000002";
const teacher="10000000-0000-0000-0000-000000000099";
const course="20000000-0000-0000-0000-000000000001";

const setup=`
create schema final_race;
create table final_race.release_gate (ready boolean not null);
insert into final_race.release_gate values(false);
create function final_race.wait_peer(p_independent boolean) returns void language plpgsql as $$
declare stop_at timestamptz := clock_timestamp() + interval '15 seconds';
begin
  loop
    perform pg_stat_clear_snapshot();
    exit when (p_independent and (select ready from final_race.release_gate))
      or (not p_independent and exists (
        select from pg_stat_activity a where a.datname=current_database() and a.application_name='final_race_peer'
          and pg_backend_pid()=any(pg_blocking_pids(a.pid))));
    if clock_timestamp() >= stop_at then raise exception 'expected race did not reach the gate'; end if;
    perform pg_sleep(0.03);
  end loop;
end $$;
create function final_race.pause_attempt() returns trigger language plpgsql as $$
begin
  case current_setting('final_race.gate',true)
    when 'blocked' then perform final_race.wait_peer(false);
    when 'independent' then perform final_race.wait_peer(true);
    else null;
  end case;
  return new;
end $$;
create trigger final_race_pause before insert on public.exam_attempts
  for each row execute function final_race.pause_attempt();
insert into public.enrollments(student_id,course_id,plan_key,ends_at)
values ('${studentB}','${course}','monthly',now()+interval '1 day');`;

function auth(id) {
  return `set local role authenticated;
    select set_config('request.jwt.claim.sub','${id}',true);
    select set_config('request.jwt.claim.role','authenticated',true);`;
}

function execute(dev,db,app,user,sql) {
  return dev.exec(["psql","-X","-w",...dev.connection,"-v","ON_ERROR_STOP=1","-A","-t","-d",db],{
    tolerate:true,timeout:30_000,input:`\\set VERBOSITY verbose
begin;
set local application_name='final_race_${app}';
set local statement_timeout='22s';
set local deadlock_timeout='300ms';
${auth(user)}
${sql}
commit;`,
  });
}

async function pair(dev,db,leader,peer,independent=false) {
  if (independent) await dev.sql(db,"update final_race.release_gate set ready=false;");
  const leading=execute(dev,db,"leader",leader.user,leader.sql);
  let competing;
  try {
    const limit=Date.now()+8_000;
    for (;;) {
      const found=await dev.sql(db,`select exists(select from pg_stat_activity
        where datname=current_database() and application_name='final_race_leader' and wait_event='PgSleep');`);
      if (found.stdout.trim()==="t") break;
      assert.ok(Date.now()<limit,"first transaction never reached the contention gate");
      await delay(50);
    }
    competing=execute(dev,db,"peer",peer.user,peer.sql);
    if (independent) {
      await competing;
      await dev.sql(db,"update final_race.release_gate set ready=true;");
    }
    return await Promise.all([leading,competing]);
  } finally {
    await Promise.allSettled([leading,competing]);
  }
}

function scenario(n) {
  const suffix=String(n).padStart(12,"0");
  const exam=`41000000-0000-0000-0000-${suffix}`;
  const question=`51000000-0000-0000-0000-${suffix}`;
  const essay=`52000000-0000-0000-0000-${suffix}`;
  const submit=`select public.submit_exam('${exam}','{"${question}":true,"${essay}":"synthetic answer"}');`;
  const start=id=>`${auth(id)} select public.start_or_resume_exam('${exam}'); reset role;`;
  return {exam,question,essay,submit,start};
}

async function seedScenario(dev,db,{exam,question,essay,start},openSessions=true) {
  await dev.sql(db,`insert into public.exams(id,course_id,title,duration_minutes,published,starts_at,ends_at)
    values('${exam}','${course}','Before edit',30,true,now()-interval '1 hour',now()+interval '1 day');
    insert into public.questions(id,exam_id,position,type,body,score) values
      ('${question}','${exam}',1,'true-false','Original',2),('${essay}','${exam}',2,'essay','Essay',3);
    insert into public.question_answers(question_id,correct_answer) values ('${question}','true');
    ${openSessions?`begin; ${start(studentA)} ${start(studentB)} commit;`:""}`);
}

const leadSubmit=(submit,mode="blocked")=>({user:studentA,sql:`set local final_race.gate='${mode}'; ${submit}`});
const admin=sql=>({user:teacher,sql});
const remove=(exam,question)=>`select public.delete_exam_questions('${exam}',${question?`'${question}'`:"null"});`;
const succeeded=response=>assert.equal(response.code,0,response.stderr);
const rejected=(response,reason)=>{
  assert.notEqual(response.code,0);
  assert.match(response.stderr,reason);
};

async function preserved(dev,db,exam,status="needs_review",score=2) {
  const result=await dev.sql(db,`select count(*) from public.exam_attempts a
    where a.historical_exam_id='${exam}' and a.student_id='${studentA}' and a.exam_title='Before edit'
      and a.status='${status}' and a.score=${score} and a.total=5
      and (select count(*) from public.attempt_answers aa where aa.attempt_id=a.id)=2;`);
  assert.equal(result.stdout.trim(),"1","student result or stored answers changed");
}

export async function checkExamContention(dev,db) {
  await dev.sql(db,setup);
  const guarded=[
    ["question content and score RPC", ({exam,question})=>`select public.save_questions('${exam}',
      '[{"id":"${question}","type":"true-false","question":"Changed","score":9,"correctAnswer":true}]');`],
    ["direct question reorder",({question})=>`update public.questions set position=5 where id='${question}';`],
    ["answer key edit",({question})=>`update public.question_answers set correct_answer='false' where question_id='${question}';`],
    ["exam deletion with open session",({exam})=>`delete from public.exams where id='${exam}';`,
      /P0001: (exam questions locked|Grade pending essays before deleting this exam)/],
  ];
  let n=10;
  for (const [label,edit,reason=/P0001: exam questions locked/] of guarded) {
    const item=scenario(n++);
    await seedScenario(dev,db,item);
    const [submission,mutation]=await pair(dev,db,leadSubmit(item.submit),admin(edit(item)));
    succeeded(submission);
    rejected(mutation,reason);
    await preserved(dev,db,item.exam);
    console.log(`${label} serialized, protected attempt intact`);
  }

  const settings=scenario(n++);
  await seedScenario(dev,db,settings);
  const [submitted,changed]=await pair(dev,db,leadSubmit(settings.submit),admin(`update public.exams
    set title='After edit',duration_minutes=5,published=false,ends_at=clock_timestamp()-interval '1 second'
    where id='${settings.exam}';`));
  succeeded(submitted);
  succeeded(changed);
  await preserved(dev,db,settings.exam);
  const synced=await dev.sql(db,`select e.duration_minutes=5 and not e.published and s.deadline_at=e.ends_at
    from public.exams e join public.exam_sessions s on s.exam_id=e.id
    where e.id='${settings.exam}' and s.student_id='${studentB}';`);
  assert.equal(synced.stdout.trim(),"t");
  console.log("Exam settings waited and clamped the remaining session.");

  const essay=scenario(n++);
  await seedScenario(dev,db,essay);
  succeeded(await execute(dev,db,"setup",studentB,essay.submit));
  const [student,graded]=await pair(dev,db,leadSubmit(essay.submit,"independent"),admin(`
    select public.save_essay_marks((select id from public.exam_attempts where historical_exam_id='${essay.exam}'
      and student_id='${studentB}'),' {"${essay.essay}":2}');`),true);
  succeeded(student);
  succeeded(graded);
  assert.match(graded.stdout,/\bgraded\b/);
  await preserved(dev,db,essay.exam);
  const essayScore=await dev.sql(db,`select score||'|'||status from public.exam_attempts
    where historical_exam_id='${essay.exam}' and student_id='${studentB}';`);
  assert.equal(essayScore.stdout.trim(),"4.00|graded");
  console.log("Grading another student's essay finished while submission held its lock.");

  for (const route of ["legacy direct DELETE","single RPC","bulk RPC"]) {
    const deletion=scenario(n++);
    await seedScenario(dev,db,deletion);
    const legacy=route==="legacy direct DELETE";
    const sql=legacy ? `delete from public.questions where id='${deletion.question}';`
      : remove(deletion.exam,route==="single RPC"?deletion.question:null);
    const [submission,mutation]=await pair(dev,db,leadSubmit(deletion.submit,legacy?"independent":"blocked"),admin(sql),legacy);
    succeeded(submission);
    rejected(mutation,legacy?/55P03: exam questions locked/:/P0001: exam questions locked/);
    await preserved(dev,db,deletion.exam);
    console.log(`${route}: submission succeeded without retries; deletion was rejected and the answers were retained.`);
  }

  const clean=scenario(n++);
  const other=scenario(n++);
  await seedScenario(dev,db,clean,false);
  await seedScenario(dev,db,other,false);
  const denied=await execute(dev,db,"student",studentA,remove(clean.exam,clean.question));
  rejected(denied,/42501: admin required/);
  for (const [statement,count] of [[remove(clean.exam,other.question),0],[remove(clean.exam,clean.question),1],
    [remove(clean.exam,clean.question),0],[remove(clean.exam,null),1]]) {
    const result=await execute(dev,db,"admin",teacher,statement);
    succeeded(result);
    assert.equal(result.stdout.split(/\r?\n/).at(-3),String(count));
  }
  const scope=await dev.sql(db,`select count(*)=2 and not has_function_privilege('anon','public.delete_exam_questions(uuid,uuid)','EXECUTE')
    from public.questions where exam_id='${other.exam}';`);
  assert.equal(scope.stdout.trim(),"t");

  const history=scenario(n);
  await seedScenario(dev,db,history,false);
  await dev.sql(db,`begin; ${history.start(studentA)} commit;`);
  succeeded(await execute(dev,db,"student",studentA,history.submit));
  succeeded(await execute(dev,db,"admin",teacher,`select public.save_essay_marks((select id from public.exam_attempts
    where historical_exam_id='${history.exam}' and student_id='${studentA}'),' {"${history.essay}":2}');`));
  succeeded(await execute(dev,db,"admin",teacher,remove(history.exam,history.question)));
  const retained=await dev.sql(db,`select a.score=4 and a.total=5 and a.status='graded' and count(aa.*)=1
    from public.exam_attempts a join public.attempt_answers aa on aa.attempt_id=a.id
    where a.historical_exam_id='${history.exam}' group by a.id;`);
  assert.equal(retained.stdout.trim(),"t");
  console.log("Deletion permissions, cross-exam scope, counts, and historical grade retention passed.");
}
