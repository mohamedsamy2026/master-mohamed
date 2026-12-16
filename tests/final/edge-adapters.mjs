// Intentionally fake providers. No module in this file can make a network call.
const state = () => globalThis.finalEdgeFixture;

export function createClient(url,key) {
  if (url !== "http://127.0.0.1:59999" || key !== "discardable-fixture") throw Error("production adapter refused");
  return state().db;
}
export function safeUid(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw Error("invalid synthetic id");
  return id;
}
export async function getDoc(path) { return state().docs.get(path) ?? null; }
export async function putDoc(path,value) {
  if (state().failWriteDoc===path) throw Error("synthetic Firestore write unavailable");
  state().docs.set(path,{id:path.split("/").at(-1),...value});
}
export async function createDoc(path,value) {
  if (state().failChatWrite && path.startsWith("chats/")) throw Error("synthetic chat write unavailable");
  if (state().docs.has(path)) return null;
  await putDoc(path,{...value,sequence:++state().sequence});
  return getDoc(path);
}
export async function delDoc(path) {
  if (state().failDeleteDoc===path) throw Error("synthetic document deletion unavailable");
  state().docs.delete(path);
}
export async function getBulkChatDocument(path) { return getDoc(path); }
export async function deleteDocumentVersion(path, version) {
  if ((await getDoc(path))?.updateTime===version) await delDoc(path);
}
export async function listBulkChatDocuments(cursor) {
  return [...state().docs].filter(([path])=>path.includes("/messages/")).map(([path, doc])=>({
    ...doc,name:"fixture/documents/"+path,
  })).filter(doc=>cursor==null || doc.name>cursor).sort((a,b)=>a.name.localeCompare(b.name)).slice(0,12);
}
export async function deleteBulkChatMessage(path, updateTime) {
  assertVersion(await getDoc(path),updateTime);
  await delDoc(path);
}
function assertVersion(doc, version) {
  if (!doc || doc.updateTime!==version) throw Error("synthetic version mismatch");
}
export async function listDocs(path, pageSize=40) {
  const depth=path.split("/").length+1;
  const items=[...state().docs].filter(([key])=>key.startsWith(path+"/")&&key.split("/").length===depth).map(([,v])=>v);
  return {items:items.slice(0,pageSize),nextPageToken:items.length>pageSize?"fixture-page":""};
}
export async function recentMessages(uid,cursor,summary,keepChanges) {
  state().readOwners.push(uid);
  (state().chatReads ??= []).push({ uid, cursor, summary, keepChanges });
  const {items}=await listDocs(`chats/${uid}/messages`);
  return {messages:items.filter(row=>cursor==null||row.sequence>cursor),cursor:state().sequence,reset:cursor==null,hasMore:false};
}
export async function clearChat(uid) {
  if(state().failMedia===true || state().failMedia===uid) throw Error("synthetic provider unavailable");
  let removed=0;
  for(const path of state().docs.keys()) if(path.startsWith(`chats/${uid}/messages/`)){
    state().docs.delete(path);removed++;
  }
  return removed;
}
export async function studentTelegramDocuments(collection,uid) {
  return (await listDocs(collection)).items.filter(item=>item.uid===uid);
}
export async function removeStudentChatMetadata(uid) { state().docs.delete(`chats/${uid}`); }
export async function countChatMessages(uid) { return (await recentMessages(uid)).messages.length; }
export async function uploadBytes(path, bytes, contentType) {
  if (contentType !== "image/webp") throw Error("unexpected fixture attachment type");
  (state().uploads ??= []).push(path);
  (state().images ??= new Map()).set(path, Uint8Array.from(bytes));
}
export async function readBytes(path) {
  const image = state().images?.get(path);
  if (image) return image;
  if (state().syntheticImage) return state().syntheticImage;
  throw Error("no file in text fixture");
}
export async function deleteBytes(name) {
  if (state().failBulkMedia) throw Error("synthetic media deletion unavailable");
  (state().removedMedia ??= []).push(name);
}
export const decodeBase64 = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
export const encodeBase64 = bytes => Buffer.from(bytes).toString("base64");
export const RESET_DOCUMENT = "__reset";
