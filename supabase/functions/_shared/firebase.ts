/** Server-only Firebase REST bridge. Do not expose service-account credentials to the browser. */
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
 const resp=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body});const data=await resp.json();if(!resp.ok)throw Error(`Firebase OAuth: ${data.error||resp.status}`);return data.access_token as string;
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
const decode=(v:any):any=>v?.stringValue??(v?.integerValue!==undefined?Number(v.integerValue):undefined)??v?.doubleValue??v?.booleanValue??(v?.nullValue===null?null:undefined)??(v?.mapValue?Object.fromEntries(Object.entries(v.mapValue.fields||{}).map(([k,x])=>[k,decode(x)])):undefined)??(v?.arrayValue?(v.arrayValue.values||[]).map(decode):undefined);
type FirestoreDocument={id:string;[key:string]:any};
const parse=(d:any):FirestoreDocument=>({...Object.fromEntries(Object.entries(d.fields||{}).map(([k,v])=>[k,decode(v)])),id:String(d.name?.split('/').pop()||'')});
async function request(path:string,method='GET',data?:Record<string,unknown>){const token=await serviceToken();const res=await fetch(`${root()}/${path}`,{method,headers:{Authorization:`Bearer ${token}`,...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});if(!res.ok){const err=await res.text();throw Error(`Firebase ${res.status}: ${err.slice(0,400)}`);}return res.status===204?null:res.json();}
export async function getDoc(path:string):Promise<FirestoreDocument|null>{try{return parse(await request(path));}catch(e){if(String(e).includes('Firebase 404'))return null;throw e;}}
export async function putDoc(path:string,value:Record<string,unknown>){return parse(await request(path,'PATCH',{fields:fields(value)}));}
/** Create-only Firestore write; a retry never replaces an existing chat message. */
export async function createDoc(path:string,value:Record<string,unknown>){
 const pieces=path.split('/');const documentId=pieces.pop();
 if(!documentId||!pieces.length)throw Error('Invalid Firestore document path');
 const u=new URL(`${root()}/${pieces.join('/')}`);u.searchParams.set('documentId',documentId);
 const token=await serviceToken();
 const res=await fetch(u,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({fields:fields(value)})});
 if(res.status===409)return null;
 if(!res.ok)throw Error(`Firebase create ${res.status}: ${(await res.text()).slice(0,200)}`);
 return parse(await res.json());
}
export async function delDoc(path:string){await request(path,'DELETE');}
export async function recentMessages(uid:string,limit=50):Promise<FirestoreDocument[]>{
 safeUid(uid);
 const token=await serviceToken();
 const response=await fetch(`${root()}/chats/${uid}:runQuery`,{
  method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
  body:JSON.stringify({structuredQuery:{from:[{collectionId:'messages'}],
    orderBy:[{field:{fieldPath:'createdAt'},direction:'DESCENDING'}],
    limit:Math.min(100,Math.max(1,limit))}})
 });
 if(!response.ok)throw Error(`Firestore query ${response.status}: ${(await response.text()).slice(0,200)}`);
 const rows=await response.json();
 return rows.filter((x:any)=>x.document).map((x:any)=>parse(x.document)).reverse();
}
export async function listDocs(path:string,pageSize=40,pageToken=''):Promise<{items:FirestoreDocument[];nextPageToken:string}>{const q=new URLSearchParams({pageSize:String(Math.min(100,Math.max(1,pageSize)))});if(pageToken)q.set('pageToken',pageToken);let result;try{result=await request(`${path}?${q}`);}catch(e){if(String(e).includes('Firebase 404'))return {items:[],nextPageToken:''};throw e;}return {items:(result.documents||[]).map(parse),nextPageToken:result.nextPageToken||''};}
const bucket=()=>{const x=Deno.env.get('FIREBASE_STORAGE_BUCKET');if(!x)throw Error('FIREBASE_STORAGE_BUCKET missing');return x;};
export async function uploadBytes(name:string,data:Uint8Array,contentType:string){const token=await serviceToken();const url=`https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket())}/o?uploadType=media&name=${encodeURIComponent(name)}`;const res=await fetch(url,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':contentType},body:data});if(!res.ok)throw Error(`Storage upload ${res.status}: ${(await res.text()).slice(0,200)}`);return name;}
export async function readBytes(name:string){const token=await serviceToken();const res=await fetch(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket())}/o/${encodeURIComponent(name)}?alt=media`,{headers:{Authorization:`Bearer ${token}`}});if(!res.ok)throw Error(`Storage read ${res.status}`);return new Uint8Array(await res.arrayBuffer());}
export async function deleteBytes(name:string){const token=await serviceToken();const res=await fetch(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket())}/o/${encodeURIComponent(name)}`,{method:'DELETE',headers:{Authorization:`Bearer ${token}`}});if(!res.ok&&res.status!==404)throw Error(`Storage delete ${res.status}`);}
export function decodeBase64(str:string){return Uint8Array.from(atob(str),c=>c.charCodeAt(0));}
export function encodeBase64(arr:Uint8Array){let s='';for(let i=0;i<arr.length;i+=8192)s+=String.fromCharCode(...arr.subarray(i,i+8192));return btoa(s);}
export function safeUid(uid:string){if(!/^[a-f0-9-]{36}$/i.test(uid))throw Error('Invalid student identity');return uid;}
export async function clearChat(uid:string){safeUid(uid);let removed=0;for(;;){const {items}=await listDocs(`chats/${uid}/messages`,100);if(!items.length)break;for(const m of items){if(m.storagePath)await deleteBytes(String(m.storagePath));await delDoc(`chats/${uid}/messages/${m.id}`);removed++;}if(items.length<100)break;}await delDoc(`chats/${uid}`).catch(()=>{});return removed;}
