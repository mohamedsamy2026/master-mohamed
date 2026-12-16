import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const service = new URL("../src/services/resultService.jsx",import.meta.url).href;
// The service has no JSX expressions, but the native test loader needs its format.
const stubs = {
  "../lib/queryCache": "export const getCachedQuery=(_,fn)=>fn();export const invalidateQueryPrefixes=()=>{};",
  "../lib/supabaseClient": "export const isBackendConfigured=true;export const requireSupabase=()=>globalThis.reviewFixture;export const unwrap=async q=>(await q).data;",
  "../mappers/case": "export const camelize=row=>row;",
  "./masterUnreadService": "export const ADMIN_RESULTS_CHANGED='fixture';",
  "../data/results": "export default [];",
};
const hooks = registerHooks({
  resolve(name,context,next) {
    if (context.parentURL===service && stubs[name]) return {url:"data:text/javascript,"+encodeURIComponent(stubs[name]),shortCircuit:true};
    if (context.parentURL===service && name==="../lib/completeRead") return next("../lib/completeRead.js",context);
    return next(name,context);
  },
  load(url,context,next) {
    return url===service ? next(url,{...context,format:"module"}) : next(url,context);
  },
});
const { getResultById } = await import(service);
hooks.deregister();

test("correction loads all 1201 answers using the historical question ID as a stable page key",async()=>{
  const pages=[];
  const detail=Array.from({length:1201},(_,i)=>({id:"question-"+i,answer:"answer-"+i,awarded_score:i%2}));
  globalThis.reviewFixture={from(table) {
    if(table==="exam_attempts") {
      const query={select:()=>query,eq:()=>Promise.resolve({data:[{id:"attempt",historical_exam_id:"exam"}]})};
      return query;
    }
    let counted=false;
    return {
      select(projection,options) {assert.match(projection,/id:historical_question_id/); counted=options.count==="exact"; return this;},
      eq(field,value){assert.deepEqual([field,value],["attempt_id","attempt"]);return this;},
      order(field){assert.equal(field,"historical_question_id");return this;},
      async range(start,end){pages.push(start);return {data:detail.slice(start,end+1),count:counted?detail.length:null};},
    };
  }};
  try {
    const result=await getResultById("attempt");
    assert.deepEqual(pages,[0,250,500,750,1000]);
    assert.equal(Object.keys(result.answers).length,1201);
    assert.equal(result.answers["question-1200"],"answer-1200");
    assert.equal(result.essayScores["question-1200"],0);
  } finally { delete globalThis.reviewFixture; }
});
