const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be", "www.youtube-nocookie.com", "youtube-nocookie.com"]);
const DRIVE_HOSTS = new Set(["drive.google.com", "www.drive.google.com"]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,200}$/;

function parseHttpsUrl(input) {
  if (typeof input !== "string" || !input.trim()) return null;
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    return url;
  } catch {
    return null;
  }
}

export function getYouTubeVideoId(input) {
  const url = parseHttpsUrl(input);
  if (!url || !YOUTUBE_HOSTS.has(url.hostname)) return null;
  let id;
  if (url.hostname === "youtu.be" || url.hostname === "www.youtu.be") {
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length !== 1) return null;
    id = segments[0];
  } else if (url.pathname === "/watch") {
    id = url.searchParams.get("v");
  } else {
    const match = url.pathname.match(/^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})\/?$/);
    id = match?.[1] ?? null;
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

export function normalizeYouTubeUrl(input) {
  if (!String(input ?? "").trim()) return "";
  const id = getYouTubeVideoId(input);
  if (!id) throw new Error("ضع رابط فيديو YouTube صحيحًا يبدأ بـ https://");
  return `https://www.youtube.com/watch?v=${id}`;
}

export function getGoogleDriveFileId(input) {
  const url = parseHttpsUrl(input);
  if (!url || !DRIVE_HOSTS.has(url.hostname)) return null;
  const match = url.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]+)(?:\/(?:view|preview|edit))?\/?$/);
  const id = match?.[1] ?? (["/open", "/uc"].includes(url.pathname) ? url.searchParams.get("id") : null);
  return id && DRIVE_ID.test(id) ? id : null;
}

export function getGoogleDriveFolderId(input) {
  const url = parseHttpsUrl(input);
  if (!url || !DRIVE_HOSTS.has(url.hostname)) return null;
  const match = url.pathname.match(/^\/drive\/folders\/([A-Za-z0-9_-]+)\/?$/);
  return match && DRIVE_ID.test(match[1]) ? match[1] : null;
}

export function normalizeGoogleDriveUrl(input) {
  if (!String(input ?? "").trim()) return "";
  const fileId = getGoogleDriveFileId(input);
  if (fileId) return `https://drive.google.com/file/d/${fileId}/view`;
  const folderId = getGoogleDriveFolderId(input);
  if (folderId) return `https://drive.google.com/drive/folders/${folderId}`;
  throw new Error("ضع رابط ملف أو مجلد Google Drive صحيحًا، وليس رابط YouTube.");
}
