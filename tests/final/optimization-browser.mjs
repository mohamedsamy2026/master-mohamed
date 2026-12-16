import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { build } from "vite";

const root = process.cwd();
const out = await mkdtemp(join(tmpdir(),"alghazi-optimization-browser-"));
const entry = resolve("src/__optimization_fixture__.jsx").replaceAll("\\","/");
const adapter = resolve("src/__optimization_chat_adapter__.js").replaceAll("\\","/");
await build({
  root,envDir:false,envPrefix:"AL_GHAZI_FIXTURE_DISABLED_",logLevel:"error",
  build:{outDir:out,emptyOutDir:false,rolldownOptions:{input:entry}},
  plugins:[{name:"isolated-chat-fixture",enforce:"pre",resolveId(source){
    if (source===entry) return entry;
    if (/\/services\/chatService(?:\.jsx)?$/.test(source)) return adapter;
  },load(id){
    if(id===adapter) return `export const getMessages=async(after,signal,options)=> {
      const path='/fixture-chat?student='+window.fixtureStudent+'&after='+(after??'')+'&summary='+Number(options.summary);
      const response=await fetch(path,{signal});if(!response.ok)throw Error('synthetic offline');return response.json();
    };
    export const getChatImage=async()=>null;
    export const sendMessage=async()=>{throw Error('synthetic read fixture')};
    export const prepareMessage=async()=>{throw Error('synthetic read fixture')};`;
    if(id===entry) return `import React from 'react'; import {createRoot} from 'react-dom/client';
      import Chat from './Components/Chat.jsx'; import './index.css';
      window.fixtureStudent=new URLSearchParams(location.search).get('student')??'a';
      let visible=true;
      Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>visible?'visible':'hidden'});
      window.fixtureVisibility=value=>{visible=value;document.dispatchEvent(new Event('visibilitychange'))};
      createRoot(document.getElementById('root')).render(<Chat studentId={window.fixtureStudent}/>);`;
  }}],
});
const files = await readdir(join(out,"assets"));
const entryAsset = files.find(name=>name.startsWith("__optimization_fixture__")&&name.endsWith(".js"));
const css = files.find(name=>name.endsWith(".css"));
assert.ok(entryAsset);
const headers = JSON.parse(await readFile("vercel.json","utf8")).headers[0].headers;
const csp = headers.find(header=>header.key==="Content-Security-Policy").value;
const requests=[];
const inbox = { a:[],b:[] };
const server=createServer(async(req,res)=>{
  const url = new URL(req.url,"http://127.0.0.1");
  if(url.pathname==="/fixture-chat") {
    const student=url.searchParams.get("student");
    const after=Number(url.searchParams.get("after"));
    const messages=(inbox[student]??[]).filter(row=>row.revision>after);
    requests.push({student,after,summary:url.searchParams.get("summary")==="1"});
    res.setHeader("Content-Type","application/json");
    res.end(JSON.stringify({messages,cursor:messages.at(-1)?.revision??after,hasMore:false,reset:false}));
  } else if(url.pathname==="/") {
    res.setHeader("Content-Security-Policy",csp);
    res.setHeader("Content-Type","text/html;charset=utf-8");
    res.end(`<!doctype html><html dir="rtl"><meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/assets/${css}"><div id="root"></div><script>window.fixtureInlineRan=true</script><script type="module" src="/assets/${entryAsset}"></script>`);
  } else {
    const file=decodeURIComponent(url.pathname.split("/").at(-1));
    if(!files.includes(file)) {res.statusCode=404;res.end();return;}
    res.setHeader("Content-Type",file.endsWith(".css")?"text/css":file.endsWith(".js")?"text/javascript":"application/octet-stream");
    res.end(await readFile(join(out,"assets",file)));
  }
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
const chrome=spawn(process.argv[2]??"C:/Program Files/Google/Chrome/Application/chrome.exe",[
  "--headless=new","--disable-background-networking","--disable-background-timer-throttling","--disable-sync",
  "--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1","--remote-debugging-port=0",
  "--user-data-dir="+join(out,"chrome"),"about:blank",
],{windowsHide:true,stdio:["ignore","ignore","pipe"]});
const connections=[];
try {
  const host=await new Promise((resolve,reject)=>{
    let buffer="";
    const timeout=setTimeout(()=>reject(Error("Chrome DevTools timeout")),25_000);
    chrome.stderr.on("data",chunk=>{
      buffer+=chunk;
      const endpoint=/DevTools listening on ws:\/\/(127\.0\.0\.1:\d+)/.exec(buffer);
      if(endpoint){clearTimeout(timeout);resolve(endpoint[1]);}
    });
    chrome.once("error",reject);
  });
  async function tab(width,student) {
    const target=await (await fetch(`http://${host}/json/new?about:blank`,{method:"PUT"})).json();
    const ws=new WebSocket(target.webSocketDebuggerUrl);
    connections.push(ws);
    await new Promise((resolve,reject)=>{ws.addEventListener("open",resolve,{once:true});ws.addEventListener("error",reject,{once:true});});
    let sequence=0;
    const pending=new Map();
    ws.addEventListener("message",event=>{
      const reply=JSON.parse(event.data);
      const handler=pending.get(reply.id);
      if(handler){pending.delete(reply.id);reply.error?handler.reject(Error(reply.error.message)):handler.resolve(reply.result);}
    });
    const command=(method,params={})=>new Promise((resolve,reject)=>{
      const id=++sequence;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));
    });
    const evalJs=async expression=>{
      const result=await command("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
      if(result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);
      return result.result.value;
    };
    const until=async expression=>{
      for(let i=0;i<90;i++){if(await evalJs(expression))return;await wait(100);}
      throw Error("Browser assertion timed out: "+expression);
    };
    await command("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
    await command("Page.navigate",{url:origin+"/?student="+student});
    await until("typeof fixtureVisibility==='function'");
    return {evalJs,until,command,close:()=>fetch(`http://${host}/json/close/${target.id}`)};
  }
  const desktop=await tab(1440,"a");
  assert.equal(await desktop.evalJs("Boolean(window.fixtureInlineRan)"),false);
  const mobile=await tab(390,"a");
  await wait(350);
  assert.equal(requests.filter(row=>row.student==="a").length,1);
  inbox.a.push({id:"m1",revision:1,senderRole:"master",type:"text",text:"Synthetic isolated reply",createdAt:"2026-01-01T10:00:00Z"});
  await wait(1600);
  await desktop.evalJs("localStorage.removeItem('alghazi:chat-receipt:a:poll');window.dispatchEvent(new Event('focus'))");
  const receipt=(expected)=>`Object.keys(JSON.parse(localStorage.getItem('alghazi:chat-receipt:a')??'{}').unread??{}).length===${expected}`;
  await desktop.until(receipt(1));
  await mobile.until("document.querySelector('[aria-expanded=false]')?.getAttribute('aria-label')?.includes('1')");
  await mobile.evalJs("document.querySelector('[aria-expanded=false]').click()");
  await mobile.until("document.body.textContent.includes('Synthetic isolated reply')");
  await desktop.until(receipt(0));
  await desktop.evalJs("fixtureVisibility(false)");
  await mobile.evalJs("fixtureVisibility(false)");
  const hiddenCount=requests.length;
  await wait(3400);
  assert.equal(requests.length,hiddenCount);
  await desktop.close();
  inbox.a.push({id:"m2",revision:2,senderRole:"master",type:"text",text:"Remaining tab took over",createdAt:"2026-01-01T10:00:01Z"});
  await mobile.evalJs("fixtureVisibility(true)");
  await mobile.until("document.body.textContent.includes('Remaining tab took over')");
  const other=await tab(390,"b");
  await other.evalJs("document.querySelector('[aria-expanded=false]').click()");
  await other.until("document.body.textContent.includes('ابدأ محادثتك')");
  assert.equal(await other.evalJs("document.body.textContent.includes('Synthetic isolated reply')"),false);
  await other.evalJs(`(()=>{
    window.frameViolations=[];
    document.addEventListener('securitypolicyviolation',event=>window.frameViolations.push(event.blockedURI));
    for (const url of ['https://www.youtube-nocookie.com/embed/fixture','https://drive.google.com/file/d/fixture/preview','https://example.invalid/frame']) {
      const frame=document.createElement('iframe');frame.src=url;document.body.append(frame);
    }
  })()`);
  await other.until("window.frameViolations.some(url=>url.startsWith('https://example.invalid'))");
  assert.ok(await other.evalJs("window.frameViolations.every(url=>!url.includes('youtube')&&!url.includes('drive.google'))"));
  console.log(JSON.stringify({desktop:1440,mobile:390,initialSharedRequests:1,hiddenRequests:0,
    receiptsSynchronized:true,tabHandover:true,accountsIsolated:true,enforcedCspServed:true}));
} finally {
  for(const socket of connections) socket.close();
  if(chrome.exitCode===null) chrome.kill();
  await new Promise(resolve=>server.close(resolve));
}
