/** Dependency-free packaging and safety preflight. Does not connect to external services. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const exists = p => fs.existsSync(path.join(root,p));
let failed=0;
function check(label,ok){console.log(`${ok?'PASS':'FAIL'} ${label}`);if(!ok)failed++;}
const mustHave=[
 'src/App.jsx','src/services/authService.jsx','src/services/chatService.jsx',
 'src/services/masterSettingsService.jsx','supabase/seed.sql','supabase/seed_demo.sql',
 'supabase/functions/chat-api/index.ts','supabase/functions/telegram-webhook/index.ts',
 'supabase/functions/telegram-notify/index.ts','supabase/functions/delete-student/index.ts',
 'firebase/firestore.rules','firebase/storage.rules','.env.example',
 '.env.secrets.example','SETUP_GUIDE.md','IMPLEMENTATION_STATUS.md'
];
for (const f of mustHave) check(`required ${f}`,exists(f));
const migrations=fs.readdirSync(path.join(root,'supabase/migrations')).filter(f=>f.endsWith('.sql')).sort();
check('migration numbering has no duplicates',new Set(migrations.map(f=>f.split('_')[0])).size===migrations.length);
check('at least 10 numbered SQL migrations',migrations.length>=10 && migrations.every(f=>/^\d{12}_/.test(f)));
const sql=migrations.map(f=>read(`supabase/migrations/${f}`)).join('\n');
check('RLS enabled by migrations',/enable row level security/i.test(sql));
check('historical result retention handled',/exam_result_archive|result_snapshot|exam_attempts/i.test(sql)&&/on delete set null|archive/i.test(sql));
check('server-side subscription request',/create_subscription_request/i.test(sql));
check('server-side exam submission',/submit_exam/i.test(sql));
check('server-side essay grading',/grade_essays|save_essay_marks/i.test(sql));
check('separate Firebase/Telegram implementation',read('supabase/functions/chat-api/index.ts').includes('recentMessages')&&read('supabase/functions/telegram-webhook/index.ts').includes('telegram_selected'));
const gitignore=read('.gitignore');
check('secrets ignored by git', ['.env.local','.env.admin','.env.secrets'].every(x=>gitignore.includes(x)));
const forbidden=['SUPABASE_SERVICE_ROLE_KEY','CLOUDINARY_API_SECRET','TELEGRAM_BOT_TOKEN','FIREBASE_PRIVATE_KEY'];
const frontend=[];
function collect(d){for(const e of fs.readdirSync(path.join(root,d),{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())collect(p);else if(/\.(jsx?|tsx?)$/.test(e.name))frontend.push(p);}}
collect('src');
const leaked=frontend.filter(p=>forbidden.some(s=>read(p).includes(s)));
check('no server-only environment key names in frontend source',leaked.length===0);
console.log(`\nPreflight checks: ${failed===0?'PASS':'FAIL'} (${mustHave.length+10} checks; ${migrations.length} SQL migrations).`);
console.log('NOT TESTED by this script: npm build, SQL migrations on Supabase, Firebase, Telegram, Cloudinary, security integration and load.');
process.exitCode=failed?1:0;
