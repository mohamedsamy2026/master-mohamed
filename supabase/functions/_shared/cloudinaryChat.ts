/**
 * Private chat attachments stored in Cloudinary, accessed only from Edge Functions.
 * The browser never receives a Cloudinary URL or Cloudinary credentials.
 *
 * Firestore continues to store opaque storagePath values such as
 * chats/<student-uuid>/<message-uuid>.webp. This module deliberately preserves
 * the existing uploadBytes/readBytes/deleteBytes interface.
 */
import { readLimitedBytes } from './limitedJson.mjs';

const MAX_BYTES = 500_000;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const CHAT_FILE = new RegExp(`^chats/(${UUID})/(${UUID})\\.(webp|jpg)$`, 'i');
const PREFIX = 'alghazi/chat-private';

function credentials() {
  const cloud = Deno.env.get('CLOUDINARY_CLOUD_NAME');
  const apiKey = Deno.env.get('CLOUDINARY_API_KEY');
  const apiSecret = Deno.env.get('CLOUDINARY_API_SECRET');
  if (!cloud || !apiKey || !apiSecret || !/^[\w-]+$/.test(cloud)) {
    throw Error('Cloudinary chat storage is not configured');
  }
  return { cloud, apiKey, apiSecret };
}

function attachment(name: string) {
  const match = CHAT_FILE.exec(name);
  if (!match) throw Error('Invalid chat image path');
  const ext = match[3].toLowerCase();
  return {
    publicId: `${PREFIX}/chats/${match[1].toLowerCase()}/${match[2].toLowerCase()}`,
    ext,
    mime: ext === 'webp' ? 'image/webp' : 'image/jpeg',
  };
}

function validImage(data: Uint8Array, ext: string) {
  if (data.length === 0 || data.length > MAX_BYTES) return false;
  if (ext === 'jpg') return data.length > 4 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  return data.length > 12 &&
    String.fromCharCode(...data.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...data.subarray(8, 12)) === 'WEBP';
}

function signedData(fields: Record<string, string | number | boolean>) {
  return Object.entries(fields)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}

async function sign(fields: Record<string, string | number | boolean>, secret: string) {
  const payload = new TextEncoder().encode(signedData(fields) + secret);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', payload));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function authHeader(apiKey: string, apiSecret: string) {
  return `Basic ${btoa(`${apiKey}:${apiSecret}`)}`;
}

/** Upload the original bytes as an authenticated image (not a public /image/upload asset). */
export async function uploadBytes(name: string, data: Uint8Array, contentType: string) {
  const { publicId, ext, mime } = attachment(name);
  if (contentType !== mime || !validImage(data, ext)) throw Error('Invalid chat image');
  const { cloud, apiKey, apiSecret } = credentials();
  const body = new FormData();
  body.set('public_id', publicId);
  body.set('type', 'authenticated');
  body.set('overwrite', 'false');
  body.set('file', new Blob([Uint8Array.from(data)], { type: mime }), `message.${ext}`);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, {
    method: 'POST',
    headers: { Authorization: authHeader(apiKey, apiSecret) },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    // An earlier request can upload successfully but time out before Firestore
    // confirms its save. An identical retry is safe; different bytes may not
    // replace an existing attachment with the same message ID.
    if ([400, 409].includes(response.status)) {
      const problem = await response.json().catch(() => null);
      if (/already exists/i.test(String(problem?.error?.message || ''))) {
        const previous = await readBytes(name).catch(() => null);
        if (previous && previous.length === data.length &&
            previous.every((byte, index) => byte === data[index])) return name;
      }
    }
    throw Error(`Cloudinary private image upload failed (${response.status})`);
  }
  const saved = await response.json();
  if (saved.public_id !== publicId || saved.type !== 'authenticated' || saved.format !== ext) {
    // Fail closed: do not save a Firestore image reference if Cloudinary used public delivery.
    throw Error('Cloudinary did not confirm authenticated chat image storage');
  }
  return name;
}

/**
 * Generate a 60-second signed private-download API URL on the server, use it
 * immediately, and return bytes only. Do not send this URL to clients or logs.
 */
export async function readBytes(name: string) {
  const { publicId, ext } = attachment(name);
  const { cloud, apiKey, apiSecret } = credentials();
  const timestamp = Math.floor(Date.now() / 1000);
  const fields = {
    public_id: publicId,
    format: ext,
    type: 'authenticated',
    timestamp,
    expires_at: timestamp + 60,
  };
  const signature = await sign(fields, apiSecret);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) params.set(key, String(value));
  params.set('api_key', apiKey);
  params.set('signature', signature);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/download?${params}`, {
    signal: AbortSignal.timeout(12_000),
    headers: { 'Cache-Control': 'no-store' },
  });
  if (!response.ok) throw Error(`Cloudinary private image download failed (${response.status})`);
  const length = Number(response.headers.get('content-length') || 0);
  if (length > MAX_BYTES) {
    await response.body?.cancel();
    throw Error('Chat attachment exceeds maximum size');
  }
  const data = await readLimitedBytes(response,MAX_BYTES);
  if (!validImage(data, ext)) throw Error('Invalid or oversized Cloudinary chat image');
  return data;
}

/** Delete the original authenticated image and invalidate cached versions. */
export async function deleteBytes(name: string) {
  const { publicId } = attachment(name);
  const { cloud, apiKey, apiSecret } = credentials();
  const body = new URLSearchParams({
    public_id: publicId,
    type: 'authenticated',
    invalidate: 'true',
  });
  const response = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/destroy`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(apiKey, apiSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw Error(`Cloudinary private image deletion failed (${response.status})`);
  const result = await response.json();
  if (result.result !== 'ok' && result.result !== 'not found') {
    throw Error('Cloudinary private image deletion was not confirmed');
  }
}

