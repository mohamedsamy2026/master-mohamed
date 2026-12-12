import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  'src/App.jsx', 'src/lib/supabaseClient.js', 'src/services/authService.jsx',
  'supabase/config.toml', 'supabase/seed.sql', 'firebase.json',
  'firebase/firestore.rules', 'firebase/storage.rules',
  'supabase/functions/chat-api/index.ts',
  'supabase/functions/telegram-webhook/index.ts',
  'supabase/functions/telegram-notify/index.ts',
  'SETUP_GUIDE.md'
];
let failed = 0;
for (const file of required) {
  if (!fs.existsSync(path.join(base,file))) {console.error(`Missing: ${file}`); failed++;}
}
const migrations = fs.readdirSync(path.join(base,'supabase/migrations')).filter(x=>x.endsWith('.sql')).sort();
const versions = migrations.map(x=>x.split('_')[0]);
if (new Set(versions).size !== versions.length) {console.error('Duplicate migration version');failed++;}
for(const filename of fs.readdirSync(path.join(base,'supabase/functions'))){
  if(filename.startsWith('_'))continue;
  if(!fs.existsSync(path.join(base,'supabase/functions',filename,'index.ts'))){console.error(`Function missing index: ${filename}`);failed++;}
}
console.log(`Checked ${required.length} required files, ${migrations.length} migrations, and function entry points.`);
if(failed){console.error(`${failed} project structure problems found`);process.exitCode=1;}
else console.log('Structure check passed. This does NOT test database rules or external integrations.');
