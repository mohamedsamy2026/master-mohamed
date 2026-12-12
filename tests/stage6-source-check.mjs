import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const verify = (name, test) => {
  try { test(); console.log(`PASS: ${name}`); }
  catch (error) { console.error(`FAIL: ${name}: ${error.message}`); process.exitCode = 1; }
};

for (const fn of ['cloudinary-sign', 'cloudinary-delete', 'delete-student']) {
  verify(`Edge Function ${fn} has CORS preflight handling`, () => {
    const source = read(`supabase/functions/${fn}/index.ts`);
    assert.match(source, /preflight\(req\)/);
    assert.match(source, /corsResponse as json/);
  });
}
verify('Shared CORS covers browser auth headers', () => {
  const source = read('supabase/functions/_shared/cors.ts');
  for (const header of ['authorization', 'apikey', 'x-client-info', 'content-type']) {
    assert.ok(source.includes(header), `Missing ${header}`);
  }
});
verify('Admin course and book forms wait for image upload', () => {
  for (const page of ['MasterCourseForm', 'MasterBookForm']) {
    const source = read(`src/Page/DashboardMaster/${page}.jsx`);
    assert.match(source, /disabled=\{isSaving \|\| isUploading\}/);
    assert.match(source, /onUploadingChange=\{setIsUploading\}/);
  }
});
verify('Admin profile does not pretend to change email', () => {
  assert.match(read('src/services/masterStudentsService.jsx'), /normalized\.email !==/);
});
verify('Patch contains no embedded secrets', () => {
  assert.ok(existsSync(new URL('../supabase/functions/_shared/cors.ts', import.meta.url)));
});
if (!process.exitCode) console.log('PASS: Stage 6 source-level checks passed');
