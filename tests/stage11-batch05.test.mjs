import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { clearChatImageCache, peekChatImage, rememberChatImage, loadChatImage } from '../src/lib/chatImageCache.js';
import { sameChatMessages } from '../src/utils/chatMessages.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative) => readFileSync(resolve(root, relative), 'utf8');

const sleep = (ms=0) => new Promise(resolve=>setTimeout(resolve,ms));

test('chat image requests deduplicate and successfully cached images are reused', async () => {
  clearChatImageCache();
  let calls = 0;
  const loader = async () => { calls++; await sleep(2); return 'data:image/webp;base64,AA=='; };
  const [a,b] = await Promise.all([loadChatImage('photo-a', loader),loadChatImage('photo-a',loader)]);
  assert.equal(a,b);
  assert.equal(calls,1);
  assert.equal(peekChatImage('photo-a'),a);
  await loadChatImage('photo-a',loader);
  assert.equal(calls,1);
  clearChatImageCache();
});

test('an image from an old account cannot repopulate chat cache after auth change', async () => {
  clearChatImageCache();
  let resolvePending;
  const pending = loadChatImage('old-photo', () => new Promise(resolve=>{resolvePending=resolve;}));
  await sleep();
  clearChatImageCache();
  resolvePending('data:image/webp;base64,OLD');
  assert.equal(await pending,null);
  assert.equal(peekChatImage('old-photo'),null);
});

test('chat image errors can retry and the cache is limited and memory only', async () => {
  clearChatImageCache();
  assert.equal(await loadChatImage('bad',async()=>{ throw Error('offline'); }),null);
  assert.equal(await loadChatImage('bad',async()=> 'data:image/webp;base64,OK'),'data:image/webp;base64,OK');
  for(let i=0;i<40;i++) rememberChatImage(`photo-${i}`,'data:image/webp;base64,AA');
  assert.equal(peekChatImage('photo-0'),null);
  assert.equal(peekChatImage('photo-39'),'data:image/webp;base64,AA');
  assert.equal(peekChatImage('bad'),null);
  clearChatImageCache();
});

test('message equality preserves React state only when visible contents are equal', () => {
  const base = [{id:'1',type:'text',text:'أهلا',createdAt:'3:00',senderRole:'student',hasImage:false,imageUrl:null}];
  assert.equal(sameChatMessages(base,base.map(x=>({...x}))),true);
  assert.equal(sameChatMessages(base,base.map(x=>({...x,text:'رد مختلف'}))),false);
  assert.equal(sameChatMessages(base,[...base,{...base[0],id:'2'}]),false);
});

test('image payloads load lazily on visibility and student auth changes clear media', () => {
  const chat=source('src/Components/Chat/ChatMessage.jsx');
  const svc=source('src/services/chatService.jsx');
  const auth=source('src/context/AuthContext.jsx');
  assert.match(chat,/IntersectionObserver/);
  assert.match(chat,/getChatImage\(message\.id, message\.revision\)/);
  assert.match(chat,/إعادة المحاولة/);
  const listBlock=svc.slice(svc.indexOf('export async function getMessages()'),svc.indexOf('function fileToBase64'));
  assert.doesNotMatch(listBlock,/await loadImage|await getChatImage|Promise\.all\(/);
  assert.match(auth,/if \(lastUserId\.current !== userId\)[\s\S]*?clearChatImageCache\(\)/);
  assert.match(svc,/clearChatImageCache\(\)/);
});

test('admin search uses one raw state, one debounced value and debounced fetch dependencies', () => {
  for (const file of ['MasterCourses.jsx', 'MasterBooks.jsx', 'MasterExams.jsx', 'MasterLessonAccess.jsx']) {
    const page = source(`src/Page/DashboardMaster/${file}`);
    assert.match(page, /const \[search, setSearch\] = useState\(""\);/, file);
    assert.match(page, /const debouncedSearch = useDebouncedValue\(search\);/, file);
    assert.equal((page.match(/const debouncedSearch\s*=/g) ?? []).length, 1, `${file}: one declaration`);
    assert.match(page, /search: debouncedSearch/, file);
    assert.match(page, /search=\{search\}/, file);
    const listLoader = page.slice(page.indexOf('getMaster', page.indexOf('useAsyncData(')));
    assert.match(listLoader, /\[debouncedSearch,/, `${file}: fetching must wait for debouncing`);
    assert.doesNotMatch(listLoader, /\[search,/, `${file}: do not refetch per keystroke`);
  }
});

test('settings does not scan every Firestore chat until delete confirmation', () => {
  const s=source('src/services/masterSettingsService.jsx');
  const loading=s.slice(s.indexOf('export async function getMasterSettings()'),s.indexOf('export async function saveMasterProfile'));
  assert.doesNotMatch(loading,/getChatMessageCount\(/);
  assert.doesNotMatch(loading,/getMasterStorageUsage\(/);
  assert.match(s,/getChatMessageCount\(/);
  assert.match(source('src/Page/DashboardMaster/MasterSettings.jsx'),/storageState = useAsyncData\(\(\) => getMasterStorageUsage\(\)/);
  assert.match(source('src/Page/DashboardMaster/MasterSettings.jsx'),/يُحسب عدد الرسائل عند طلب الحذف/);
});

test('exam result asset is optimized and thumbnail images are lazy', () => {
  assert.ok(statSync(resolve(root,'src/assets/Background/Result Exam.webp')).size < 100000);
  assert.match(source('src/Components/ExamResult.jsx'),/Result Exam\.webp/);
  for (const file of ['src/Components/Courses.jsx','src/Page/DashboardStudent/DashboardCourses.jsx','src/Page/DashboardMaster/MasterCourses.jsx','src/Page/DashboardMaster/MasterBooks.jsx']) {
    assert.match(source(file),/loading="lazy" decoding="async"/,file);
  }
});


test('student chat shares one poller with slower metadata refreshes when closed and pauses when hidden', () => {
  const chat = source('src/Components/Chat/useStudentChat.js');
  assert.match(chat, /closedDelay = idle >= 180_000 \? 60_000 : 30_000/);
  assert.match(chat, /openDelay = idle >= 180_000 \? 20_000 : idle >= 60_000 \? 10_000 : 3000/);
  assert.match(chat, /failures \? Math\.min\(60_000, 10_000/);
  assert.match(chat, /controller\.signal\.aborted \|\| running \|\| document\.visibilityState !== 'visible'/);
  assert.match(chat, /!display && \(view !== 'latest' \|\| Boolean\(scan\)\)/);
  assert.match(chat, /clearTimeout\(timer\)/);
  assert.match(chat, /controller\.abort\(\)/);
  assert.match(chat, /window\.removeEventListener\('focus', onVisible\)/);
  assert.doesNotMatch(chat, /setInterval\(/);
});

test('storage settings report unavailable data without substituting numeric estimates', () => {
  const settings = source('src/Page/DashboardMaster/MasterSettings.jsx');
  assert.match(settings, /providers\.map\(\(item\)/);
  assert.match(settings, /storageState\.loading \|\| storageState\.error/);
  assert.match(settings, /item\.usedBytes == null \? "الاستخدام غير متاح"/);
  assert.match(settings, /item\.firestoreError/);
});
