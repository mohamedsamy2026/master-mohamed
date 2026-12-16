import { adminClient } from './auth.ts';
import { deleteBulkChatMessage, deleteBytes, delDoc, getBulkChatDocument, listBulkChatDocuments } from './firebase.ts';
import { telegram } from './telegram.ts';
import { logFailure } from './edgeSafety.mjs';

type Db = ReturnType<typeof adminClient>;
type Target = { path: string; createTime: string; storagePath?: string; chatId?: string; telegramHandled?: boolean };
type Plan = { targets: Target[]; cursor: string | null; lastPage: boolean };
const scope = /^(chats|telegram_ref)\/([0-9a-f-]{36})\/messages\/([0-9a-z-]+)$/i;

export async function stepBulkChatCleanup(db: Db, id: string) {
  const claim = await db.rpc('claim_chat_bulk_cleanup', { p_job: id });
  if (claim.error) throw claim.error;
  const job = claim.data?.[0];
  if (!job) {
    const status = await db.from('admin_bulk_cleanups').select('id,removed,warnings,finished_at')
      .eq('id', id).eq('kind', 'chat').maybeSingle();
    if (status.error || !status.data) throw status.error ?? new Error('chat cleanup unavailable');
    return { id, removed:status.data.removed, warnings:status.data.warnings, done:!!status.data.finished_at, progressed:false };
  }

  async function save(fields: Record<string, unknown>) {
    const update = await db.from('admin_bulk_cleanups').update(fields)
      .eq('id', id).eq('claim_token', job.claim_token).select('id').maybeSingle();
    if (update.error || !update.data) throw update.error ?? new Error('cleanup claim lost');
  }

  let removed = job.removed as number;
  let warnings = job.warnings as number;
  let progressed = false;
  try {
    let plan = job.chat_plan as Plan | null;
    if (!plan) {
      const page = await listBulkChatDocuments(job.chat_cursor);
      const cutoff = Date.parse(job.started_at);
      if (!Number.isFinite(cutoff)) throw Error('invalid chat cleanup cutoff');
      const targets = page.flatMap((doc: any): Target[] => {
        const path = doc.name.split('/documents/').at(-1);
        if (!scope.test(path)) return [];
        const createdAt = Date.parse(doc.createTime);
        if (!Number.isFinite(createdAt)) throw Error('chat document has no verified creation time');
        if (createdAt >= cutoff) return [];
        return [{ path, createTime:doc.createTime, storagePath:doc.storagePath, chatId:doc.chatId }];
      });
      plan = { targets, cursor:page.at(-1)?.name ?? job.chat_cursor, lastPage:page.length<12 };
      await save({ chat_plan:plan });
    }
    const deadline = performance.now()+12_000;
    for (const item of plan.targets) {
      if (performance.now()>=deadline) break;
      const [, collection, uid, message] = scope.exec(item.path)!;
      const document = await getBulkChatDocument(item.path);
      if (!document || document.createTime===item.createTime) {
        if (collection==='chats') {
          const queue = await db.from('chat_delivery_queue').delete()
            .eq('student_id',uid).eq('message_id',message).lt('created_at',job.started_at)
            .or(`claim_token.is.null,claimed_at.lt.${new Date(Date.now()-180_000).toISOString()}`).select('message_id');
          if (queue.error) throw queue.error;
          if (!queue.data?.length) {
            const queued = await db.from('chat_delivery_queue').select('message_id').eq('student_id',uid)
              .eq('message_id',message).lt('created_at',job.started_at).maybeSingle();
            if (queued.error) throw queued.error;
            if (queued.data) break; // Wait for the existing delivery lease.
          }
          if (document) await deleteBulkChatMessage(item.path, document.updateTime);
          // A lost acknowledgement can leave the attachment without its message.
          // The persisted plan retains the original path until cleanup completes.
          if (item.storagePath && !await getBulkChatDocument(item.path)) await deleteBytes(item.storagePath);
          removed++;
        } else if (document) {
          const chatId = item.chatId || Deno.env.get('TELEGRAM_ADMIN_CHAT_ID');
          const mapPath = `telegram_map/${message}`;
          const map = await getBulkChatDocument(mapPath);
          if (map && map.uid === uid && Date.parse(map.createTime)<Date.parse(job.started_at)) await delDoc(mapPath);
          if (!item.telegramHandled) {
            try { await telegram('deleteMessage', { chat_id:chatId, message_id:Number(message) }); }
            catch { warnings++; }
            plan = { ...plan, targets:[{ ...item, telegramHandled:true },...plan.targets.slice(1)] };
            await save({ chat_plan:plan, warnings });
          }
          await delDoc(item.path);
        }
      }
      plan = { ...plan, targets:plan.targets.slice(1) };
      await save({ chat_plan:plan, removed, warnings });
      progressed = true;
    }
    const complete = !plan.targets.length;
    const done = complete && plan.lastPage;
    await save({
      ...(complete ? { chat_plan:null, chat_cursor:plan.cursor } : {}),
      ...(done ? { finished_at:new Date().toISOString() } : {}),
      claim_token:null, lease_until:null,
    });
    return { id, removed, warnings, done, progressed:complete || progressed };
  } catch (error) {
    await save({ claim_token:null, lease_until:null }).catch(problem=>logFailure('chat_cleanup_release',problem));
    throw error;
  }
}
