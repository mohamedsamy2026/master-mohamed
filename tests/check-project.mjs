/** Dependency-free structural audit. This is not a substitute for build, SQL or integration tests. */
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {resolve,dirname,join,extname,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const failures=[];let inspected=0,imports=0;
const walk=p=>readdirSync(p,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(p,e.name)):[join(p,e.name)]);
for(const file of walk(join(root,'src')).filter(x=>/\.(js|jsx|ts|tsx)$/.test(x))){
 inspected++;
 const src=readFileSync(file,'utf8');
 const paths=[...src.matchAll(/(?:import|export)\s+(?:[^'"\n]*?\s+from\s+)?['"](\.[^'"]+)['"]/g)].map(m=>m[1]);
 for(const p of paths){imports++;
  const base=resolve(dirname(file),p);const choices=[base,...['.js','.jsx','.ts','.tsx','.json'].map(x=>base+x),join(base,'index.js'),join(base,'index.jsx')];
  if(!choices.some(existsSync))failures.push(`Missing import ${relative(root,file)} -> ${p}`);
 }
 if(/SUPABASE_SERVICE_ROLE_KEY|CLOUDINARY_API_SECRET|FIREBASE_PRIVATE_KEY|GOOGLE_REFRESH_TOKEN|TELEGRAM_BOT_TOKEN/.test(src))failures.push(`Server secret referenced in browser code: ${relative(root,file)}`);
}
const migrationDir=join(root,'supabase/migrations');
const migrations=readdirSync(migrationDir).filter(f=>f.endsWith('.sql')).sort();
if(migrations.length<11)failures.push('Expected 11 or more ordered migrations');
for(let i=1;i<migrations.length;i++)if(migrations[i].slice(0,14)<=migrations[i-1].slice(0,14))failures.push('Migrations out of order');
for(const f of ['firebase/firestore.rules','firebase/storage.rules','supabase/functions/chat-api/index.ts','supabase/functions/telegram-webhook/index.ts','supabase/functions/telegram-notify/index.ts','supabase/seed.sql','.env.example','.env.secrets.example','SETUP_GUIDE.md'])if(!existsSync(join(root,f)))failures.push('Missing required file '+f);
const env=readFileSync(join(root,'.env.example'),'utf8');if(!env.includes('VITE_SUPABASE_URL'))failures.push('Missing Supabase variable template');
console.log(`Checked ${inspected} source files, ${imports} relative imports, ${migrations.length} SQL migrations. Problems: ${failures.length}`);
for(const f of failures)console.error('ERROR:',f);
process.exitCode=failures.length?1:0;
