import JSZip from 'jszip';
import { db } from '../db';
import { STORE_API_BASE_URL, getAuthState } from './ReaderAuthService';
import { setCachedAiCreditBalance } from './AiCreditService';
import {
  buildAudioClipKey,
  encodePcm16ToMp3Blob,
  formatAudioBytes,
  requestPersistentStorageBestEffort,
  checkStorageQuotaForBytes,
  saveAudiobookTrackBlob,
  deleteBookAudiobookTracks,
  getLocalAudioFolderStatus,
} from './TtsAudioCacheService';

export const FAQ_DRM_FREE_URL = 'https://bilingualedition.com/faq/';
export const WHISPER_RAW_USD_PER_MIN = 0.006;
export const DEFAULT_AI_MARKUP = 2.0;
export const ALIGNER_BACKEND_URL = 'https://bilingual-epub-generator-622300804783.us-central1.run.app';

const AUDIO_EXT_RE = /\.(mp3|m4b|m4a|ogg|opus|wav|flac|aac|webm)$/i;
const UPLOAD_CHUNK_BYTES = 14 * 1024 * 1024; // 14 MB per request (safe under Cloud Run 32 MB HTTP/1.1 cap)
const UPLOAD_CONCURRENCY = 4;
const DOWNLOAD_CONCURRENCY = 4;
const ACTIVE_AB_JOB_PREFIX = 'be_active_ab_job_v1_';

const TASHKEEL_RE = /[\u064B-\u065F\u0670\u0640]/g;
const NON_WORD_RE = /[^\p{L}\p{N}]+/gu;

function normalizeBookId(bookId) {
  const n = Number(bookId);
  return Number.isNaN(n) ? bookId : n;
}

function normalizeToken(word = '') {
  return String(word || '')
    .normalize('NFKC')
    .replace(TASHKEEL_RE, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(NON_WORD_RE, '')
    .toLowerCase()
    .trim();
}

function tokenizeSentence(text = '') {
  return String(text || '')
    .split(/\s+/)
    .map((raw) => ({ raw, norm: normalizeToken(raw) }))
    .filter((t) => t.norm.length > 0);
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  if (Math.abs(la - lb) > 4) return Math.abs(la - lb);
  const prev = new Array(lb + 1);
  const curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= lb; j++) prev[j] = curr[j];
  }
  return prev[lb];
}

function wordSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1.0;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen <= 1) return 0;
  if ((a.startsWith('و') && a.slice(1) === b) || (b.startsWith('و') && b.slice(1) === a)) return 0.85;
  if ((a.startsWith('ال') && a.slice(2) === b) || (b.startsWith('ال') && b.slice(2) === a)) return 0.82;
  const dist = levenshtein(a, b);
  const sim = 1 - dist / maxLen;
  return sim >= 0.6 ? sim : 0;
}

/**
 * Extracts ISBN, title, author, and source language directly from an EPUB Blob/ArrayBuffer
 * so we can check D1 for an available human-read audiobook.
 */
export async function extractEpubLookupMeta(epubData) {
  if (!epubData) return { isbn: '', title: '', author: '', lang: '' };
  try {
    const zip = await JSZip.loadAsync(epubData);
    const opfName = Object.keys(zip.files).find((n) => n.toLowerCase().endsWith('.opf'));
    if (!opfName) return { isbn: '', title: '', author: '', lang: '' };
    const opfXml = await zip.files[opfName].async('string');

    let isbn = '';
    const idRe = /<dc:identifier\b[^>]*>([\s\S]*?)<\/dc:identifier>/gi;
    let m;
    while ((m = idRe.exec(opfXml)) !== null) {
      const raw = String(m[1] || '').replace(/<[^>]+>/g, '').trim();
      const digits = raw.replace(/[^0-9Xx]/g, '').toUpperCase();
      if (/^(978|979)\d{10}$/.test(digits)) {
        isbn = digits;
        break;
      }
      if (!isbn && /^\d{9}[0-9X]$/.test(digits)) {
        isbn = digits;
      }
    }

    const titleMatch = opfXml.match(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i);
    const authorMatch = opfXml.match(/<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/i);
    const langMatch = opfXml.match(/<dc:language\b[^>]*>([\s\S]*?)<\/dc:language>/i);

    const cleanXml = (s) =>
      String(s || '')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();

    return {
      isbn,
      title: titleMatch ? cleanXml(titleMatch[1]) : '',
      author: authorMatch ? cleanXml(authorMatch[1]) : '',
      lang: langMatch ? cleanXml(langMatch[1]).toLowerCase().split(/[-_]/)[0] : '',
    };
  } catch (err) {
    console.warn('[AudiobookLookup] Failed reading EPUB OPF metadata:', err);
    return { isbn: '', title: '', author: '', lang: '' };
  }
}

/**
 * Checks D1 via EBookStore worker for an available human-read audiobook matching this book.
 */
export async function checkAudiobookAvailability({ bookId, isbn = '', title = '', lang = '' } = {}) {
  const cleanIsbn = String(isbn || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  const cleanTitle = String(title || '').trim();
  const cleanLang = String(lang || '').trim().toLowerCase().split(/[-_]/)[0];

  if (!cleanIsbn && !cleanTitle) {
    return { found: false, has_audiobook: false };
  }

  const cacheKey = `be_ab_check_v1_${bookId || ''}_${cleanIsbn || cleanTitle}_${cleanLang}`;
  try {
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);
  } catch (_) {}

  const params = new URLSearchParams();
  if (cleanIsbn) params.set('isbn', cleanIsbn);
  if (cleanTitle) params.set('title', cleanTitle);
  if (cleanLang) params.set('lang', cleanLang);

  const resp = await fetch(`${STORE_API_BASE_URL}/api/books/audiobook-check?${params.toString()}`);
  if (!resp.ok) {
    return { found: false, has_audiobook: false };
  }
  const data = await resp.json().catch(() => ({ found: false, has_audiobook: false }));
  try {
    sessionStorage.setItem(cacheKey, JSON.stringify(data));
  } catch (_) {}
  return data;
}

export function estimateAlignmentCostUsd(totalSeconds, markupMultiplier = DEFAULT_AI_MARKUP) {
  const sec = Number(totalSeconds) || 0;
  if (sec <= 0) return 0;
  const raw = (sec / 60) * WHISPER_RAW_USD_PER_MIN;
  const display = raw * (Number(markupMultiplier) || DEFAULT_AI_MARKUP);
  return Math.max(0.01, Number(display.toFixed(2)));
}

function probeSingleFileDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    let settled = false;

    const finish = (sec) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.src = '';
      URL.revokeObjectURL(url);
      // Fallback estimate (~64 kbps = 8000 B/s) if browser cannot read metadata (e.g. exotic container)
      const safeDur = Number.isFinite(sec) && sec > 0 ? sec : Math.max(1, file.size / 8000);
      resolve(safeDur);
    };

    const timer = setTimeout(() => finish(NaN), 4500);
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish(NaN);
    audio.src = url;
  });
}

/**
 * Filters, naturally sorts, and probes durations of selected DRM-free audiobook files.
 */
export async function probeSelectedAudioFiles(fileList) {
  const rawArr = Array.from(fileList || []).filter((f) => f && f.name && AUDIO_EXT_RE.test(f.name));
  rawArr.sort((a, b) => {
    const ka = a.webkitRelativePath || a.name;
    const kb = b.webkitRelativePath || b.name;
    return ka.localeCompare(kb, undefined, { numeric: true, sensitivity: 'base' });
  });

  const tracks = [];
  let totalSeconds = 0;
  for (let i = 0; i < rawArr.length; i++) {
    const file = rawArr[i];
    const durationSec = await probeSingleFileDuration(file);
    totalSeconds += durationSec;
    tracks.push({
      file,
      name: file.name,
      sizeBytes: file.size || 0,
      durationSec,
    });
  }

  return {
    tracks,
    totalSeconds,
    totalMinutes: totalSeconds / 60,
  };
}

// --- Client-side audio chunking for large (>19 MB) or non-standard audio files ---
async function sliceLargeAudioToMp3Chunks(file, chunkLenSec = 720) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!AudioCtx || !OfflineCtx) {
    throw new Error(`"${file.name}" exceeds 19 MB and this browser cannot resample it client-side.`);
  }

  const ab = await file.arrayBuffer();
  const ctx = new AudioCtx();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(ab);
  } finally {
    try { await ctx.close(); } catch (_) {}
  }

  const targetRate = 16000;
  const totalSec = decoded.duration;
  const chunks = [];
  const numChunks = Math.max(1, Math.ceil(totalSec / chunkLenSec));

  for (let c = 0; c < numChunks; c++) {
    const startSec = c * chunkLenSec;
    const durSec = Math.min(chunkLenSec, totalSec - startSec);
    if (durSec <= 0.2) continue;

    const frameCount = Math.max(1, Math.ceil(durSec * targetRate));
    const offline = new OfflineCtx(1, frameCount, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0, startSec, durSec);
    const rendered = await offline.startRendering();
    const floatData = rendered.getChannelData(0);

    const pcm16 = new Int16Array(floatData.length);
    for (let i = 0; i < floatData.length; i++) {
      const s = Math.max(-1, Math.min(1, floatData[i]));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }

    const mp3Blob = await encodePcm16ToMp3Blob(pcm16.buffer, targetRate, 32);
    chunks.push({
      blob: mp3Blob,
      filename: `chunk_${c}.mp3`,
      offsetSec: startSec,
      durationSec: durSec,
    });
    await new Promise((r) => setTimeout(r, 0));
  }

  return chunks;
}

async function transcribeChunkViaWorker({ blob, filename, language, durationSec }) {
  const auth = getAuthState();
  if (!auth || !auth.isAuthenticated || !auth.token) {
    const err = new Error('Please sign in to align audiobooks with your AI Credits.');
    err.code = 'AUTH_REQUIRED';
    throw err;
  }

  const form = new FormData();
  form.append('file', blob, filename);
  if (language) form.append('language', language);
  form.append('duration_sec', String(Math.max(1, Math.round(durationSec || 60))));

  const resp = await fetch(`${STORE_API_BASE_URL}/api/ai/transcribe`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}` },
    body: form,
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data.error || `Transcription failed (HTTP ${resp.status})`);
    if (resp.status === 402 || data.code === 'AI_CREDIT_EXHAUSTED') {
      err.code = 'AI_CREDIT_EXHAUSTED';
      err.balance_usd = data.balance_usd;
      err.required_usd = data.required_usd;
    } else if (resp.status === 401) {
      err.code = 'AUTH_REQUIRED';
    }
    throw err;
  }

  if (typeof data.balance_usd === 'number') {
    setCachedAiCreditBalance({ balance_usd: data.balance_usd, exhausted: data.balance_usd <= 0.0001 });
  }
  return data;
}

// --- Extract Ordered Book Sentences from EPUB ---
async function extractBookSentencesFromEpub(epubData) {
  const epubZip = await JSZip.loadAsync(epubData);
  const opfName = Object.keys(epubZip.files).find((n) => n.toLowerCase().endsWith('.opf'));
  const opfXml = opfName ? await epubZip.files[opfName].async('string') : '';
  const opfDir = opfName && opfName.includes('/') ? opfName.slice(0, opfName.lastIndexOf('/') + 1) : '';

  const langMatch = opfXml.match(/<dc:language\b[^>]*>([^<]+)<\/dc:language>/i);
  const language = langMatch ? langMatch[1].trim().split(/[-_]/)[0].toLowerCase() : '';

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

  const sentences = [];
  const bookWords = [];

  for (let chIdx = 0; chIdx < spineHrefs.length; chIdx++) {
    const href = spineHrefs[chIdx];
    const file = epubZip.files[href];
    if (!file) continue;
    const html = await file.async('string');
    const sRe = /<span\b[^>]*class=["'][^"']*\bsrc\b[^"']*["'][^>]*id=["']([^"']+)["'][^>]*>([\s\S]*?)<\/span>|<span\b[^>]*id=["']([^"']+)["'][^>]*class=["'][^"']*\bsrc\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi;
    let m;
    while ((m = sRe.exec(html)) !== null) {
      const id = m[1] || m[3];
      const text = (m[2] || m[4] || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
      const tokens = tokenizeSentence(text);
      if (tokens.length === 0) continue;

      const sentIdx = sentences.length;
      const wordStart = bookWords.length;
      for (const tok of tokens) {
        bookWords.push({ norm: tok.norm, raw: tok.raw, sentIdx });
      }
      sentences.push({
        sentIdx,
        chIdx,
        href,
        id,
        key: buildAudioClipKey(href, id),
        text,
        wordStart,
        wordEnd: bookWords.length - 1,
        wordCount: tokens.length,
      });
    }
  }

  return { language, sentences, bookWords };
}

// --- Global Monotonic Anchor + Banded Fuzzy DP Aligner ---
function longestIncreasingAnchors(pairs) {
  if (pairs.length === 0) return [];
  const tails = [];
  const prev = new Array(pairs.length).fill(-1);

  for (let i = 0; i < pairs.length; i++) {
    const aIdx = pairs[i].audioIdx;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]].audioIdx < aIdx) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }

  const lis = [];
  let cur = tails[tails.length - 1];
  while (cur !== -1) {
    lis.push(pairs[cur]);
    cur = prev[cur];
  }
  lis.reverse();
  return lis;
}

function findGlobalAnchors(bookWords, audioWords) {
  const buildNgramMap = (arr, n) => {
    const map = new Map();
    for (let i = 0; i <= arr.length - n; i++) {
      let key = arr[i].norm;
      for (let k = 1; k < n; k++) key += ' ' + arr[i + k].norm;
      const list = map.get(key);
      if (!list) map.set(key, [i]);
      else if (list.length < 4) list.push(i);
    }
    return map;
  };

  const b3 = buildNgramMap(bookWords, 3);
  const a3 = buildNgramMap(audioWords, 3);
  const rawMatches = [];
  for (const [ng, bList] of b3.entries()) {
    if (bList.length !== 1) continue;
    const aList = a3.get(ng);
    if (!aList || aList.length !== 1) continue;
    rawMatches.push({ bookIdx: bList[0], audioIdx: aList[0] });
  }

  const b4 = buildNgramMap(bookWords, 4);
  const a4 = buildNgramMap(audioWords, 4);
  const seenBook = new Set(rawMatches.map((m) => m.bookIdx));
  for (const [ng, bList] of b4.entries()) {
    if (bList.length !== 1 || seenBook.has(bList[0])) continue;
    const aList = a4.get(ng);
    if (!aList || aList.length !== 1) continue;
    rawMatches.push({ bookIdx: bList[0], audioIdx: aList[0] });
  }

  rawMatches.sort((x, y) => x.bookIdx - y.bookIdx);
  const monotonic = longestIncreasingAnchors(rawMatches);

  const clean = [];
  for (const anc of monotonic) {
    if (clean.length === 0) {
      clean.push(anc);
      continue;
    }
    const prev = clean[clean.length - 1];
    const db = anc.bookIdx - prev.bookIdx;
    const da = anc.audioIdx - prev.audioIdx;
    if (db <= 0 || da <= 0) continue;
    if (db >= 15 && (da / db < 0.05 || da / db > 15)) continue;
    clean.push(anc);
  }
  return clean;
}

function alignWindowDP(bookWords, bStart, bEnd, audioWords, aStart, aEnd, wordToAudio) {
  const n = bEnd - bStart;
  const m = aEnd - aStart;
  if (n <= 0 || m <= 0) return;

  if (n * m > 3_500_000) {
    const subB2 = new Map();
    for (let i = bStart; i < bEnd - 1; i++) {
      const k = bookWords[i].norm + ' ' + bookWords[i + 1].norm;
      const l = subB2.get(k);
      if (!l) subB2.set(k, [i]);
      else if (l.length < 3) l.push(i);
    }
    const subA2 = new Map();
    for (let j = aStart; j < aEnd - 1; j++) {
      const k = audioWords[j].norm + ' ' + audioWords[j + 1].norm;
      const l = subA2.get(k);
      if (!l) subA2.set(k, [j]);
      else if (l.length < 3) l.push(j);
    }
    const subPairs = [];
    for (const [k, bl] of subB2.entries()) {
      if (bl.length !== 1) continue;
      const al = subA2.get(k);
      if (!al || al.length !== 1) continue;
      subPairs.push({ bookIdx: bl[0], audioIdx: al[0] });
    }
    subPairs.sort((x, y) => x.bookIdx - y.bookIdx);
    const subLis = longestIncreasingAnchors(subPairs);
    if (subLis.length > 0) {
      let pb = bStart;
      let pa = aStart;
      for (const sp of subLis) {
        wordToAudio[sp.bookIdx] = sp.audioIdx;
        if (sp.bookIdx + 1 < bEnd && sp.audioIdx + 1 < aEnd) {
          wordToAudio[sp.bookIdx + 1] = sp.audioIdx + 1;
        }
        alignWindowDP(bookWords, pb, sp.bookIdx, audioWords, pa, sp.audioIdx, wordToAudio);
        pb = sp.bookIdx + 2;
        pa = sp.audioIdx + 2;
      }
      alignWindowDP(bookWords, pb, bEnd, audioWords, pa, aEnd, wordToAudio);
    }
    return;
  }

  const cols = m + 1;
  const score = new Float32Array((n + 1) * cols);
  const trace = new Uint8Array((n + 1) * cols);
  const GAP_BOOK = -0.35;
  const GAP_AUDIO = -0.25;

  for (let i = 1; i <= n; i++) {
    score[i * cols] = i * GAP_BOOK;
    trace[i * cols] = 2;
  }
  for (let j = 1; j <= m; j++) {
    score[j] = j * GAP_AUDIO;
    trace[j] = 3;
  }

  for (let i = 1; i <= n; i++) {
    const bw = bookWords[bStart + i - 1].norm;
    const rowOff = i * cols;
    const prevOff = (i - 1) * cols;
    for (let j = 1; j <= m; j++) {
      const aw = audioWords[aStart + j - 1].norm;
      const sim = wordSimilarity(bw, aw);
      const diagScore = score[prevOff + j - 1] + (sim > 0 ? sim * 2.0 : -0.9);
      const upScore = score[prevOff + j] + GAP_BOOK;
      const leftScore = score[rowOff + j - 1] + GAP_AUDIO;

      if (diagScore >= upScore && diagScore >= leftScore) {
        score[rowOff + j] = diagScore;
        trace[rowOff + j] = 1;
      } else if (upScore >= leftScore) {
        score[rowOff + j] = upScore;
        trace[rowOff + j] = 2;
      } else {
        score[rowOff + j] = leftScore;
        trace[rowOff + j] = 3;
      }
    }
  }

  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const t = trace[i * cols + j];
    if (t === 1) {
      const bw = bookWords[bStart + i - 1].norm;
      const aw = audioWords[aStart + j - 1].norm;
      if (wordSimilarity(bw, aw) >= 0.6) {
        wordToAudio[bStart + i - 1] = aStart + j - 1;
      }
      i--;
      j--;
    } else if (t === 2) {
      i--;
    } else {
      j--;
    }
  }
}

async function alignBookWordsToAudioWords(bookWords, sentences, audioWords, tracksMeta) {
  const anchors = findGlobalAnchors(bookWords, audioWords);
  const wordToAudio = new Int32Array(bookWords.length).fill(-1);

  for (const anc of anchors) {
    for (let k = 0; k < 3; k++) {
      if (anc.bookIdx + k < bookWords.length && anc.audioIdx + k < audioWords.length) {
        if (bookWords[anc.bookIdx + k].norm === audioWords[anc.audioIdx + k].norm) {
          wordToAudio[anc.bookIdx + k] = anc.audioIdx + k;
        }
      }
    }
  }

  if (anchors.length > 0) {
    const first = anchors[0];
    alignWindowDP(
      bookWords,
      Math.max(0, first.bookIdx - 400),
      first.bookIdx,
      audioWords,
      Math.max(0, first.audioIdx - 400),
      first.audioIdx,
      wordToAudio
    );

    for (let k = 0; k < anchors.length - 1; k++) {
      const a = anchors[k];
      const b = anchors[k + 1];
      alignWindowDP(bookWords, a.bookIdx + 3, b.bookIdx, audioWords, a.audioIdx + 3, b.audioIdx, wordToAudio);
      if (k % 200 === 0) await new Promise((r) => setTimeout(r, 0));
    }

    const last = anchors[anchors.length - 1];
    alignWindowDP(
      bookWords,
      last.bookIdx + 3,
      Math.min(bookWords.length, last.bookIdx + 400),
      audioWords,
      last.audioIdx + 3,
      Math.min(audioWords.length, last.audioIdx + 400),
      wordToAudio
    );
  }

  const sentTimings = new Array(sentences.length).fill(null);
  for (let si = 0; si < sentences.length; si++) {
    const sent = sentences[si];
    const matched = [];
    for (let wi = sent.wordStart; wi <= sent.wordEnd; wi++) {
      if (wordToAudio[wi] !== -1) matched.push(wordToAudio[wi]);
    }
    if (matched.length === 0) continue;

    const firstAw = audioWords[matched[0]];
    const lastAw = audioWords[matched[matched.length - 1]];
    const trackIdx = firstAw.trackIdx;
    const startSec = firstAw.start;
    const endSec = lastAw.trackIdx === trackIdx ? lastAw.end : tracksMeta[trackIdx].durationSec;

    sentTimings[si] = {
      t: trackIdx,
      s: Number(startSec.toFixed(2)),
      e: Number(Math.max(startSec + 0.15, endSec).toFixed(2)),
      conf: Number((matched.length / sent.wordCount).toFixed(2)),
      matchedWords: matched.length,
    };
  }

  // Filter isolated low-confidence orphan matches (e.g. stray Copyright/Credits word overlap)
  for (let si = 0; si < sentences.length; si++) {
    const cur = sentTimings[si];
    if (!cur) continue;
    const hasNearby =
      (si > 0 && sentTimings[si - 1]) ||
      (si > 1 && sentTimings[si - 2]) ||
      (si + 1 < sentences.length && sentTimings[si + 1]) ||
      (si + 2 < sentences.length && sentTimings[si + 2]);
    if (!hasNearby && cur.matchedWords <= 2 && cur.conf < 0.6) {
      sentTimings[si] = null;
    }
  }

  // Interpolate short gaps (<= 3 sentences) between aligned neighbors on the same track
  for (let si = 0; si < sentences.length; si++) {
    if (sentTimings[si]) continue;
    let prev = si - 1;
    while (prev >= 0 && !sentTimings[prev]) prev--;
    let next = si + 1;
    while (next < sentences.length && !sentTimings[next]) next++;
    if (prev >= 0 && next < sentences.length && next - prev - 1 <= 3) {
      const pT = sentTimings[prev];
      const nT = sentTimings[next];
      if (pT.t === nT.t && nT.s > pT.e && nT.s - pT.e <= 25) {
        const gapWords = sentences.slice(prev + 1, next).reduce((a, x) => a + x.wordCount, 0);
        let curStart = pT.e;
        const totalDur = nT.s - pT.e;
        for (let k = prev + 1; k < next; k++) {
          const share = gapWords > 0 ? (sentences[k].wordCount / gapWords) * totalDur : totalDur / (next - prev - 1);
          const segEnd = k === next - 1 ? nT.s : curStart + share;
          sentTimings[k] = {
            t: pT.t,
            s: Number(curStart.toFixed(2)),
            e: Number(Math.max(curStart + 0.1, segEnd).toFixed(2)),
            conf: 0.4,
            matchedWords: 0,
          };
          curStart = segEnd;
        }
      }
    }
  }

  // Smooth consecutive sentence boundaries on the same track
  for (let si = 0; si < sentences.length - 1; si++) {
    const a = sentTimings[si];
    const b = sentTimings[si + 1];
    if (a && b && a.t === b.t) {
      if (a.e > b.s) {
        const mid = Number(((a.e + b.s) / 2).toFixed(2));
        a.e = mid;
        b.s = mid;
      } else if (b.s - a.e <= 1.2) {
        a.e = b.s;
      }
    }
  }

  return sentTimings;
}

function buildTrackTranscriptCacheKey(tr, lang = '') {
  const cleanLang = String(lang || '').toLowerCase().split(/[-_]/)[0];
  const size = Number(tr?.sizeBytes || tr?.file?.size || 0);
  const lm = Number(tr?.file?.lastModified || 0);
  return `ab_track_v1_${cleanLang}_${tr?.name || 'track'}_${size}_${lm}`;
}

function buildChunkTranscriptCacheKey(tr, lang = '', chunkIdx = 0, totalChunks = 1) {
  return `${buildTrackTranscriptCacheKey(tr, lang)}_c${chunkIdx}_of_${totalChunks}`;
}

async function getCachedTranscriptWords(cacheKey) {
  try {
    const rec = await db.audiobookTranscriptCache.get(cacheKey);
    if (rec && Array.isArray(rec.words) && rec.words.length > 0) {
      return rec.words;
    }
  } catch (_) {}
  return null;
}

async function saveCachedTranscriptWords(cacheKey, bookId, words) {
  if (!cacheKey || !Array.isArray(words) || words.length === 0) return;
  try {
    await db.audiobookTranscriptCache.put({
      cacheKey,
      bookId: normalizeBookId(bookId),
      words,
      updatedAt: Date.now(),
    });
  } catch (err) {
    // Non-fatal: never abort alignment if transcript cache write fails
    console.warn('[AudiobookAlign] Transcript cache write warning:', err);
  }
}

async function pruneOldTranscriptCache(maxAgeMs = 14 * 24 * 60 * 60 * 1000) {
  try {
    const cutoff = Date.now() - maxAgeMs;
    await db.audiobookTranscriptCache.where('updatedAt').below(cutoff).delete();
  } catch (_) {}
}

/**
 * Checks how many of the selected audio tracks already have cached Whisper transcripts
 * on this device so resuming after an interrupted alignment costs $0.00 for cached tracks.
 */
export async function inspectCachedTranscripts(audioTracks = [], language = '') {
  if (!Array.isArray(audioTracks) || audioTracks.length === 0) {
    return { cachedTrackCount: 0, totalTracks: 0, uncachedSeconds: 0 };
  }
  const effectiveLang = String(language || '').toLowerCase().split(/[-_]/)[0];
  let cachedTrackCount = 0;
  let uncachedSeconds = 0;
  for (const tr of audioTracks) {
    const key = buildTrackTranscriptCacheKey(tr, effectiveLang);
    const cached = await getCachedTranscriptWords(key);
    if (cached) {
      cachedTrackCount += 1;
    } else {
      uncachedSeconds += Number(tr.durationSec) || 0;
    }
  }
  return { cachedTrackCount, totalTracks: audioTracks.length, uncachedSeconds };
}

function createAbortError(msg = 'Audiobook alignment cancelled.') {
  const err = new Error(msg);
  err.code = 'CANCELLED';
  err.name = 'AbortError';
  return err;
}

function activeJobStorageKey(bookId) {
  return `${ACTIVE_AB_JOB_PREFIX}${normalizeBookId(bookId)}`;
}

export function getActiveAudiobookJob(bookId) {
  if (!bookId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(activeJobStorageKey(bookId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.jobId || !parsed.downloadToken) return null;
    // Expire stale local references older than 24h
    if (parsed.startedAt && Date.now() - parsed.startedAt > 24 * 60 * 60 * 1000) {
      localStorage.removeItem(activeJobStorageKey(bookId));
      return null;
    }
    return parsed;
  } catch (_) {
    return null;
  }
}

export function saveActiveAudiobookJob(bookId, jobObj) {
  if (!bookId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(activeJobStorageKey(bookId), JSON.stringify({
      ...jobObj,
      bookId: normalizeBookId(bookId),
      startedAt: jobObj.startedAt || Date.now(),
    }));
  } catch (_) {}
}

export function clearActiveAudiobookJob(bookId) {
  if (!bookId || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(activeJobStorageKey(bookId));
  } catch (_) {}
}

export async function cancelServerAudiobookJob(jobId, downloadToken) {
  if (!jobId || !downloadToken) return false;
  try {
    await fetch(
      `${ALIGNER_BACKEND_URL}/api/audiobook/cancel/${encodeURIComponent(jobId)}?token=${encodeURIComponent(downloadToken)}`,
      { method: 'POST' }
    );
    return true;
  } catch (_) {
    return false;
  }
}

async function runWithConcurrency(items, concurrency, workerFn, signal = null) {
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      if (signal?.aborted) throw createAbortError();
      const idx = cursor++;
      await workerFn(items[idx], idx);
    }
  };
  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => runWorker());
  await Promise.all(workers);
}

async function sleepAbortable(ms, signal = null) {
  if (signal?.aborted) throw createAbortError();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Polls an existing server-side audiobook job until completion, then downloads the compact
 * 48 kbps mono MP3 tracks + sync.json directly to device storage (Capacitor FS / OPFS / Chunked IDB)
 * and cleans up temporary cloud files immediately.
 */
export async function resumeServerAudiobookJob({
  bookId,
  jobId,
  downloadToken,
  signal = null,
  onProgress = null,
  onBalanceUpdate = null,
}) {
  if (!bookId || !jobId || !downloadToken) {
    throw new Error('Missing audiobook job reference.');
  }

  let serverStatus = null;
  let consecutivePollErrors = 0;

  while (true) {
    if (signal?.aborted) {
      await cancelServerAudiobookJob(jobId, downloadToken);
      clearActiveAudiobookJob(bookId);
      throw createAbortError();
    }

    try {
      const resp = await fetch(`${ALIGNER_BACKEND_URL}/job-status/${encodeURIComponent(jobId)}`, { signal });
      if (!resp.ok) {
        if (resp.status === 404) {
          clearActiveAudiobookJob(bookId);
          throw new Error('Cloud audiobook job expired or was not found. Please start a new alignment.');
        }
        throw new Error(`Status check failed (HTTP ${resp.status})`);
      }
      serverStatus = await resp.json();
      consecutivePollErrors = 0;
    } catch (err) {
      if (err?.name === 'AbortError' || err?.code === 'CANCELLED' || signal?.aborted) {
        await cancelServerAudiobookJob(jobId, downloadToken);
        clearActiveAudiobookJob(bookId);
        throw createAbortError();
      }
      consecutivePollErrors += 1;
      if (consecutivePollErrors >= 8) {
        throw new Error(`Lost connection while checking cloud job status: ${err?.message || 'Network error'}`);
      }
      await sleepAbortable(3000, signal);
      continue;
    }

    const st = String(serverStatus?.status || '').toLowerCase();
    const srvPct = Number(serverStatus?.progress) || 0;
    const srvMsg = serverStatus?.message || 'Processing audiobook in cloud...';

    if (st === 'completed') {
      if (onProgress) onProgress(86, 'Cloud alignment complete! Downloading compact 48 kbps tracks...');
      break;
    }
    if (st === 'cancelled') {
      clearActiveAudiobookJob(bookId);
      throw createAbortError('Audiobook alignment was cancelled.');
    }
    if (st === 'failed') {
      clearActiveAudiobookJob(bookId);
      throw new Error(serverStatus?.error || serverStatus?.message || 'Server audiobook alignment failed.');
    }

    // Map server 12..100% -> UI 32..85%
    const uiPct = Math.min(85, Math.max(32, 32 + Math.round((Math.max(0, srvPct - 12) / 88) * 53)));
    if (onProgress) {
      onProgress(uiPct, srvMsg);
    }
    await sleepAbortable(2500, signal);
  }

  // 1. Download sync.json manifest
  const manifestResp = await fetch(
    `${ALIGNER_BACKEND_URL}/api/audiobook/manifest/${encodeURIComponent(jobId)}?token=${encodeURIComponent(downloadToken)}`,
    { signal }
  );
  if (!manifestResp.ok) {
    throw new Error(`Could not download audiobook sync manifest (HTTP ${manifestResp.status}).`);
  }
  const manifest = await manifestResp.json();
  const tracksMeta = Array.isArray(manifest.tracks) ? manifest.tracks : [];
  if (tracksMeta.length === 0 || !manifest.sentences || Object.keys(manifest.sentences).length === 0) {
    clearActiveAudiobookJob(bookId);
    throw new Error('Server returned an empty audiobook manifest.');
  }

  if (typeof manifest.balance_usd === 'number' && onBalanceUpdate) {
    onBalanceUpdate(manifest.balance_usd);
    setCachedAiCreditBalance({ balance_usd: manifest.balance_usd, exhausted: manifest.balance_usd <= 0.0001 });
  }

  // 2. Request persistent storage & check browser quota only when not saving directly to Native FS or Desktop Local Folder
  await requestPersistentStorageBestEffort();
  const compactBytes = Number(manifest.totalBytes) || 0;
  const folderStat = await getLocalAudioFolderStatus();
  if (!folderStat.connected) {
    const quotaCheck = await checkStorageQuotaForBytes(compactBytes);
    if (quotaCheck.supported && !quotaCheck.ok) {
      throw new Error(
        `Not enough browser storage to download the compact ${formatAudioBytes(compactBytes)} audiobook ` +
        `(available: ${formatAudioBytes(quotaCheck.available)}). Connect a Local Storage Folder in Settings or free space, ` +
        `then reopen this book to finish downloading at $0.00 cost.`
      );
    }
  }

  // 3. Stream-download compact 64 kbps AAC (.m4a) tracks in parallel directly to Native FS / Local Folder / OPFS
  const normBookId = normalizeBookId(bookId);
  await deleteBookAudiobookTracks(normBookId);

  let downloadedCount = 0;
  let totalSavedBytes = 0;

  try {
    await runWithConcurrency(
      tracksMeta,
      DOWNLOAD_CONCURRENCY,
      async (tr) => {
        let trackBlob = null;
        let lastErr = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          if (signal?.aborted) throw createAbortError();
          try {
            const trResp = await fetch(
              `${ALIGNER_BACKEND_URL}/api/audiobook/track/${encodeURIComponent(jobId)}/${encodeURIComponent(tr.id)}?token=${encodeURIComponent(downloadToken)}`,
              { signal }
            );
            if (!trResp.ok) throw new Error(`HTTP ${trResp.status}`);
            trackBlob = await trResp.blob();
            break;
          } catch (e) {
            if (e?.name === 'AbortError' || signal?.aborted) throw createAbortError();
            lastErr = e;
            await sleepAbortable(1200 * (attempt + 1), signal);
          }
        }
        if (!trackBlob || trackBlob.size === 0) {
          throw lastErr || new Error(`Failed downloading track ${tr.id + 1}`);
        }
        const expectedMime =
          tr.mimeType ||
          (String(tr.file || '').toLowerCase().endsWith('.m4a') ? 'audio/mp4' : 'audio/mpeg');
        const typedBlob = trackBlob.type === expectedMime ? trackBlob : trackBlob.slice(0, trackBlob.size, expectedMime);
        const defaultExt = expectedMime === 'audio/mp4' ? 'm4a' : 'mp3';
        await saveAudiobookTrackBlob({
          bookId: normBookId,
          trackId: Number(tr.id),
          file: tr.file || `audiobook/track_${String(Number(tr.id) + 1).padStart(2, '0')}.${defaultExt}`,
          title: tr.title || `Track ${Number(tr.id) + 1}`,
          duration: Number(tr.duration) || 0,
          mimeType: expectedMime,
          blob: typedBlob,
        });
        totalSavedBytes += typedBlob.size;
        downloadedCount += 1;
        const pct = 86 + Math.round((downloadedCount / tracksMeta.length) * 12);
        if (onProgress) {
          onProgress(Math.min(98, pct), `Downloading audio track ${downloadedCount}/${tracksMeta.length}...`);
        }
      },
      signal
    );
  } catch (dlErr) {
    if (dlErr?.name === 'QuotaExceededError' || /quota/i.test(dlErr?.message || '')) {
      throw new Error(
        `Browser storage quota exceeded while saving the compact ${formatAudioBytes(compactBytes)} audiobook. ` +
        `Connect a Local Storage Folder in Settings to save directly to your hard drive, then resume at $0.00 cost.`
      );
    }
    throw dlErr;
  }

  // 4. Save manifest into IndexedDB
  const sentenceCount = Number(manifest.sentenceCount) || Object.keys(manifest.sentences).length;
  await db.audiobooks.put({
    bookId: normBookId,
    version: manifest.version || 1,
    engine: manifest.engine || 'openai-whisper-1',
    granularity: manifest.granularity || 'sentence',
    bitrateKbps: manifest.bitrateKbps || 64,
    tracks: tracksMeta,
    sentenceCount,
    sentences: manifest.sentences,
    totalBytes: totalSavedBytes || compactBytes,
    importedAt: Date.now(),
  });

  // 5. Clear local active job & immediately delete temp files from cloud storage
  clearActiveAudiobookJob(bookId);
  fetch(
    `${ALIGNER_BACKEND_URL}/api/audiobook/cleanup/${encodeURIComponent(jobId)}?token=${encodeURIComponent(downloadToken)}`,
    { method: 'POST' }
  ).catch(() => {});

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('beAudioCacheUpdated', { detail: { bookId: normBookId } }));
  }

  if (onProgress) onProgress(100, `Synced ${sentenceCount.toLocaleString()} sentences!`);
  return {
    sentenceCount,
    totalBookSentences: Number(manifest.totalBookSentences) || sentenceCount,
    trackCount: tracksMeta.length,
    totalBytes: totalSavedBytes || compactBytes,
    totalSizeLabel: formatAudioBytes(totalSavedBytes || compactBytes),
    totalChargedUsd: Number(manifest.charged_display_usd) || 0,
  };
}

/**
 * End-to-end SERVER-SIDE async audiobook alignment:
 *  1) Extracts book sentences locally & authorizes AI Credits BEFORE uploading
 *  2) Uploads raw audio files in parallel (<=14 MB chunks) directly to cloud storage
 *  3) Launches Cloud Run Job (8 vCPUs: FFmpeg 48 kbps mono MP3 + 6x parallel Whisper + sentence aligner)
 *  4) Polls in background (survives phone lock/tab close via localStorage job persistence)
 *  5) Streams compact 48 kbps MP3s (~6x smaller) to Capacitor Native FS / OPFS / Chunked IDB & cleans up cloud
 */
export async function alignAndInstallAudiobook({
  bookId,
  bookTitle = '',
  epubData,
  audioTracks,
  language = '',
  signal = null,
  onProgress = null,
  onBalanceUpdate = null,
  onJobStarted = null,
}) {
  if (!bookId || !epubData) throw new Error('Book data is not loaded yet.');
  if (!Array.isArray(audioTracks) || audioTracks.length === 0) {
    throw new Error('Please select at least one DRM-free audio file.');
  }

  const auth = getAuthState();
  if (!auth || !auth.isAuthenticated || !auth.token) {
    const err = new Error('Please sign in to align audiobooks with your AI Credits.');
    err.code = 'AUTH_REQUIRED';
    throw err;
  }

  if (signal?.aborted) throw createAbortError();
  if (onProgress) onProgress(2, 'Reading book sentences...');
  const { language: epubLang, sentences } = await extractBookSentencesFromEpub(epubData);
  if (sentences.length === 0) {
    throw new Error('No aligned source sentences were found in this book.');
  }
  const effectiveLang = (language || epubLang || '').toLowerCase().split(/[-_]/)[0];
  const totalSeconds = audioTracks.reduce((sum, t) => sum + (Number(t.durationSec) || 0), 0);
  const totalSizeBytes = audioTracks.reduce((sum, t) => sum + (Number(t.sizeBytes) || t.file?.size || 0), 0);

  // 1. Initialize cloud job & verify AI Credits BEFORE uploading any audio
  if (onProgress) onProgress(4, 'Authorizing AI Credits & creating cloud job...');
  const initResp = await fetch(`${ALIGNER_BACKEND_URL}/api/audiobook/init`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      book_title: bookTitle || 'Audiobook',
      language: effectiveLang,
      estimated_duration_sec: Math.max(1, Math.round(totalSeconds)),
      total_size_bytes: totalSizeBytes,
      track_count: audioTracks.length,
      sentences: sentences.map((s) => ({ key: s.key, text: s.text })),
    }),
    signal,
  });

  const initData = await initResp.json().catch(() => ({}));
  if (!initResp.ok) {
    const err = new Error(initData.error || `Could not start cloud alignment (HTTP ${initResp.status})`);
    if (initResp.status === 402 || initData.code === 'AI_CREDIT_EXHAUSTED') {
      err.code = 'AI_CREDIT_EXHAUSTED';
    } else if (initResp.status === 401) {
      err.code = 'AUTH_REQUIRED';
    }
    throw err;
  }

  const { job_id: jobId, download_token: downloadToken } = initData;
  if (typeof initData.balance_usd === 'number' && onBalanceUpdate) {
    onBalanceUpdate(initData.balance_usd);
  }
  if (onJobStarted) onJobStarted({ jobId, downloadToken });

  // 2. Build <=14 MB upload tasks & stream in parallel (4 concurrent uploads)
  const uploadTasks = [];
  const manifestTracks = [];
  for (let ti = 0; ti < audioTracks.length; ti++) {
    const tr = audioTracks[ti];
    const fileSize = tr.file.size || tr.sizeBytes || 0;
    const totalChunks = Math.max(1, Math.ceil(fileSize / UPLOAD_CHUNK_BYTES));
    const ext = (tr.name.split('.').pop() || 'mp3').toLowerCase();
    manifestTracks.push({
      idx: ti,
      name: tr.name,
      ext,
      duration_sec: Number((tr.durationSec || 0).toFixed(2)),
      size_bytes: fileSize,
      total_chunks: totalChunks,
    });
    for (let ci = 0; ci < totalChunks; ci++) {
      const start = ci * UPLOAD_CHUNK_BYTES;
      const end = Math.min(fileSize, start + UPLOAD_CHUNK_BYTES);
      uploadTasks.push({
        trackIdx: ti,
        chunkIdx: ci,
        totalChunks,
        name: tr.name,
        slice: totalChunks === 1 ? tr.file : tr.file.slice(start, end),
      });
    }
  }

  let uploadedChunks = 0;
  if (onProgress) onProgress(5, `Uploading ${audioTracks.length} audio files to cloud server...`);

  try {
    await runWithConcurrency(
      uploadTasks,
      UPLOAD_CONCURRENCY,
      async (task) => {
        let lastErr = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          if (signal?.aborted) throw createAbortError();
          try {
            const form = new FormData();
            form.append('job_id', jobId);
            form.append('download_token', downloadToken);
            form.append('track_idx', String(task.trackIdx));
            form.append('chunk_idx', String(task.chunkIdx));
            form.append('total_chunks', String(task.totalChunks));
            form.append('filename', task.name);
            form.append('file', task.slice, task.name);

            const upResp = await fetch(`${ALIGNER_BACKEND_URL}/api/audiobook/upload-chunk`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${auth.token}` },
              body: form,
              signal,
            });
            if (!upResp.ok) {
              const txt = await upResp.text().catch(() => '');
              throw new Error(`Upload failed (HTTP ${upResp.status}): ${txt.slice(0, 120)}`);
            }
            uploadedChunks += 1;
            const pct = 5 + Math.round((uploadedChunks / uploadTasks.length) * 25);
            if (onProgress) {
              onProgress(
                Math.min(30, pct),
                `Uploading audio to cloud (${uploadedChunks}/${uploadTasks.length})...`
              );
            }
            return;
          } catch (e) {
            if (e?.name === 'AbortError' || e?.code === 'CANCELLED' || signal?.aborted) {
              throw createAbortError();
            }
            lastErr = e;
            await sleepAbortable(1200 * (attempt + 1), signal);
          }
        }
        throw lastErr || new Error(`Failed uploading ${task.name}`);
      },
      signal
    );
  } catch (upErr) {
    if (upErr?.name === 'AbortError' || upErr?.code === 'CANCELLED' || signal?.aborted) {
      await cancelServerAudiobookJob(jobId, downloadToken);
      throw createAbortError();
    }
    throw upErr;
  }

  // 3. Persist active job in localStorage (survives phone lock/tab close!) & start Cloud Run Job
  saveActiveAudiobookJob(bookId, {
    jobId,
    downloadToken,
    bookTitle: bookTitle || 'Audiobook',
    trackCount: audioTracks.length,
    startedAt: Date.now(),
  });

  if (onProgress) onProgress(31, 'Starting cloud FFmpeg + parallel Whisper job...');
  const startResp = await fetch(`${ALIGNER_BACKEND_URL}/api/audiobook/start`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      job_id: jobId,
      download_token: downloadToken,
      tracks: manifestTracks,
    }),
    signal,
  });
  const startData = await startResp.json().catch(() => ({}));
  if (!startResp.ok) {
    clearActiveAudiobookJob(bookId);
    throw new Error(startData.error || `Could not launch cloud alignment job (HTTP ${startResp.status})`);
  }

  // 4. Poll cloud job -> download compact 48 kbps tracks -> install -> cleanup cloud
  return await resumeServerAudiobookJob({
    bookId,
    jobId,
    downloadToken,
    signal,
    onProgress,
    onBalanceUpdate,
  });
}
