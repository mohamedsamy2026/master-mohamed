import imageCompression from 'browser-image-compression';
import {requireSupabase} from '../lib/supabaseClient';
export async function compressImage(file){if(!file.type.startsWith('image/'))throw new Error('يسمح بالصور فقط');if(file.size>15*1024*1024)throw new Error('الصورة كبيرة جداً');return imageCompression(file,{maxSizeMB:.3,maxWidthOrHeight:1600,fileType:'image/webp',useWebWorker:true});}
export async function uploadImage(file,folder='courses'){
 const optimized=await compressImage(file);const {data,error}=await requireSupabase().functions.invoke('cloudinary-sign',{body:{folder}});if(error)throw error;if(!data?.signature)throw new Error('رفع الصور غير مهيأ');
 const form=new FormData();form.set('file',optimized);for(const [key,val] of Object.entries(data.fields||{}))form.set(key,String(val));form.set('signature',data.signature);form.set('api_key',data.apiKey);
 const response=await fetch(`https://api.cloudinary.com/v1_1/${data.cloudName}/image/upload`,{method:'POST',body:form});if(!response.ok)throw new Error('تعذّر رفع الصورة');const result=await response.json();return {imageUrl:result.secure_url,imagePublicId:result.public_id};
}
export async function deleteImage(publicId){
 if(!publicId)return {ok:true};
 const {data,error}=await requireSupabase().functions.invoke('cloudinary-delete',{body:{publicId}});
 if(error)throw error;
 if(data?.error)throw Error(data.error);
 return data;
}
