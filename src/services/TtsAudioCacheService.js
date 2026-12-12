import JSZip from 'jszip';
import { Capacitor } from '@capacitor/core';
import { db, getBookData, getBookMetadata } from '../db';
import { normalizeLangCode } from './OfflineDictionaryService';

/**
 * Inspects an EPUB ArrayBuffer/Blob and extracts its 2-letter source & target language pair
 * (e.g. { sourceLang: 'en', targetLang: 'fr', languagePair: 'EN-FR' }).
 * Scans spine chapters for explicit `span.src[lang]` + `span.trans[lang]` attributes first,
 * falling back to OPF `<dc:language>` for single-language EPUBs.
 */
export async function detectEpubLanguagePair(epubData) {
  if (!epubData) return { sourceLang: '', targetLang: '', languagePair: '' };
  try {
    const zip = await JSZip.loadAsync(epubData);
    const opfName = Object.keys(zip.files).find((n) => n.toLowerCase().endsWith('.opf'));
    const opfXml = opfName ? await zip.files[opfName].async('string') : '';
    const opfDir = opfName && opfName.includes('/') ? opfName.slice(0, opfName.lastIndexOf('/') + 1) : '';

    const opfLangMatch = opfXml.match(/<dc:language\b[^>]*>([^<]+)<\/dc:language>/i);
    const opfLang = opfLangMatch ? normalizeLangCode(opfLangMatch[1]) : '';

    const manifest = {};
    for (const m of opfXml.matchAll(/<item\b[^>]*id=["']([^"']+)["'][^>]*href=["']([^"']+)["'][^>]*>/gi)) {
      manifest[m[1]] = decodeURIComponent(m[2]);
    }
    for (const m of opfXml.matchAll(/<item\b[^>]*href=["']([^"']+)["'][^>]*id=["']([^"']+)["'][^>]*>/gi)) {
      if (!manifest[m[2]]) manifest[m[2]] = decodeURIComponent(m[1]);
    }
    const spineHrefs = [];
    for (const m of opfXml.matchAll(/<itemref\b[^>]*idref=["']([^"']+)["'][^>]*>/gi)) {
      if (manifest[m[1]]) spineHrefs.push(opfDir + manifest[m[1]]);
    }

    const htmlCandidates = spineHrefs.length > 0
      ? spineHrefs
      : Object.keys(zip.files).filter((n) => /\.(xhtml|html|htm)$/i.test(n)).sort();

    let srcLang = '';
    let tgtLang = '';
    for (let i = 0; i < Math.min(htmlCandidates.length, 40); i++) {
      const f = zip.files[htmlCandidates[i]];
      if (!f || f.dir) continue;
      const html = await f.async('string');
      const srcMatch =
        html.match(/<span\b[^>]*class=["'][^"']*\bsrc\b[^"']*["'][^>]*lang=["']([^"']+)["']/i) ||
        html.match(/<span\b[^>]*lang=["']([^"']+)["'][^>]*class=["'][^"']*\bsrc\b[^"']*["']/i);
      const tgtMatch =
        html.match(/<span\b[^>]*class=["'][^"']*\btrans\b[^"']*["'][^>]*lang=["']([^"']+)["']/i) ||
        html.match(/<span\b[^>]*lang=["']([^"']+)["'][^>]*class=["'][^"']*\btrans\b[^"']*["']/i);
      if (srcMatch && tgtMatch) {
        const s = normalizeLangCode(srcMatch[1]);
        const t = normalizeLangCode(tgtMatch[1]);
        if (s && t && s !== t) {
          srcLang = s;
          tgtLang = t;
          break;
        }
      }
    }

    if (!srcLang) srcLang = opfLang;
    const languagePair =
      srcLang && tgtLang && srcLang !== tgtLang
        ? `${srcLang.toUpperCase()}-${tgtLang.toUpperCase()}`
        : srcLang
          ? srcLang.toUpperCase()
          : '';
    return { sourceLang: srcLang, targetLang: tgtLang, languagePair };
  } catch (err) {
    console.warn('[LangDetect] detectEpubLanguagePair warning:', err);
    return { sourceLang: '', targetLang: '', languagePair: '' };
  }
}

let lameModulePromise = null;

async function getMp3EncoderClass() {
  if (!lameModulePromise) {
    lameModulePromise = import('@breezystack/lamejs');
  }
  const mod = await lameModulePromise;
  return mod.Mp3Encoder || mod.default?.Mp3Encoder;
}

function normalizeBookId(bookId) {
  const n = Number(bookId);
  return Number.isNaN(n) ? bookId : n;
}

function sanitizeKeyPart(val = '') {
  return String(val || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Normalizes a chapter href into a stable filename slug (e.g. "OEBPS/Text/ch01.xhtml#top" -> "ch01_xhtml").
 */
export function normalizeChapterSlug(chapterHref = '') {
  if (!chapterHref) return '';
  let clean = String(chapterHref).split('#')[0].split('?')[0].trim();
  if (!clean) return '';
  const parts = clean.split('/');
  const base = parts[parts.length - 1] || clean;
  return sanitizeKeyPart(base.toLowerCase());
}

/**
 * Builds a collision-free, cross-device deterministic key for a sentence audio clip.
 */
export function buildAudioClipKey(chapterHref = '', sentenceId = '') {
  const sid = sanitizeKeyPart(sentenceId);
  const slug = normalizeChapterSlug(chapterHref);
  if (slug && sid) return `${slug}__${sid}`;
  return sid || slug || '';
}

function notifyAudioCacheUpdated(bookId = null) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('beAudioCacheUpdated', { detail: { bookId } }));
  }
}

export function formatAudioBytes(bytes = 0) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '0 KB';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Compresses 24 kHz 16-bit mono PCM (Int16 little-endian) into an MP3 Blob (~48 kbps).
 * Yields periodically so the main UI thread stays responsive on mobile & E-Ink devices.
 */
export async function encodePcm16ToMp3Blob(pcmArrayBuffer, sampleRate = 24000, kbps = 48) {
  if (!pcmArrayBuffer || pcmArrayBuffer.byteLength < 4) return null;
  const Mp3Encoder = await getMp3EncoderClass();
  if (!Mp3Encoder) throw new Error('MP3 encoder unavailable');

  const evenLength = pcmArrayBuffer.byteLength - (pcmArrayBuffer.byteLength % 2);
  const pcmSamples = new Int16Array(pcmArrayBuffer, 0, evenLength / 2);
  const encoder = new Mp3Encoder(1, sampleRate, kbps);
  const blockSize = 1152;
  const mp3Chunks = [];

  let frameCount = 0;
  for (let i = 0; i < pcmSamples.length; i += blockSize) {
    const slice = pcmSamples.subarray(i, i + blockSize);
    const mp3buf = encoder.encodeBuffer(slice);
    if (mp3buf && mp3buf.length > 0) {
      mp3Chunks.push(new Uint8Array(mp3buf));
    }
    frameCount++;
    if (frameCount % 20 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const endBuf = encoder.flush();
  if (endBuf && endBuf.length > 0) {
    mp3Chunks.push(new Uint8Array(endBuf));
  }

  if (mp3Chunks.length === 0) return null;
  return new Blob(mp3Chunks, { type: 'audio/mpeg' });
}

const LOCAL_FS_HANDLE_KEY = 'audioRootDir';
const TTS_CAP_ROOT_DIR = 'be_tts';
let cachedLocalDirHandle = null;

function isMobileBrowserUA() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}

/**
 * Returns true on Desktop Web browsers that support the File System Access API (Chrome/Edge/Brave).
 * Mobile browsers do not support persistent directory pickers and continue using sandboxed cache/OPFS.
 */
export function supportsLocalAudioFolder() {
  if (isNativeCapacitorApp()) return false;
  if (isMobileBrowserUA()) return false;
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

function notifyLocalAudioFolderUpdated() {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('beAudioFolderUpdated'));
    }
  } catch (_) {}
}

async function getStoredLocalDirHandle() {
  if (cachedLocalDirHandle) return cachedLocalDirHandle;
  try {
    const rec = await db.fsHandles.get(LOCAL_FS_HANDLE_KEY);
    if (rec && rec.handle) {
      cachedLocalDirHandle = rec.handle;
      return rec.handle;
    }
  } catch (_) {}
  return null;
}

async function getActiveLocalDirHandle(mode = 'readwrite') {
  if (!supportsLocalAudioFolder()) return null;
  const handle = await getStoredLocalDirHandle();
  if (!handle) return null;
  try {
    const perm = await handle.queryPermission({ mode });
    if (perm === 'granted') return handle;
  } catch (_) {}
  return null;
}

/**
 * Ensures Desktop Web File System Access permission is granted when a book has
 * audiobook tracks or TTS clips stored in the user's Local Audio Folder (`storage: 'localfs'`).
 * Must be invoked early inside a user gesture (e.g., Export click) before heavy async work.
 */
export async function ensureLocalAudioFolderAccessForBook(bookId) {
  if (!bookId || !supportsLocalAudioFolder()) {
    return { needed: false, granted: true };
  }
  const normBookId = normalizeBookId(bookId);
  let needsLocalFs = false;
  try {
    const [tracks, clips] = await Promise.all([
      db.audiobookTracks.where('bookId').equals(normBookId).toArray(),
      db.audioClips.where('bookId').equals(normBookId).toArray(),
    ]);
    needsLocalFs =
      tracks.some((t) => t && t.storage === 'localfs' && t.localPath) ||
      clips.some((c) => c && c.storage === 'localfs' && c.localPath);
  } catch (_) {
    return { needed: false, granted: true };
  }

  if (!needsLocalFs) {
    return { needed: false, granted: true };
  }

  const active = await getActiveLocalDirHandle('read');
  if (active) {
    return { needed: true, granted: true, folderName: active.name || 'Local Folder' };
  }

  const stored = await getStoredLocalDirHandle();
  if (stored) {
    try {
      const perm = await stored.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        notifyLocalAudioFolderUpdated();
        return { needed: true, granted: true, folderName: stored.name || 'Local Folder' };
      }
    } catch (_) {
      try {
        const readPerm = await stored.requestPermission({ mode: 'read' });
        if (readPerm === 'granted') {
          notifyLocalAudioFolderUpdated();
          return { needed: true, granted: true, folderName: stored.name || 'Local Folder' };
        }
      } catch (_) {}
    }
  }

  // Fallback: prompt user to reconnect/pick the local audio folder
  try {
    const res = await connectLocalAudioFolder({ pickNew: false });
    if (res?.connected) {
      return { needed: true, granted: true, folderName: res.folderName || 'Local Folder' };
    }
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(
        'Export cancelled: permission to read your Local Audio Folder is required to include the synced audio tracks.'
      );
    }
    throw err;
  }

  throw new Error(
    'Could not access your Local Audio Folder to pack the synced audio tracks. Please reconnect your Local Audio Folder in Reader Settings and try again.'
  );
}

export async function getLocalAudioFolderStatus() {
  if (isNativeCapacitorApp()) {
    return { supported: false, isNative: true, connected: true, needsReconnect: false, folderName: 'Device Storage' };
  }
  const supported = supportsLocalAudioFolder();
  if (!supported) {
    return { supported: false, isNative: false, connected: false, needsReconnect: false, folderName: '' };
  }
  const handle = await getStoredLocalDirHandle();
  if (!handle) {
    return { supported: true, isNative: false, connected: false, needsReconnect: false, folderName: '' };
  }
  try {
    const perm = await handle.queryPermission({ mode: 'readwrite' });
    return {
      supported: true,
      isNative: false,
      connected: perm === 'granted',
      needsReconnect: perm !== 'granted',
      folderName: handle.name || 'Local Folder',
    };
  } catch (_) {
    return { supported: true, isNative: false, connected: false, needsReconnect: true, folderName: handle.name || '' };
  }
}

async function ensureLocalSubdir(rootHandle, parts = []) {
  let dir = rootHandle;
  for (const part of parts) {
    if (!part) continue;
    dir = await dir.getDirectoryHandle(part, { create: true });
  }
  return dir;
}

async function writeBlobToLocalFolder(subParts, fileName, blob) {
  const root = await getActiveLocalDirHandle();
  if (!root) return null;
  const dir = await ensureLocalSubdir(root, subParts);
  const fh = await dir.getFileHandle(fileName, { create: true });
  const writable = await fh.createWritable();
  try {
    const SLICE = 8 * 1024 * 1024;
    for (let off = 0; off < blob.size; off += SLICE) {
      await writable.write(blob.slice(off, Math.min(blob.size, off + SLICE)));
      if (blob.size > SLICE) await new Promise((r) => setTimeout(r, 0));
    }
    await writable.close();
  } catch (err) {
    try { await writable.abort(); } catch (_) {}
    throw err;
  }
  return [...subParts, fileName].join('/');
}

async function readBlobFromLocalFolder(relPath, mimeType = 'audio/mpeg') {
  if (!relPath) return null;
  const root = await getActiveLocalDirHandle('read');
  if (!root) return null;
  try {
    const parts = String(relPath).split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) return null;
    let dir = root;
    for (const p of parts) {
      dir = await dir.getDirectoryHandle(p, { create: false });
    }
    const fh = await dir.getFileHandle(fileName, { create: false });
    const file = await fh.getFile();
    if (!file || file.size === 0) return null;
    return file.type === mimeType ? file : file.slice(0, file.size, mimeType);
  } catch (_) {
    return null;
  }
}

async function removeLocalFolderBookAudiobooks(normBookId) {
  const root = await getActiveLocalDirHandle();
  if (!root) return;
  try {
    const abDir = await root.getDirectoryHandle('Audiobooks', { create: false });
    await abDir.removeEntry(`book_${normBookId}`, { recursive: true });
  } catch (_) {}
}

async function migrateExistingClipsToLocalFolder() {
  const root = await getActiveLocalDirHandle();
  if (!root) return 0;
  let moved = 0;
  try {
    const allClips = await db.audioClips.toArray();
    for (const clip of allClips) {
      if (clip.storage === 'localfs' || !clip.blob) continue;
      const ext = clip.mimeType === 'audio/wav' ? 'wav' : 'mp3';
      const safeName = `${sanitizeKeyPart(clip.clipKey || clip.sentenceId || `clip_${clip.id}`)}.${ext}`;
      const blob = clip.blob instanceof Blob ? clip.blob : new Blob([clip.blob], { type: clip.mimeType || 'audio/mpeg' });
      const localPath = await writeBlobToLocalFolder(['TTS', `book_${clip.bookId}`], safeName, blob);
      if (localPath) {
        await db.audioClips.update(clip.id, { storage: 'localfs', localPath, blob: null });
        moved++;
      }
      if (moved % 20 === 0) await new Promise((r) => setTimeout(r, 0));
    }
  } catch (err) {
    console.warn('[AudioFiles] Background clip migration warning:', err);
  }
  return moved;
}

/**
 * Prompts the desktop user (via File System Access API) to pick or reconnect a local folder
 * for saving all paid TTS audio and synced audiobooks as real files on disk.
 */
export async function connectLocalAudioFolder({ pickNew = false } = {}) {
  if (!supportsLocalAudioFolder()) {
    throw new Error('Local folder storage is only supported in desktop Chrome/Edge browsers.');
  }
  let handle = !pickNew ? await getStoredLocalDirHandle() : null;
  if (handle && !pickNew) {
    try {
      const perm = await handle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') handle = null;
    } catch (_) {
      handle = null;
    }
  }
  if (!handle) {
    handle = await window.showDirectoryPicker({
      id: 'bilingual-edition-audio',
      mode: 'readwrite',
      startIn: 'documents',
    });
  }
  cachedLocalDirHandle = handle;
  await db.fsHandles.put({
    key: LOCAL_FS_HANDLE_KEY,
    handle,
    name: handle.name || 'Local Folder',
    connectedAt: Date.now(),
  });
  notifyLocalAudioFolderUpdated();
  // Best-effort migrate any existing IndexedDB clips into real files in the newly connected folder
  migrateExistingClipsToLocalFolder().catch(() => {});
  return { connected: true, folderName: handle.name || 'Local Folder' };
}

async function writeTtsClipToCapacitorFs(normBookId, safeFileName, blob) {
  if (!isNativeCapacitorApp()) return null;
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const dirPath = `${TTS_CAP_ROOT_DIR}/book_${normBookId}`;
    const filePath = `${dirPath}/${safeFileName}`;
    try {
      await Filesystem.mkdir({ path: dirPath, directory: Directory.Data, recursive: true });
    } catch (_) {}
    const b64 = await blobToBase64(blob);
    await Filesystem.writeFile({ path: filePath, data: b64, directory: Directory.Data, recursive: true });
    return filePath;
  } catch (err) {
    console.warn('[AudioFiles] Capacitor TTS file write warning:', err);
    return null;
  }
}

export async function resolveAudioClipBlob(rec) {
  if (!rec) return null;
  const mime = rec.mimeType || 'audio/mpeg';
  if (rec.storage === 'capacitor' && rec.nativePath) {
    return await readBlobFromCapacitorFs(rec.nativePath, mime);
  }
  if (rec.storage === 'localfs' && rec.localPath) {
    return await readBlobFromLocalFolder(rec.localPath, mime);
  }
  if (rec.blob) {
    return rec.blob instanceof Blob ? rec.blob : new Blob([rec.blob], { type: mime });
  }
  return null;
}

/**
 * Looks up a saved sentence audio Blob (Native Capacitor file -> Desktop Local Folder -> IndexedDB).
 * Matches exact (bookId, clipKey) first, then falls back to sentenceId within the same book
 * so imported bundles remain playable even if chapter href prefixes differ slightly.
 */
export async function getCachedSentenceAudio(bookId, clipKey, fallbackSentenceId = '') {
  if (!bookId || (!clipKey && !fallbackSentenceId)) return null;
  const normBookId = normalizeBookId(bookId);
  try {
    let rec = null;
    if (clipKey) {
      rec = await db.audioClips.where('[bookId+clipKey]').equals([normBookId, String(clipKey)]).first();
    }
    if (!rec && fallbackSentenceId) {
      const safeFallback = sanitizeKeyPart(fallbackSentenceId);
      if (safeFallback && safeFallback !== clipKey) {
        rec = await db.audioClips.where('[bookId+clipKey]').equals([normBookId, safeFallback]).first();
      }
      if (!rec) {
        const candidates = await db.audioClips.where('sentenceId').equals(String(fallbackSentenceId)).toArray();
        rec = candidates.find((c) => c.bookId === normBookId) || null;
      }
    }
    if (!rec) return null;
    return await resolveAudioClipBlob(rec);
  } catch (err) {
    console.warn('[AudioCache] Lookup warning:', err);
    return null;
  }
}

/**
 * Saves or updates a compressed MP3 TTS clip as a real file on Native App (Capacitor) or
 * Desktop Web (connected Local Folder), falling back to IndexedDB on mobile web browsers.
 */
export async function saveCachedSentenceAudio({
  bookId,
  clipKey,
  sentenceId = '',
  chapterHref = '',
  blob,
  model = '',
  voice = '',
}) {
  if (!bookId || !clipKey || !blob) return false;
  const normBookId = normalizeBookId(bookId);
  const keyStr = String(clipKey);
  const audioBlob = blob instanceof Blob ? blob : new Blob([blob], { type: 'audio/mpeg' });
  const mimeType = audioBlob.type || 'audio/mpeg';
  const ext = mimeType === 'audio/wav' ? 'wav' : 'mp3';
  const safeFileName = `${sanitizeKeyPart(keyStr || sentenceId || `clip_${Date.now()}`)}.${ext}`;

  let storage = 'idb';
  let nativePath = null;
  let localPath = null;
  let storedBlob = audioBlob;

  if (isNativeCapacitorApp()) {
    nativePath = await writeTtsClipToCapacitorFs(normBookId, safeFileName, audioBlob);
    if (nativePath) {
      storage = 'capacitor';
      storedBlob = null;
    }
  } else if (supportsLocalAudioFolder()) {
    try {
      localPath = await writeBlobToLocalFolder(['TTS', `book_${normBookId}`], safeFileName, audioBlob);
      if (localPath) {
        storage = 'localfs';
        storedBlob = null;
      }
    } catch (fsErr) {
      console.warn('[AudioFiles] Local folder TTS write fallback to browser storage:', fsErr);
    }
  }

  const record = {
    bookId: normBookId,
    clipKey: keyStr,
    sentenceId: String(sentenceId || ''),
    chapterHref: normalizeChapterSlug(chapterHref),
    storage,
    nativePath,
    localPath,
    blob: storedBlob,
    mimeType,
    sizeBytes: audioBlob.size || 0,
    model: String(model || ''),
    voice: String(voice || ''),
    createdAt: Date.now(),
  };

  try {
    const existing = await db.audioClips.where('[bookId+clipKey]').equals([normBookId, keyStr]).first();
    if (existing) {
      await db.audioClips.update(existing.id, record);
    } else {
      await db.audioClips.add(record);
    }
    notifyAudioCacheUpdated(normBookId);
    return true;
  } catch (err) {
    console.warn('[AudioCache] Save warning:', err);
    return false;
  }
}

export async function getBookAudioClips(bookId) {
  if (!bookId) return [];
  const normBookId = normalizeBookId(bookId);
  try {
    return await db.audioClips.where('bookId').equals(normBookId).toArray();
  } catch (err) {
    console.warn('[AudioCache] getBookAudioClips error:', err);
    return [];
  }
}

export async function getBookAudiobook(bookId) {
  if (!bookId) return null;
  const normBookId = normalizeBookId(bookId);
  try {
    const rec = await db.audiobooks.get(normBookId);
    if (!rec || !rec.sentences || Object.keys(rec.sentences).length === 0) return null;
    // Build a quick fallback index by sentenceId suffix for robust lookup across EPUB href variants
    const bySentenceId = {};
    for (const [k, timing] of Object.entries(rec.sentences)) {
      const sep = k.indexOf('__');
      const sid = sep >= 0 ? k.slice(sep + 2) : k;
      if (sid && !bySentenceId[sid]) bySentenceId[sid] = timing;
    }
    return { ...rec, bySentenceId };
  } catch (err) {
    console.warn('[Audiobook] getBookAudiobook error:', err);
    return null;
  }
}

const AUDIOBOOK_OPFS_ROOT_DIR = 'be_audiobooks';
const AUDIOBOOK_OPFS_SLICE_BYTES = 8 * 1024 * 1024; // 8 MB streaming write slices
const AUDIOBOOK_IDB_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MB IndexedDB chunk fallback (well below Chromium 127 MB IPC cap)
const AUDIOBOOK_CAP_SLICE_BYTES = 2 * 1024 * 1024; // 2 MB base64 slices for native Android/iOS Capacitor Filesystem

function isNativeCapacitorApp() {
  try {
    return typeof Capacitor !== 'undefined' && typeof Capacitor.isNativePlatform === 'function' && Capacitor.isNativePlatform();
  } catch (_) {
    return false;
  }
}

async function writeBlobToCapacitorFs(normBookId, trackId, blob) {
  if (!isNativeCapacitorApp()) return null;
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const dirPath = `${AUDIOBOOK_OPFS_ROOT_DIR}/book_${normBookId}`;
    const filePath = `${dirPath}/track_${Number(trackId)}.mp3`;
    try {
      await Filesystem.mkdir({ path: dirPath, directory: Directory.Data, recursive: true });
    } catch (_) {}

    let offset = 0;
    let first = true;
    while (offset < blob.size) {
      const slice = blob.slice(offset, Math.min(blob.size, offset + AUDIOBOOK_CAP_SLICE_BYTES));
      const b64 = await blobToBase64(slice);
      if (first) {
        await Filesystem.writeFile({ path: filePath, data: b64, directory: Directory.Data, recursive: true });
        first = false;
      } else {
        await Filesystem.appendFile({ path: filePath, data: b64, directory: Directory.Data });
      }
      offset += AUDIOBOOK_CAP_SLICE_BYTES;
      await new Promise((r) => setTimeout(r, 0));
    }
    return filePath;
  } catch (err) {
    console.warn('[Audiobook] Capacitor Filesystem write warning:', err);
    return null;
  }
}

async function readBlobFromCapacitorFs(nativePath, mimeType = 'audio/mpeg') {
  if (!nativePath || !isNativeCapacitorApp()) return null;
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { uri } = await Filesystem.getUri({ path: nativePath, directory: Directory.Data });
    if (uri && typeof Capacitor.convertFileSrc === 'function') {
      const resp = await fetch(Capacitor.convertFileSrc(uri));
      if (resp.ok) {
        const raw = await resp.blob();
        return raw.type === mimeType ? raw : raw.slice(0, raw.size, mimeType);
      }
    }
    const res = await Filesystem.readFile({ path: nativePath, directory: Directory.Data });
    if (res && typeof res.data === 'string') {
      const bin = atob(res.data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: mimeType });
    }
  } catch (err) {
    console.warn('[Audiobook] Capacitor Filesystem read warning:', err);
  }
  return null;
}

async function removeCapacitorBookDir(normBookId) {
  if (!isNativeCapacitorApp()) return;
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    await Filesystem.rmdir({
      path: `${AUDIOBOOK_OPFS_ROOT_DIR}/book_${normBookId}`,
      directory: Directory.Data,
      recursive: true,
    });
  } catch (_) {}
}

async function removeAllCapacitorAudiobooks() {
  if (!isNativeCapacitorApp()) return;
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    await Filesystem.rmdir({
      path: AUDIOBOOK_OPFS_ROOT_DIR,
      directory: Directory.Data,
      recursive: true,
    });
  } catch (_) {}
}

export async function requestPersistentStorageBestEffort() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      await navigator.storage.persist();
    }
  } catch (_) {}
}

export async function checkStorageQuotaForBytes(requiredBytes = 0) {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.estimate !== 'function') {
      return { ok: true, supported: false };
    }
    const est = await navigator.storage.estimate();
    const quota = Number(est?.quota) || 0;
    const usage = Number(est?.usage) || 0;
    if (quota <= 0) return { ok: true, supported: false };
    const available = Math.max(0, quota - usage);
    const needed = Math.round(Math.max(0, Number(requiredBytes) || 0) * 1.15) + 10 * 1024 * 1024;
    return { ok: available >= needed, supported: true, quota, usage, available, needed };
  } catch (_) {
    return { ok: true, supported: false };
  }
}

async function getOpfsAudiobooksDir(create = false) {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
      return null;
    }
    const root = await navigator.storage.getDirectory();
    if (!root || typeof root.getDirectoryHandle !== 'function') return null;
    return await root.getDirectoryHandle(AUDIOBOOK_OPFS_ROOT_DIR, { create });
  } catch (_) {
    return null;
  }
}

async function writeBlobToOpfs(normBookId, trackId, blob) {
  const baseDir = await getOpfsAudiobooksDir(true);
  if (!baseDir) return null;
  const bookFolder = `book_${normBookId}`;
  const fileName = `track_${Number(trackId)}.bin`;
  const bookDir = await baseDir.getDirectoryHandle(bookFolder, { create: true });
  const fileHandle = await bookDir.getFileHandle(fileName, { create: true });
  if (typeof fileHandle.createWritable !== 'function') {
    return null; // e.g. Safari/iOS WebKit -> fall back cleanly to chunked IndexedDB
  }
  const writable = await fileHandle.createWritable();
  try {
    for (let off = 0; off < blob.size; off += AUDIOBOOK_OPFS_SLICE_BYTES) {
      const slice = blob.slice(off, Math.min(blob.size, off + AUDIOBOOK_OPFS_SLICE_BYTES));
      await writable.write(slice);
      await new Promise((r) => setTimeout(r, 0));
    }
    await writable.close();
  } catch (err) {
    try { await writable.abort(); } catch (_) {}
    try { await bookDir.removeEntry(fileName); } catch (_) {}
    throw err;
  }
  return `${bookFolder}/${fileName}`;
}

async function readBlobFromOpfs(opfsPath, mimeType = 'audio/mpeg') {
  if (!opfsPath) return null;
  const baseDir = await getOpfsAudiobooksDir(false);
  if (!baseDir) return null;
  const [bookFolder, fileName] = String(opfsPath).split('/');
  if (!bookFolder || !fileName) return null;
  const bookDir = await baseDir.getDirectoryHandle(bookFolder, { create: false });
  const fileHandle = await bookDir.getFileHandle(fileName, { create: false });
  const file = await fileHandle.getFile();
  if (!file || file.size === 0) return null;
  return file.type === mimeType ? file : file.slice(0, file.size, mimeType);
}

async function removeOpfsBookDir(normBookId) {
  try {
    const baseDir = await getOpfsAudiobooksDir(false);
    if (!baseDir) return;
    await baseDir.removeEntry(`book_${normBookId}`, { recursive: true });
  } catch (_) {}
}

async function removeAllOpfsAudiobooks() {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.getDirectory !== 'function') return;
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(AUDIOBOOK_OPFS_ROOT_DIR, { recursive: true });
  } catch (_) {}
}

export async function deleteBookAudiobookTracks(bookId) {
  if (!bookId) return;
  const normBookId = normalizeBookId(bookId);
  await db.audiobookTracks.where('bookId').equals(normBookId).delete();
  try {
    await db.audiobookChunks.where('bookId').equals(normBookId).delete();
  } catch (_) {}
  await removeOpfsBookDir(normBookId);
  await removeCapacitorBookDir(normBookId);
  await removeLocalFolderBookAudiobooks(normBookId);
}

/**
 * Persists a single audiobook track Blob/File without loading the full file into RAM
 * or hitting Chromium's ~127 MB single-entry IndexedDB IPC limit:
 *  1) Native Capacitor Filesystem (`Directory.Data`) on Android/iOS APK (zero browser quota).
 *  2) Streams in 8 MB slices into Origin Private File System (OPFS) on Desktop/Mobile Web.
 *  3) Falls back to 16 MB chunks in `db.audiobookChunks` on browsers without OPFS createWritable.
 */
export async function saveAudiobookTrackBlob({
  bookId,
  trackId,
  file,
  title,
  duration,
  mimeType = 'audio/mpeg',
  blob,
}) {
  const normBookId = normalizeBookId(bookId);
  const numTrackId = Number(trackId);
  const srcBlob = blob instanceof Blob ? blob : new Blob([blob], { type: mimeType });
  const sizeBytes = srcBlob.size || 0;

  // 1. Native Android/iOS Capacitor Filesystem (bypasses WebView storage quota completely)
  if (isNativeCapacitorApp()) {
    const nativePath = await writeBlobToCapacitorFs(normBookId, numTrackId, srcBlob);
    if (nativePath) {
      await db.audiobookTracks.put({
        bookId: normBookId,
        trackId: numTrackId,
        file,
        title,
        duration,
        sizeBytes,
        mimeType,
        storage: 'capacitor',
        nativePath,
        blob: null,
      });
      return { sizeBytes, storage: 'capacitor' };
    }
  }

  // 2. Desktop Web Connected Local Storage Folder (real files on user's hard drive, zero browser quota!)
  if (supportsLocalAudioFolder()) {
    try {
      const ext = mimeType === 'audio/mp4' ? 'm4a' : mimeType === 'audio/ogg' ? 'ogg' : 'mp3';
      const localPath = await writeBlobToLocalFolder(
        ['Audiobooks', `book_${normBookId}`],
        `track_${String(numTrackId + 1).padStart(2, '0')}.${ext}`,
        srcBlob
      );
      if (localPath) {
        await db.audiobookTracks.put({
          bookId: normBookId,
          trackId: numTrackId,
          file,
          title,
          duration,
          sizeBytes,
          mimeType,
          storage: 'localfs',
          localPath,
          blob: null,
        });
        return { sizeBytes, storage: 'localfs' };
      }
    } catch (localErr) {
      console.warn('[Audiobook] Local folder write fallback to OPFS:', localErr);
    }
  }

  let opfsPath = null;
  try {
    opfsPath = await writeBlobToOpfs(normBookId, numTrackId, srcBlob);
  } catch (opfsErr) {
    if (opfsErr?.name === 'QuotaExceededError' || /quota/i.test(opfsErr?.message || '')) {
      throw opfsErr;
    }
    console.warn('[Audiobook] OPFS write unavailable, falling back to chunked IndexedDB:', opfsErr);
    opfsPath = null;
  }

  if (opfsPath) {
    await db.audiobookTracks.put({
      bookId: normBookId,
      trackId: numTrackId,
      file,
      title,
      duration,
      sizeBytes,
      mimeType,
      storage: 'opfs',
      opfsPath,
      blob: null,
    });
    return { sizeBytes, storage: 'opfs' };
  }

  // Fallback: 16 MB chunked IndexedDB storage (safe for Safari/iOS and huge M4B files)
  await db.audiobookChunks.where('[bookId+trackId]').equals([normBookId, numTrackId]).delete();
  let chunkIdx = 0;
  for (let off = 0; off < sizeBytes; off += AUDIOBOOK_IDB_CHUNK_BYTES) {
    const chunkBlob = srcBlob.slice(off, Math.min(sizeBytes, off + AUDIOBOOK_IDB_CHUNK_BYTES), mimeType);
    await db.audiobookChunks.put({
      bookId: normBookId,
      trackId: numTrackId,
      chunkIdx,
      blob: chunkBlob,
    });
    chunkIdx++;
    await new Promise((r) => setTimeout(r, 0));
  }

  await db.audiobookTracks.put({
    bookId: normBookId,
    trackId: numTrackId,
    file,
    title,
    duration,
    sizeBytes,
    mimeType,
    storage: 'chunks',
    chunkCount: chunkIdx,
    blob: null,
  });
  return { sizeBytes, storage: 'chunks' };
}

export async function getBookAudiobookTrackBlob(bookId, trackId) {
  if (!bookId || trackId === undefined || trackId === null) return null;
  const normBookId = normalizeBookId(bookId);
  const numTrackId = Number(trackId);
  try {
    const rec = await db.audiobookTracks.get([normBookId, numTrackId]);
    if (!rec) return null;
    if (rec.storage === 'capacitor' && rec.nativePath) {
      return await readBlobFromCapacitorFs(rec.nativePath, rec.mimeType || 'audio/mpeg');
    }
    if (rec.storage === 'localfs' && rec.localPath) {
      return await readBlobFromLocalFolder(rec.localPath, rec.mimeType || 'audio/mpeg');
    }
    if (rec.storage === 'opfs' && rec.opfsPath) {
      return await readBlobFromOpfs(rec.opfsPath, rec.mimeType || 'audio/mpeg');
    }
    if (rec.storage === 'chunks') {
      const chunks = await db.audiobookChunks
        .where('[bookId+trackId]')
        .equals([normBookId, numTrackId])
        .sortBy('chunkIdx');
      if (!chunks || chunks.length === 0) return null;
      return new Blob(chunks.map((c) => c.blob), { type: rec.mimeType || 'audio/mpeg' });
    }
    return rec.blob || null;
  } catch (err) {
    console.warn('[Audiobook] getBookAudiobookTrackBlob error:', err);
    return null;
  }
}

export async function getBookAudioStats(bookId) {
  const [clips, audiobook] = await Promise.all([
    getBookAudioClips(bookId),
    getBookAudiobook(bookId),
  ]);
  const clipBytes = clips.reduce((sum, c) => sum + (Number(c.sizeBytes) || c.blob?.size || 0), 0);
  const audiobookBytes = Number(audiobook?.totalBytes) || 0;
  return {
    clipCount: clips.length + (audiobook?.sentenceCount || 0),
    totalBytes: clipBytes + audiobookBytes,
    hasAudiobook: Boolean(audiobook),
    audiobookTracks: audiobook?.tracks?.length || 0,
    audiobookBytes,
  };
}

export async function getTotalAudioCacheStats() {
  try {
    const [clips, audiobooks] = await Promise.all([
      db.audioClips.toArray(),
      db.audiobooks.toArray(),
    ]);
    const clipBytes = clips.reduce((sum, c) => sum + (Number(c.sizeBytes) || c.blob?.size || 0), 0);
    const abBytes = audiobooks.reduce((sum, a) => sum + (Number(a.totalBytes) || 0), 0);
    const abSents = audiobooks.reduce((sum, a) => sum + (Number(a.sentenceCount) || 0), 0);
    return { clipCount: clips.length + abSents, totalBytes: clipBytes + abBytes };
  } catch (err) {
    return { clipCount: 0, totalBytes: 0 };
  }
}

export async function getAllBooksAudioStatsMap() {
  const statsMap = {};
  try {
    const [clips, audiobooks] = await Promise.all([
      db.audioClips.toArray(),
      db.audiobooks.toArray(),
    ]);
    for (const c of clips) {
      const k = String(c.bookId);
      if (!statsMap[k]) statsMap[k] = { clipCount: 0, totalBytes: 0, hasAudiobook: false };
      statsMap[k].clipCount += 1;
      statsMap[k].totalBytes += Number(c.sizeBytes) || c.blob?.size || 0;
    }
    for (const a of audiobooks) {
      const k = String(a.bookId);
      if (!statsMap[k]) statsMap[k] = { clipCount: 0, totalBytes: 0, hasAudiobook: false };
      statsMap[k].clipCount += Number(a.sentenceCount) || 0;
      statsMap[k].totalBytes += Number(a.totalBytes) || 0;
      statsMap[k].hasAudiobook = true;
    }
  } catch (err) {
    console.warn('[AudioCache] Stats map error:', err);
  }
  return statsMap;
}

export async function clearBookAudioCache(bookId, { includeAudiobooks = false } = {}) {
  if (!bookId) return 0;
  const normBookId = normalizeBookId(bookId);
  try {
    const deleted = await db.audioClips.where('bookId').equals(normBookId).delete();
    if (includeAudiobooks) {
      await db.audiobooks.delete(normBookId);
      await deleteBookAudiobookTracks(normBookId);
    }
    notifyAudioCacheUpdated(normBookId);
    return deleted;
  } catch (err) {
    console.warn('[AudioCache] clearBookAudioCache error:', err);
    return 0;
  }
}

export async function clearAllAudioCache({ includeAudiobooks = false } = {}) {
  try {
    await db.audioClips.clear();
    if (includeAudiobooks) {
      await db.audiobooks.clear();
      await db.audiobookTracks.clear();
      try { await db.audiobookChunks.clear(); } catch (_) {}
      await removeAllOpfsAudiobooks();
      await removeAllCapacitorAudiobooks();
    }
    notifyAudioCacheUpdated(null);
    return true;
  } catch (err) {
    console.warn('[AudioCache] clearAllAudioCache error:', err);
    return false;
  }
}

/**
 * Extracts embedded synced audiobook (`audiobook/sync.json` + `audiobook/track_*.mp3`)
 * AND/OR cached TTS audio clips (`audio/*.mp3` + `audio/manifest.json`)
 * from an imported `.be` or `.zip` bundle directly into IndexedDB.
 */
export async function importAudioClipsFromZip(bookId, zip, onProgress = null) {
  if (!bookId || !zip || !zip.files) return { importedCount: 0, totalBytes: 0, importedAudiobook: false };
  const normBookId = normalizeBookId(bookId);

  let importedAudiobook = false;
  let audiobookBytes = 0;

  // 1. Import synced Audiobook if `audiobook/sync.json` is present
  const syncEntry = Object.values(zip.files).find(
    (f) => !f.dir && /(^|\/)audiobook\/sync\.json$/i.test(f.name)
  );
  if (syncEntry) {
    try {
      const manifest = JSON.parse(await syncEntry.async('text'));
      const tracksMeta = Array.isArray(manifest?.tracks) ? manifest.tracks : [];
      if (tracksMeta.length > 0 && manifest?.sentences && Object.keys(manifest.sentences).length > 0) {
        await requestPersistentStorageBestEffort();
        await deleteBookAudiobookTracks(normBookId);
        let savedTrackCount = 0;
        for (let ti = 0; ti < tracksMeta.length; ti++) {
          const tr = tracksMeta[ti];
          const targetSuffix = String(tr.file || '').replace(/^\/+/, '').toLowerCase();
          const trackEntry = Object.values(zip.files).find(
            (f) => !f.dir && (f.name.toLowerCase() === targetSuffix || f.name.toLowerCase().endsWith(`/${targetSuffix}`))
          );
          if (!trackEntry) continue;
          if (onProgress) {
            onProgress(
              Math.round((ti / tracksMeta.length) * 85),
              `Importing audiobook track ${ti + 1} of ${tracksMeta.length}...`
            );
          }
          const rawBlob = await trackEntry.async('blob');
          if (!rawBlob || rawBlob.size === 0) continue;
          const ext = (trackEntry.name.split('.').pop() || 'mp3').toLowerCase();
          const mimeType =
            ext === 'ogg' || ext === 'opus' ? 'audio/ogg' : ext === 'm4a' || ext === 'm4b' ? 'audio/mp4' : 'audio/mpeg';
          const blob = rawBlob.type === mimeType ? rawBlob : rawBlob.slice(0, rawBlob.size, mimeType);
          await saveAudiobookTrackBlob({
            bookId: normBookId,
            trackId: Number(tr.id),
            file: tr.file,
            title: tr.title || `Track ${Number(tr.id) + 1}`,
            duration: Number(tr.duration) || 0,
            mimeType,
            blob,
          });
          audiobookBytes += blob.size;
          savedTrackCount++;
          await new Promise((r) => setTimeout(r, 0));
        }

        if (savedTrackCount > 0) {
          await db.audiobooks.put({
            bookId: normBookId,
            version: manifest.version || 1,
            engine: manifest.engine || 'whisper',
            granularity: manifest.granularity || 'sentence',
            tracks: tracksMeta,
            sentenceCount: Object.keys(manifest.sentences).length,
            sentences: manifest.sentences,
            totalBytes: audiobookBytes,
            importedAt: Date.now(),
          });
          importedAudiobook = true;
          notifyAudioCacheUpdated(normBookId);
          console.log(`[Audiobook] Imported ${savedTrackCount} audiobook tracks (${formatAudioBytes(audiobookBytes)}, ${Object.keys(manifest.sentences).length} synced sentences) for book ${normBookId}`);
        }
      }
    } catch (abErr) {
      console.warn('[Audiobook] Failed importing audiobook/sync.json:', abErr);
    }
  }

  // 2. Import per-sentence TTS clips (`audio/*.mp3`) if present
  const audioEntries = Object.values(zip.files).filter(
    (f) => !f.dir && /(^|\/)audio\/.+\.(mp3|wav|ogg|m4a)$/i.test(f.name)
  );
  if (audioEntries.length === 0) {
    return { importedCount: 0, totalBytes: audiobookBytes, importedAudiobook };
  }

  let manifestClips = {};
  const manifestEntry = Object.values(zip.files).find(
    (f) => !f.dir && /(^|\/)audio\/manifest\.json$/i.test(f.name)
  );
  if (manifestEntry) {
    try {
      const parsed = JSON.parse(await manifestEntry.async('text'));
      if (parsed && typeof parsed.clips === 'object') {
        manifestClips = parsed.clips;
      }
    } catch (e) {
      console.warn('[AudioCache] Could not parse audio/manifest.json:', e);
    }
  }

  let importedCount = 0;
  let totalBytes = 0;
  const now = Date.now();
  const batch = [];

  for (let i = 0; i < audioEntries.length; i++) {
    const entry = audioEntries[i];
    try {
      const baseName = entry.name.split('/').pop() || entry.name;
      const ext = (baseName.split('.').pop() || 'mp3').toLowerCase();
      const mimeType =
        ext === 'wav' ? 'audio/wav' : ext === 'ogg' ? 'audio/ogg' : ext === 'm4a' ? 'audio/mp4' : 'audio/mpeg';
      const stem = baseName.replace(/\.[^.]+$/, '');
      const meta = manifestClips[baseName] || manifestClips[stem] || {};

      const clipKey = String(meta.clipKey || stem);
      let sentenceId = String(meta.sentenceId || '');
      let chapterHref = String(meta.chapterHref || '');
      if (!sentenceId) {
        const sepIdx = clipKey.indexOf('__');
        if (sepIdx >= 0) {
          chapterHref = chapterHref || clipKey.slice(0, sepIdx);
          sentenceId = clipKey.slice(sepIdx + 2);
        } else {
          sentenceId = clipKey;
        }
      }

      const arrayBuf = await entry.async('arraybuffer');
      if (!arrayBuf || arrayBuf.byteLength === 0) continue;
      const blob = new Blob([arrayBuf], { type: mimeType });

      await saveCachedSentenceAudio({
        bookId: normBookId,
        clipKey,
        sentenceId,
        chapterHref,
        blob,
        model: String(meta.model || ''),
        voice: String(meta.voice || ''),
      });
      importedCount += 1;
      totalBytes += blob.size;
      if (onProgress && (importedCount === audioEntries.length || importedCount % 5 === 0)) {
        const base = importedAudiobook ? 85 : 0;
        const span = importedAudiobook ? 15 : 100;
        onProgress(
          Math.min(100, base + Math.round((importedCount / audioEntries.length) * span)),
          `Importing saved audio clip ${importedCount} of ${audioEntries.length}...`
        );
      }
      if (importedCount % 15 === 0) await new Promise((r) => setTimeout(r, 0));
    } catch (entryErr) {
      console.warn(`[AudioCache] Failed importing clip ${entry.name}:`, entryErr);
    }
  }

  if (importedCount > 0) {
    notifyAudioCacheUpdated(normBookId);
    console.log(`[AudioCache] Imported ${importedCount} cached TTS clips (${formatAudioBytes(totalBytes)}) for book ${normBookId}`);
  }

  return { importedCount, totalBytes: totalBytes + audiobookBytes, importedAudiobook };
}

function makeSafeBeFilename(title = 'Bilingual_Edition') {
  const clean = String(title || 'Bilingual_Edition')
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const safe = (clean || 'Bilingual_Edition').slice(0, 120);
  return safe.toLowerCase().endsWith('.be') ? safe : `${safe}.be`;
}

/**
 * Packs a book from IndexedDB (EPUB + word mappings DB + optional LCPL + all cached MP3 TTS audio + synced audiobook)
 * into a single portable `.be` (Bilingual Edition) archive ready to copy to another device.
 */
export async function exportBookAsBeBundle(bookId, bookMetaOverride = null, onProgress = null) {
  const normBookId = normalizeBookId(bookId);

  // Request Local Audio Folder permission immediately while the Export click gesture is still active
  await ensureLocalAudioFolderAccessForBook(normBookId);

  const [meta, bookData, audioClips, audiobook] = await Promise.all([
    bookMetaOverride ? Promise.resolve(bookMetaOverride) : getBookMetadata(normBookId),
    getBookData(normBookId),
    getBookAudioClips(normBookId),
    getBookAudiobook(normBookId),
  ]);

  if (!bookData || !bookData.file) {
    throw new Error('EPUB data not found in local storage.');
  }

  const title = meta?.title || 'Bilingual Edition';
  const safeStem =
    title
      .replace(/[^a-zA-Z0-9_\- ]+/g, '')
      .replace(/\s+/g, '_')
      .replace(/^_+|_+$/g, '')
      .trim() || 'bilingual_edition';
  const filename = makeSafeBeFilename(title);

  if (onProgress) onProgress(15, 'Packing EPUB & translations...');
  const zip = new JSZip();

  // EPUB is already ZIP-compressed, so STORE avoids double compression overhead
  zip.file(`${safeStem}.epub`, bookData.file, { compression: 'STORE' });

  if (bookData.mappingsDb) {
    if (bookData.mappingsDb.isSplit && bookData.mappingsDb.chapters) {
      // Deduplicate chapters map where both c1 and c01 might point to the same buffer
      const seenBuffers = new Set();
      const entries = Object.entries(bookData.mappingsDb.chapters).sort(([a], [b]) => b.length - a.length);
      for (const [chKey, buf] of entries) {
        if (!buf || seenBuffers.has(buf)) continue;
        seenBuffers.add(buf);
        const safeCh = sanitizeKeyPart(chKey) || 'c0';
        zip.file(`word_mappings_${safeCh}.db`, buf, { compression: 'DEFLATE' });
      }
    } else {
      zip.file('word_mappings.db', bookData.mappingsDb, { compression: 'DEFLATE' });
    }
  }

  if (bookData.license) {
    const lcplStr = typeof bookData.license === 'string' ? bookData.license : JSON.stringify(bookData.license, null, 2);
    zip.file(`${safeStem}.lcpl`, lcplStr, { compression: 'DEFLATE' });
  }

  let audioBytes = 0;
  let packedClipCount = 0;
  if (audioClips.length > 0) {
    if (onProgress) onProgress(45, `Packing ${audioClips.length} saved audio clips...`);
    const manifestClips = {};
    for (let i = 0; i < audioClips.length; i++) {
      const clip = audioClips[i];
      const clipBlob = await resolveAudioClipBlob(clip);
      if (!clipBlob) continue;
      const ext = clip.mimeType === 'audio/wav' ? 'wav' : 'mp3';
      const fileKey = `${sanitizeKeyPart(clip.clipKey || clip.sentenceId || `clip_${i}`)}.${ext}`;
      audioBytes += clipBlob.size || 0;
      packedClipCount += 1;
      zip.file(`audio/${fileKey}`, clipBlob, { compression: 'STORE' });
      manifestClips[fileKey] = {
        clipKey: clip.clipKey,
        sentenceId: clip.sentenceId,
        chapterHref: clip.chapterHref,
        model: clip.model || '',
        voice: clip.voice || '',
        sizeBytes: clipBlob.size || 0,
        createdAt: clip.createdAt || Date.now(),
      };
      if (i % 25 === 0) await new Promise((r) => setTimeout(r, 0));
    }

    if (packedClipCount === 0) {
      throw new Error(
        `Could not read ${audioClips.length} saved audio clip(s) from storage. Please allow access to your Local Audio Folder and try exporting again.`
      );
    }

    zip.file(
      'audio/manifest.json',
      JSON.stringify({ version: 1, clipCount: packedClipCount, totalBytes: audioBytes, clips: manifestClips }, null, 2),
      { compression: 'DEFLATE' }
    );
  }

  let packedTrackCount = 0;
  if (audiobook && Array.isArray(audiobook.tracks) && audiobook.tracks.length > 0) {
    if (onProgress) onProgress(55, `Packing ${audiobook.tracks.length} audiobook tracks...`);
    const missingTracks = [];
    for (const tr of audiobook.tracks) {
      const trBlob = await getBookAudiobookTrackBlob(normBookId, tr.id);
      if (!trBlob || (trBlob.size || trBlob.byteLength || 0) === 0) {
        missingTracks.push(tr.title || tr.file || `Track ${Number(tr.id) + 1}`);
        continue;
      }
      audioBytes += trBlob.size || trBlob.byteLength || 0;
      packedTrackCount += 1;
      zip.file(tr.file || `audiobook/track_${String(Number(tr.id) + 1).padStart(2, '0')}.mp3`, trBlob, { compression: 'STORE' });
      await new Promise((r) => setTimeout(r, 0));
    }

    if (missingTracks.length > 0) {
      throw new Error(
        `Could not read ${missingTracks.length} of ${audiobook.tracks.length} audiobook track(s) from storage. ` +
        `If your audio is stored in a Local Audio Folder, please allow folder access when prompted (or reconnect your folder in Reader Settings) and try exporting again.`
      );
    }

    const { bySentenceId, bookId: _bid, ...cleanManifest } = audiobook;
    zip.file('audiobook/sync.json', JSON.stringify(cleanManifest), { compression: 'DEFLATE' });
  }

  zip.file(
    'bilingual_manifest.json',
    JSON.stringify(
      {
        format: 'bilingual-edition',
        version: 1,
        title,
        author: meta?.author || '',
        translationType: meta?.translationType || 'human',
        audioClipCount: packedClipCount,
        audiobookTrackCount: packedTrackCount,
        audiobookSentenceCount: packedTrackCount > 0 ? (audiobook?.sentenceCount || 0) : 0,
        audioBytes,
        exportedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    { compression: 'DEFLATE' }
  );

  if (onProgress) onProgress(75, 'Finalizing .be bundle...');
  const rawBlob = await zip.generateAsync({ type: 'blob' });
  // Use application/octet-stream so browsers & Android preserve the `.be` extension cleanly
  const beBlob = new Blob([rawBlob], { type: 'application/octet-stream' });

  if (onProgress) onProgress(100, 'Ready!');
  return {
    blob: beBlob,
    filename,
    audioCount: packedClipCount,
    audiobookTrackCount: packedTrackCount,
    audioBytes,
    totalBytes: beBlob.size,
  };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Downloads a `.be` bundle on Web, or writes to Cache & opens the native Android Share sheet
 * (with automatic fallback to saving in Download/BilingualEditions/).
 */
export async function shareOrDownloadBeBundle(blob, filename, title = 'Bilingual Edition') {
  const isNative = typeof Capacitor !== 'undefined' && Boolean(Capacitor.isNativePlatform?.());
  if (isNative) {
    try {
      const [{ Filesystem, Directory }, { Share }] = await Promise.all([
        import('@capacitor/filesystem'),
        import('@capacitor/share'),
      ]);
      const base64Data = await blobToBase64(blob);
      const written = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });
      await Share.share({
        title: filename,
        text: `${title} (.be Bilingual Edition bundle)`,
        url: written.uri,
        dialogTitle: 'Export Bilingual Edition (.be)',
      });
      return { shared: true, filename };
    } catch (err) {
      console.warn('[Export .be] Native Share fallback to Downloads folder:', err);
      try {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const base64Data = await blobToBase64(blob);
        const targetDir = Directory.Downloads || Directory.Documents;
        await Filesystem.writeFile({
          path: `BilingualEditions/${filename}`,
          data: base64Data,
          directory: targetDir,
          recursive: true,
        });
        return { savedToDownloads: true, filename };
      } catch (fsErr) {
        console.warn('[Export .be] Native Downloads write failed, falling back to browser download:', fsErr);
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2500);
  return { downloaded: true, filename };
}
