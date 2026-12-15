import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { inspectBundle } from '../scripts/stage11-bundle-report.mjs';
import { localUrl, percentile, smoke } from '../scripts/stage11-local-preview.mjs';

const root = new URL('../', import.meta.url);
const source = file => readFileSync(new URL(file,root),'utf8');

test('Vite 8 has explicit vendor groups without disabling dynamic imports', () => {
  const vite = source('vite.config.js');
  assert.match(vite, /rolldownOptions/);
  for (const group of ['react-runtime','supabase-sdk','fontawesome']) assert.ok(vite.includes(group));
  assert.doesNotMatch(vite, /inlineDynamicImports\s*:\s*true|codeSplitting\s*:\s*false/);
  const app = source('src/App.jsx');
  assert.ok((app.match(/lazy\(\(\) => import\(/g)||[]).length>=30);
});

test('local preview refuses remote, HTTPS and credential-bearing targets', () => {
  for(const url of ['https://example.com/','https://localhost:4182/','http://site.test:4182/',
    'http://127.0.0.1:4182/api','http://test:password@localhost:4182/']) {
    assert.throws(()=>localUrl(url),/Only a local preview/);
  }
  assert.equal(localUrl().hostname,'127.0.0.1');
});

test('local preview validates HTML shell and assets through an injected offline fetch', async () => {
  const fetcher = async url => {
    const route = new URL(url).pathname;
    if (route.startsWith('/assets/')) return new Response('file',{status:200,headers:{'content-length':'4'}});
    return new Response('<!doctype html><html><head><script type="module" src="/assets/index-abc.js"></script><link rel="stylesheet" href="/assets/main-abc.css"></head><body><div id="root"></div></body></html>',{status:200});
  };
  const result = await smoke('http://127.0.0.1:4182/',fetcher);
  assert.equal(result.routes,5);
  assert.equal(result.entryScripts,1);
  assert.equal(result.entryStyles,1);
});

test('bundle report accepts a valid fixture and rejects missing entry code', () => {
  const temp = mkdtempSync(path.join(os.tmpdir(),'alghazi-bundle-'));
  try {
    mkdirSync(path.join(temp,'assets'));
    writeFileSync(path.join(temp,'index.html'),'<html><script type="module" src="/assets/index-abcd.js"></script></html>');
    writeFileSync(path.join(temp,'assets','index-abcd.js'),'console.log(1);');
    const report=inspectBundle(temp);
    assert.equal(report.jsFiles,1);
    assert.equal(report.entryFiles[0],'assets/index-abcd.js');
    writeFileSync(path.join(temp,'index.html'),'<html>missing script</html>');
    assert.throws(()=>inspectBundle(temp), /No entry script/);
  } finally {rmSync(temp,{recursive:true,force:true});}
});

test('p95 uses the upper-tail observed value and never invents unloaded data', () => {
  assert.equal(percentile([],95),null);
  assert.equal(percentile([10,5,20,15,40],95),40);
});


test('admin notification settings use plain language and preserve truthful pending status', () => {
  const settings = source('src/Page/DashboardMaster/MasterSettings.jsx');
  assert.match(settings, /title="حالة الإشعارات"/);
  assert.match(settings, /"تم إرسالها"/);
  assert.match(settings, /"في الانتظار"/);
  assert.match(settings, /"تعذر إرسالها"/);
  assert.match(settings, /workerLastRunAt/);
  assert.match(settings, /workerStale/);
  assert.match(settings, /pending > 0/);
  assert.match(settings, /الإرسال التلقائي غير نشط حاليًا/);
  assert.doesNotMatch(settings, /Supabase Cron|أسرار Telegram|نجاح اختبار الكود|storage-usage/);
});
