import {requireAdmin} from '../_shared/auth.ts';
import { browserHandler,corsResponse as json, preflight} from '../_shared/cors.ts';
import { publicImageId, retireCatalogImage } from '../_shared/catalogMedia.ts';
import { readLimitedJsonObject, RequestBodyError } from '../_shared/limitedJson.mjs';
import { edgeGate, logFailure } from '../_shared/edgeSafety.mjs';
Deno.serve(browserHandler(async req=>{
 const options=preflight(req);if(options)return options;
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 try {
  const {db,user}=await requireAdmin(req);
  const {publicId}=await readLimitedJsonObject(req,2048);
  if(typeof publicId!=='string'||!publicImageId.test(publicId))return json({error:'Invalid image ID'},400);
  const gate=await edgeGate(db,user.id,'media-delete');
  if(gate.status!==200)return json({error:'Image request limited'},gate.status);
  return json({result:await retireCatalogImage(db,publicId)});
 } catch(error) {
  if(error instanceof RequestBodyError)return json({error:error.message},error.status);
  logFailure('catalog_media_delete',error);
  return json({error:'تعذّر تنفيذ عملية الصورة. حاول مرة أخرى.'},503);
 }
}));
