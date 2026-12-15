/** LOCAL preview-only HTML+assets smoke, with optional small static load sample.
 * Never calls Supabase/Telegram/auth APIs; refuses all non-loopback origins.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function localUrl(raw = 'http://127.0.0.1:4182/') {
  const u = new URL(raw);
  if (u.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(u.hostname)
      || u.username || u.password || u.search || u.hash || u.pathname !== '/') {
    throw new Error('Only a local preview root URL (http://127.0.0.1:PORT/) is permitted.');
  }
  return u;
}
export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b)=>a-b);
  return Math.round(sorted[Math.max(0, Math.ceil(sorted.length*p/100)-1)]);
}
const routes = ['/', '/login', '/signup', '/dashboard-student', '/dashboard-master'];
export async function smoke(base, fetcher = fetch) {
  const root = localUrl(base);
  let html = '';
  for (const route of routes) {
    const resp = await fetcher(new URL(route, root), { signal: AbortSignal.timeout(10000) });
    if (!resp.ok) throw new Error(`${route} returned HTTP ${resp.status}`);
    const body = await resp.text();
    if (!/<html\b/i.test(body) || !/<div[^>]+id=["']root["']/i.test(body)) {
      throw new Error(`${route} did not return the app HTML shell`);
    }
    if (route === '/') html = body;
  }
  const js = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+\.js)["'][^>]*>/g)].map(m=>m[1]);
  const css = [...html.matchAll(/<link\b[^>]*\bhref=["']([^"']+\.css)["'][^>]*>/g)].map(m=>m[1]);
  if (!js.length) throw new Error('No app entry JavaScript discovered in HTML');
  for (const asset of [...js,...css]) {
    const u = new URL(asset, root);
    if (u.origin !== root.origin) throw new Error('Unexpected external entry asset');
    const resp = await fetcher(u, { signal: AbortSignal.timeout(10000) });
    if (!resp.ok) throw new Error(`${asset} returned HTTP ${resp.status}`);
    if (Number(resp.headers.get('content-length') || 1) === 0) throw new Error(`${asset} is empty`);
    await resp.arrayBuffer();
  }
  return { routes: routes.length, entryScripts: js.length, entryStyles: css.length };
}
export async function tinyLocalSample(base, fetcher = fetch) {
  const u = localUrl(base);
  const results = [];
  // 30 serial GETs; tiny sample of static HTML server ONLY, not a real capacity test.
  for (let i=0;i<30;i++) {
    const start = performance.now();
    try {
      const r = await fetcher(u, { signal: AbortSignal.timeout(10000), headers:{'cache-control':'no-cache'} });
      await r.arrayBuffer();
      results.push({ ms: performance.now()-start, ok: r.status===200 });
    } catch { results.push({ ms: performance.now()-start, ok: false }); }
  }
  const ok = results.filter(r=>r.ok);
  return { total: results.length, success: ok.length, failures: results.length-ok.length,
    p50ms: percentile(ok.map(r=>r.ms),50), p95ms: percentile(ok.map(r=>r.ms),95),
    note:'Local static HTML only: does NOT measure database, chats, real users, or production scalability.' };
}
const direct = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) {
  try {
    const base = process.argv[2] ?? 'http://127.0.0.1:4182/';
    const results = await smoke(base);
    const sample = await tinyLocalSample(base);
    console.log(`LOCAL PREVIEW PASS: ${results.routes} app routes, ${results.entryScripts} entry script(s), ${results.entryStyles} CSS asset(s)`);
    console.log(`Static HTML 30 requests: ${sample.success}/30 OK | p50=${sample.p50ms}ms | p95=${sample.p95ms}ms`);
    if (sample.failures) process.exitCode=1;
    console.log('NOT A DATABASE OR PRODUCTION LOAD TEST');
  } catch (error) {
    console.error(`LOCAL PREVIEW FAIL: ${error.message}`);
    process.exitCode=1;
  }
}
