/** Server-only Firebase REST bridge. Do not expose service-account credentials to the browser. */
import { deleteBytes } from './cloudinaryChat.ts';
import { messagePage, messageQuery, RESET_DOCUMENT } from './chatSync.mjs';
export { uploadBytes, readBytes, deleteBytes } from './cloudinaryChat.ts';

const te = new TextEncoder();
const b64url = (bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function decodePem(pem:string){const raw=atob(pem.replace(/-----[^-]+-----/g,'').replace(/\s/g,''));return Uint8Array.from(raw,c=>c.charCodeAt(0));}
let tokenCache:{value:string;expires:number}|null=null;
let pendingToken:Promise<string>|null=null;
async function mintToken(){
 const email=Deno.env.get('FIREBASE_CLIENT_EMAIL');const key=Deno.env.get('FIREBASE_PRIVATE_KEY')?.replace(/\\n/g,'\n');
 if(!email||!key)throw Error('Firebase service account missing');
 const now=Math.floor(Date.now()/1000);
 const header=b64url(te.encode(JSON.stringify({alg:'RS256',typ:'JWT'})));
 const claim=b64url(te.encode(JSON.stringify({iss:email,sub:email,aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600,scope:'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/devstorage.read_write https://www.googleapis.com/auth/monitoring.read'})));
 const pk=await crypto.subtle.importKey('pkcs8',decodePem(key),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
 const signature=b64url(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pk,te.encode(`${header}.${claim}`))));
 const body=new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:`${header}.${claim}.${signature}`});
 const resp=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body,signal:AbortSignal.timeout(10_000)});const data=await resp.json();if(!resp.ok)throw Error(`Firebase OAuth: ${resp.status}`);return data.access_token as string;
}
export async function serviceToken(){
 if(tokenCache&&Date.now()<tokenCache.expires)return tokenCache.value;
 if(!pendingToken)pendingToken=mintToken().then(value=>{tokenCache={value,expires:Date.now()+50*60*1000};return value;}).finally(()=>{pendingToken=null;});
 return pendingToken;
}
const project=()=>{const x=Deno.env.get('FIREBASE_PROJECT_ID');if(!x)throw Error('FIREBASE_PROJECT_ID missing');return x;};
const root=()=>`https://firestore.googleapis.com/v1/projects/${project()}/databases/(default)/documents`;
const encode=(v:unknown):Record<string,unknown>=>{
 if(v===null||v===undefined)return {nullValue:null};if(typeof v==='string')return {stringValue:v};if(typeof v==='number')return Number.isInteger(v)?{integerValue:String(v)}:{doubleValue:v};if(typeof v==='boolean')return {booleanValue:v};if(Array.isArray(v))return {arrayValue:{values:v.map(encode)}};return {mapValue:{fields:fields(v as Record<string,unknown>)}};
};
const fields=(v:Record<string,unknown>)=>Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]));
function decode(value: any): any {
 if (!value || value.nullValue === null) return null;
 if (value.integerValue !== undefined) return Number(value.integerValue);
 if (value.mapValue) return Object.fromEntries(Object.entries(value.mapValue.fields || {}).map(([k,v])=>[k,decode(v)]));
 if (value.arrayValue) return (value.arrayValue.values || []).map(decode);
 return value.stringValue ?? value.doubleValue ?? value.booleanValue ?? value.timestampValue;
}
type FirestoreDocument={id:string;[key:string]:any};
const parse=(d:any):FirestoreDocument=>({...Object.fromEntries(Object.entries(d.fields||{}).map(([k,v])=>[k,decode(v)])),id:String(d.name?.split('/').pop()||'')});
const cleanupDocument = (doc: any) => ({
  ...parse(doc), name: String(doc.name), createTime: String(doc.createTime), updateTime: String(doc.updateTime),
});
class FirestoreRequestError extends Error {
  constructor(public readonly status: number) { super(`Firestore HTTP ${status}`); }
}
async function request(path:string,method='GET',data?:Record<string,unknown>){
 const token=await serviceToken();
 const res=await fetch(`${root()}/${path}`,{method,headers:{Authorization:`Bearer ${token}`,...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(12_000)});
 if(!res.ok)throw new FirestoreRequestError(res.status);
 return res.status===204?null:res.json();
}
function missingDocument(error: unknown) { return error instanceof FirestoreRequestError && error.status === 404; }
export async function getDoc(path:string):Promise<FirestoreDocument|null>{try{return parse(await request(path));}catch(e){if(missingDocument(e))return null;throw e;}}
const messagePathPattern = /^chats\/[^/]+\/messages\/[^/]+$/;
export async function putDoc(path:string,value:Record<string,unknown>){
 if (messagePathPattern.test(path)) return writeSyncedMessage(path, value, true);
 return parse(await request(path,'PATCH',{fields:fields(value)}));
}
/** Create-only Firestore write; a retry never replaces an existing chat message. */
export async function createDoc(path:string,value:Record<string,unknown>){
 if (messagePathPattern.test(path)) return writeSyncedMessage(path, value);
 const pieces=path.split('/');const documentId=pieces.pop();
 if(!documentId||!pieces.length)throw Error('Invalid Firestore document path');
 const u=new URL(`${root()}/${pieces.join('/')}`);u.searchParams.set('documentId',documentId);
 const token=await serviceToken();
 const res=await fetch(u,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({fields:fields(value)}),signal:AbortSignal.timeout(12_000)});
 if(res.status===409)return null;
 if(!res.ok)throw Error(`Firebase create ${res.status}`);
 return parse(await res.json());
}
export async function delDoc(path:string){
  if (messagePathPattern.test(path)) {
    await removeChatDocuments(path.slice(0, path.lastIndexOf('/')), [path]);
  } else {
    try { await request(path,'DELETE'); }
    catch (error) { if (!missingDocument(error)) throw error; }
  }
}

type ChatPage = { reset: boolean; resetAt?: number; cursor: number; messages: FirestoreDocument[]; hasMore: boolean };

function documentName(path: string) {
  return new URL(root()).pathname.replace(/^\/v1\//, '') + '/' + path;
}

function cursorPath(collection: string) {
  return collection.slice(0, -'/messages'.length) + '/sync/cursor';
}

async function chatPosition(collection: string) {
  try {
    const doc = await request(cursorPath(collection));
    const sequence = Number(doc.fields?.sequence?.integerValue);
    if (!Number.isSafeInteger(sequence) || sequence < 1 || typeof doc.updateTime !== 'string') {
      throw Error('Invalid chat cursor document');
    }
    return { sequence, precondition: { updateTime: doc.updateTime } };
  } catch (error) {
    if (!missingDocument(error)) throw error;
    return { sequence: 0, precondition: { exists: false } };
  }
}

// A compare-and-swap on one cursor per conversation allocates a strictly
// increasing number in the same Firestore commit as the change itself.
async function commitChatChange(
  collection: string, build: (sequence: number) => Record<string, unknown>[], createPath?: string,
) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { sequence, precondition } = await chatPosition(collection);
    const next = sequence + 1;
    const token = await serviceToken();
    const response = await fetch(`${root()}:commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: [
        { update: { name: documentName(cursorPath(collection)), fields: fields({ sequence: next }) },
          currentDocument: precondition },
        ...build(next),
      ] }),
      signal: AbortSignal.timeout(12_000),
    });
    if (response.ok) return next;
    const body = await response.json().catch(() => null);
    const status = body?.error?.status;
    if (!['ALREADY_EXISTS', 'FAILED_PRECONDITION', 'ABORTED'].includes(status)) {
      throw Error(`Firestore chat commit ${response.status}`);
    }
    if (createPath && await getDoc(createPath)) return null;
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1) + Math.random() * 25));
  }
  throw Error('Firestore chat cursor contention');
}

async function writeSyncedMessage(path: string, value: Record<string, unknown>, updateExisting = false) {
  const collection = path.slice(0, path.lastIndexOf('/'));
  const sequence = await commitChatChange(collection, sequence => [{
    update: { name: documentName(path), fields: fields({ ...value, sequence }) },
    currentDocument: { exists: updateExisting },
  }], updateExisting ? undefined : path);
  return sequence === null ? null : { ...value, id: path.slice(path.lastIndexOf('/') + 1), sequence };
}

async function removeChatDocuments(collection: string, paths: string[]) {
  await commitChatChange(collection, sequence => [
    ...paths.map(path => ({ delete: documentName(path) })),
    { update: { name: documentName(`${collection}/${RESET_DOCUMENT}`), fields: fields({ sequence }) } },
  ]);
}

export async function recentMessages(uid: string, cursor?: number | null, summary = false, keepChanges = false): Promise<ChatPage> {
  safeUid(uid);
  const collection = `chats/${uid}/messages`;
  // Read the sequence before the snapshot. Concurrent writes can then appear
  // twice, and the browser keeps the newest revision of each message.
  const start = cursor == null ? (await chatPosition(collection)).sequence : null;
  const token = await serviceToken();
  const response = await fetch(`${root()}/chats/${uid}:runQuery`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: messageQuery(cursor, summary) }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw Error(`Firestore message query ${response.status}`);
  const page = messagePage(await response.json(), cursor, start, parse, keepChanges);
  if (!('cursor' in page) || page.cursor == null) return recentMessages(uid);
  return { ...page, cursor: page.cursor, messages: page.messages ?? [], hasMore: page.hasMore ?? false };
}
export async function listDocs(path:string,pageSize=40,pageToken=''):Promise<{items:FirestoreDocument[];nextPageToken:string}>{const q=new URLSearchParams({pageSize:String(Math.min(100,Math.max(1,pageSize)))});if(pageToken)q.set('pageToken',pageToken);let result;try{result=await request(`${path}?${q}`);}catch(e){if(missingDocument(e))return {items:[],nextPageToken:''};throw e;}return {items:(result.documents||[]).map(parse),nextPageToken:result.nextPageToken||''};}
export function decodeBase64(str:string){return Uint8Array.from(atob(str),c=>c.charCodeAt(0));}
export function encodeBase64(arr:Uint8Array){let s='';for(let i=0;i<arr.length;i+=8192)s+=String.fromCharCode(...arr.subarray(i,i+8192));return btoa(s);}
export function safeUid(uid:string){if(!/^[a-f0-9-]{36}$/i.test(uid))throw Error('Invalid student identity');return uid;}
export async function clearChat(uid: string, maxDocuments = Infinity) {
  safeUid(uid);
  const collection = `chats/${uid}/messages`;
  let removed = 0;
  for (;;) {
    const page = await listDocs(collection, Math.min(100, maxDocuments + 1));
    const batch = page.items.filter(message => message.id !== RESET_DOCUMENT).slice(0, maxDocuments);
    if (!batch.length) break;
    const removedPaths = [];
    try {
      for (const message of batch) {
        if (message.storagePath) await deleteBytes(String(message.storagePath));
        removedPaths.push(`${collection}/${message.id}`);
      }
    } finally {
      if (removedPaths.length) await removeChatDocuments(collection, removedPaths);
    }
    removed += removedPaths.length;
    if (Number.isFinite(maxDocuments)) return removed;
    if (!page.nextPageToken) break;
  }
  await delDoc(`chats/${uid}`).catch(() => {});
  return removed;
}

export async function studentTelegramDocuments(collection: 'telegram_pending' | 'telegram_processed', uid: string) {
  const token = await serviceToken();
  const response = await fetch(`${root()}:runQuery`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(12_000),
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: collection }],
      where: { fieldFilter: { field: { fieldPath: 'uid' }, op: 'EQUAL', value: { stringValue: safeUid(uid) } } },
      limit: 4,
    } }),
  });
  if (!response.ok) throw new FirestoreRequestError(response.status);
  const data = await response.json();
  return data.filter((row: { document?: unknown }) => row.document).map((row: { document: unknown }) => parse(row.document));
}

export async function countChatMessages(uid:string) {
  const token = await serviceToken();
  const response = await fetch(`${root()}/chats/${safeUid(uid)}:runAggregationQuery`, {
    method:'POST',
    headers:{ Authorization:`Bearer ${token}`,'Content-Type':'application/json' },
    signal:AbortSignal.timeout(10000),
    body:JSON.stringify({structuredAggregationQuery:{
      structuredQuery:{from:[{collectionId:'messages'}],orderBy:[{field:{fieldPath:'createdAt'}}]},
      aggregations:[{alias:'total',count:{}}],
    }}),
  });
  if (!response.ok) throw new FirestoreRequestError(response.status);
  const rows=await response.json();
  const value=Number(rows.find((row: any)=>row.result?.aggregateFields?.total)?.result.aggregateFields.total.integerValue);
  if (!Number.isSafeInteger(value)||value<0) throw Error('chat count unavailable');
  return value;
}

export async function listBulkChatDocuments(cursor: string | null) {
  const structuredQuery = {
    from: [{ collectionId: 'messages', allDescendants: true }],
    orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
    select: { fields: [{ fieldPath: 'storagePath' }, { fieldPath: 'chatId' }] },
    limit: 12,
    ...(cursor ? { startAt: { values: [{ referenceValue: cursor }], before: false } } : {}),
  };
  const token = await serviceToken();
  const res = await fetch(`${root()}:runQuery`, {
    method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({ structuredQuery }), signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new FirestoreRequestError(res.status);
  const rows = await res.json();
  return rows.filter((row: any) => row.document).map((row: any) => cleanupDocument(row.document));
}

export async function getBulkChatDocument(path: string) {
  try { return cleanupDocument(await request(path)); }
  catch (error) { if (missingDocument(error)) return null; throw error; }
}

export async function deleteDocumentVersion(path: string, updateTime: string) {
  try { await request(`${path}?currentDocument.updateTime=${encodeURIComponent(updateTime)}`,'DELETE'); }
  catch (error) {
    if (missingDocument(error)) return;
    if (error instanceof FirestoreRequestError && (error.status===409 || error.status===412)) {
      const current = await getBulkChatDocument(path);
      if (!current || current.updateTime!==updateTime) return;
    }
    throw error;
  }
}

export async function deleteBulkChatMessage(path: string, updateTime: string) {
  const collection = path.slice(0, path.lastIndexOf('/'));
  await commitChatChange(collection, sequence => [
    { delete: documentName(path), currentDocument: { updateTime } },
    { update: { name: documentName(`${collection}/${RESET_DOCUMENT}`), fields: fields({ sequence }) } },
  ]);
}

export async function removeStudentChatMetadata(uid: string) {
  const path = `chats/${safeUid(uid)}`;
  for (const entry of [`${path}/messages/${RESET_DOCUMENT}`, `${path}/sync/cursor`, path]) {
    try { await request(entry,'DELETE'); }
    catch (error) { if (!missingDocument(error)) throw error; }
  }
}
