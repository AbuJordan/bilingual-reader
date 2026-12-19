import JSZip from 'jszip';
import { db } from '../db';

export const DICT_CDN_BASE = 'https://bilingual-dicts.pages.dev';
const CATALOG_CACHE_KEY = 'be_offline_dict_catalog_v3';
const CATALOG_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const ACTIVE_DICT_PREFIX = 'be_active_dict_';
const PROMPTED_PAIR_PREFIX = 'be_dict_prompted_';

export const LANGUAGE_LABELS = {
  en: 'English', de: 'German', fr: 'French', es: 'Spanish', it: 'Italian',
  pt: 'Portuguese', ru: 'Russian', ar: 'Arabic', zh: 'Chinese', ja: 'Japanese',
  ko: 'Korean', nl: 'Dutch', pl: 'Polish', sv: 'Swedish', tr: 'Turkish',
  el: 'Greek', fi: 'Finnish', cs: 'Czech', hu: 'Hungarian', hi: 'Hindi',
  he: 'Hebrew', uk: 'Ukrainian', vi: 'Vietnamese', fa: 'Persian', no: 'Norwegian',
  da: 'Danish', ro: 'Romanian', id: 'Indonesian', la: 'Latin', ca: 'Catalan',
  hr: 'Croatian', bg: 'Bulgarian', sk: 'Slovak', sl: 'Slovenian', lt: 'Lithuanian',
  sr: 'Serbian', eo: 'Esperanto', sw: 'Swahili', th: 'Thai', af: 'Afrikaans',
};

const TASHKEEL_RE = /[\u064B-\u0652\u0670\u0640]/g;
const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;
const CJK_CHAR_RE = /[\u4E00-\u9FFF]/;
const EDGE_PUNCT_RE = /^[.,/#!$%^&*;:{}=\-_`~()"'«»“”‘’¿¡?،؛\[\]<>。，！？、；：「」『』《》（）【】—…·～]+|[.,/#!$%^&*;:{}=\-_`~()"'«»“”‘’¿¡?،؛\[\]<>。，！？、；：「」『』《》（）【】—…·～]+$/g;

export function normalizeLangCode(code = '') {
  const c = String(code || '').trim().toLowerCase().split(/[-_]/)[0];
  if (c === 'cmn' || c === 'zho') return 'zh';
  if (c === 'deu' || c === 'ger') return 'de';
  if (c === 'fra' || c === 'fre') return 'fr';
  if (c === 'spa') return 'es';
  if (c === 'ara') return 'ar';
  if (c === 'eng') return 'en';
  if (c === 'ita') return 'it';
  if (c === 'por') return 'pt';
  if (c === 'rus') return 'ru';
  if (c === 'jpn') return 'ja';
  if (c === 'kor') return 'ko';
  if (c === 'nld' || c === 'dut') return 'nl';
  if (c === 'pol') return 'pl';
  if (c === 'swe') return 'sv';
  if (c === 'tur') return 'tr';
  if (c === 'ell' || c === 'gre') return 'el';
  if (c === 'fin') return 'fi';
  if (c === 'ces' || c === 'cze') return 'cs';
  if (c === 'hun') return 'hu';
  if (c === 'hin') return 'hi';
  if (c === 'heb' || c === 'iw' || c === 'hebrew') return 'he';
  if (c === 'ukr') return 'uk';
  if (c === 'vie') return 'vi';
  if (c === 'fas' || c === 'per') return 'fa';
  if (c === 'nob' || c === 'nno' || c === 'nor') return 'no';
  if (c === 'dan') return 'da';
  if (c === 'ron' || c === 'rum') return 'ro';
  if (c === 'ind') return 'id';
  if (c === 'lat') return 'la';
  return c || 'en';
}

export function getPairKey(srcLang, tgtLang) {
  return `${normalizeLangCode(srcLang)}-${normalizeLangCode(tgtLang)}`;
}

export function formatPairLabel(srcLang, tgtLang) {
  const s = normalizeLangCode(srcLang);
  const t = normalizeLangCode(tgtLang);
  const sName = LANGUAGE_LABELS[s] || s.toUpperCase();
  const tName = LANGUAGE_LABELS[t] || t.toUpperCase();
  return `${sName} → ${tName}`;
}

export function normalizeLookupWord(word = '') {
  return String(word || '')
    .replace(TASHKEEL_RE, '')
    .replace(EDGE_PUNCT_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeArabicLoose(word = '') {
  return normalizeLookupWord(word)
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
}

function getBucketId(normWord) {
  let h = 2166136261;
  for (let i = 0; i < normWord.length; i++) {
    h ^= normWord.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) & 0xff).toString(16).padStart(2, '0');
}

export function formatDictSize(bytes = 0) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatConciseDefinition(senses = []) {
  if (!Array.isArray(senses) || senses.length === 0) return '';
  const parts = [];
  for (const s of senses.slice(0, 3)) {
    const pos = Array.isArray(s) ? (s[0] || '') : (s.pos || '');
    const glosses = Array.isArray(s) ? (s[1] || []) : (s.glosses || []);
    if (!glosses || glosses.length === 0) continue;
    const top = glosses.slice(0, 3).map((g) => String(g).trim()).filter(Boolean).join('; ');
    if (!top) continue;
    parts.push(pos ? `${pos} ${top}` : top);
  }
  let joined = parts.join(' | ');
  if (joined.length > 180) {
    joined = joined.slice(0, 177).replace(/[\s,;|]+$/, '') + '...';
  }
  return joined;
}

export function getActiveDictionaryIdForPair(srcLang, tgtLang) {
  try {
    return localStorage.getItem(`${ACTIVE_DICT_PREFIX}${getPairKey(srcLang, tgtLang)}`) || null;
  } catch (_) {
    return null;
  }
}

export function setActiveDictionaryIdForPair(srcLang, tgtLang, dictId) {
  const pk = getPairKey(srcLang, tgtLang);
  try {
    if (dictId) {
      localStorage.setItem(`${ACTIVE_DICT_PREFIX}${pk}`, dictId);
      localStorage.setItem(`${PROMPTED_PAIR_PREFIX}${pk}`, 'installed');
    } else {
      localStorage.removeItem(`${ACTIVE_DICT_PREFIX}${pk}`);
    }
  } catch (_) {}
  notifyDictionariesChanged(pk, dictId);
}

export function hasPromptedForPair(srcLang, tgtLang) {
  try {
    return Boolean(localStorage.getItem(`${PROMPTED_PAIR_PREFIX}${getPairKey(srcLang, tgtLang)}`));
  } catch (_) {
    return false;
  }
}

export function markPromptedForPair(srcLang, tgtLang, status = 'skipped') {
  try {
    localStorage.setItem(`${PROMPTED_PAIR_PREFIX}${getPairKey(srcLang, tgtLang)}`, status);
  } catch (_) {}
}

function notifyDictionariesChanged(pairKey = '', dictId = '') {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('beDictionariesUpdated', { detail: { pairKey, dictId } }));
  }
}

/**
 * Fetches the offline dictionary catalog from Cloudflare Pages CDN (zero D1 calls, cached locally).
 */
export async function fetchDictionaryCatalog(forceRefresh = false) {
  if (!forceRefresh) {
    try {
      const cached = JSON.parse(localStorage.getItem(CATALOG_CACHE_KEY) || 'null');
      if (cached && cached.data && Array.isArray(cached.data.packs) && Date.now() - cached.ts < CATALOG_TTL_MS) {
        return cached.data;
      }
    } catch (_) {}
  }

  const resp = await fetch(`${DICT_CDN_BASE}/catalog.json?_t=${Math.floor(Date.now() / 60000)}`);
  if (!resp.ok) {
    throw new Error(`Could not load dictionary catalog (HTTP ${resp.status})`);
  }
  const data = await resp.json();
  try {
    localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify({ ts: Date.now(), data }));
  } catch (_) {}
  return data;
}

export async function getInstalledDictionaries() {
  try {
    return await db.dictionaries.orderBy('installedAt').reverse().toArray();
  } catch (_) {
    return [];
  }
}

export async function getInstalledDictionaryForPair(srcLang, tgtLang) {
  const pk = getPairKey(srcLang, tgtLang);
  try {
    const installedForPair = await db.dictionaries.where('pairKey').equals(pk).toArray();
    if (installedForPair.length === 0) return null;
    const activeId = getActiveDictionaryIdForPair(srcLang, tgtLang);
    if (activeId) {
      const match = installedForPair.find((d) => d.dictId === activeId);
      if (match) return match;
    }
    return installedForPair[0];
  } catch (_) {
    return null;
  }
}

async function gunzipToString(uint8Array) {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([uint8Array]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  }
  throw new Error('Your browser does not support gzip decompression.');
}

async function gunzipToBytes(uint8Array) {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([uint8Array]).stream().pipeThrough(new DecompressionStream('gzip'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new Error('Your browser does not support gzip decompression.');
}

const hasOwn = (obj, key) => obj != null && Object.prototype.hasOwnProperty.call(obj, key);
const getOwn = (obj, key) => (hasOwn(obj, key) ? obj[key] : undefined);
const setOwn = (obj, key, val) => {
  if (key === '__proto__') {
    Object.defineProperty(obj, key, { value: val, writable: true, enumerable: true, configurable: true });
  } else {
    obj[key] = val;
  }
};

/**
 * Shards parsed dictionary entries into 256 IndexedDB buckets for <5ms offline lookups
 * and sub-second installation even for 100k+ word dictionaries.
 */
async function storeShardedDictionary(meta, entriesArray, onProgress = null) {
  const dictId = meta.dictId;
  const buckets = new Map();
  const getOrCreateBucket = (bId) => {
    let obj = buckets.get(bId);
    if (!obj) {
      obj = { dictId, bucket: bId, e: {}, f: {} };
      buckets.set(bId, obj);
    }
    return obj;
  };

  const total = entriesArray.length;
  const isArabicDict = normalizeLangCode(meta.srcLang) === 'ar';
  const addFormPointer = (formKey, lemmaKey) => {
    if (!formKey || formKey === lemmaKey) return;
    const fbId = getBucketId(formKey);
    const fbObj = getOrCreateBucket(fbId);
    let arr = getOwn(fbObj.f, formKey);
    if (!Array.isArray(arr)) {
      setOwn(fbObj.f, formKey, [lemmaKey]);
    } else if (!arr.includes(lemmaKey)) {
      if (arr.length < 10) {
        arr.push(lemmaKey);
      } else {
        // Keep shorter (more fundamental root/lemma) entries if bucket list is full
        let longestIdx = -1;
        let longestLen = lemmaKey.length;
        for (let k = 0; k < arr.length; k++) {
          if (arr[k].length > longestLen) {
            longestLen = arr[k].length;
            longestIdx = k;
          }
        }
        if (longestIdx !== -1) arr[longestIdx] = lemmaKey;
      }
    }
  };

  for (let i = 0; i < total; i++) {
    const row = entriesArray[i];
    if (!Array.isArray(row) || row.length < 2) continue;
    const displayWord = String(row[0] || '').trim();
    const senses = row[1];
    const ipa = row[2] ? String(row[2]) : '';
    const forms = Array.isArray(row[3]) ? row[3] : [];
    const nk = normalizeLookupWord(displayWord);
    if (!nk || !Array.isArray(senses) || senses.length === 0) continue;

    const bId = getBucketId(nk);
    const bObj = getOrCreateBucket(bId);
    const existingEntry = getOwn(bObj.e, nk);
    if (!Array.isArray(existingEntry)) {
      setOwn(bObj.e, nk, [displayWord, senses.slice(0, 8), ipa]);
    } else {
      // Merge unique extra senses if duplicate headword (common for unvocalized Arabic homographs)
      const existingSenses = Array.isArray(existingEntry[1]) ? existingEntry[1] : (existingEntry[1] = []);
      if (existingSenses.length < 8) {
        for (const s of senses) {
          if (existingSenses.length >= 8) break;
          const pos = Array.isArray(s) ? (s[0] || '') : (s.pos || '');
          const glosses = Array.isArray(s) ? (s[1] || []) : (s.glosses || []);
          const key = `${pos}|${glosses.join(';')}`;
          const dup = existingSenses.some((es) => {
            const ePos = Array.isArray(es) ? (es[0] || '') : (es.pos || '');
            const eGl = Array.isArray(es) ? (es[1] || []) : (es.glosses || []);
            return `${ePos}|${eGl.join(';')}` === key;
          });
          if (!dup) existingSenses.push(s);
        }
      }
    }

    const hasArabic = isArabicDict || ARABIC_CHAR_RE.test(nk);
    if (hasArabic) {
      const looseNk = normalizeArabicLoose(nk);
      if (looseNk && looseNk !== nk) {
        addFormPointer(looseNk, nk);
      }
    }

    for (let j = 0; j < forms.length; j++) {
      const fnk = normalizeLookupWord(forms[j]);
      if (!fnk || fnk === nk) continue;
      addFormPointer(fnk, nk);
      if (hasArabic) {
        const looseFnk = normalizeArabicLoose(fnk);
        if (looseFnk && looseFnk !== fnk && looseFnk !== nk) {
          addFormPointer(looseFnk, nk);
        }
      }
    }

    if (i > 0 && i % 5000 === 0) {
      if (onProgress) onProgress(55 + Math.round((i / total) * 25), `Indexing ${i.toLocaleString()} / ${total.toLocaleString()} entries...`);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  if (onProgress) onProgress(85, 'Saving offline dictionary to device...');

  // Replace any previous buckets for this dictId
  await db.dictBuckets.where('dictId').equals(dictId).delete();
  const bucketList = Array.from(buckets.values());
  const chunkSize = 32;
  for (let i = 0; i < bucketList.length; i += chunkSize) {
    await db.dictBuckets.bulkPut(bucketList.slice(i, i + chunkSize));
    await new Promise((r) => setTimeout(r, 0));
  }

  let uniqueHeadwords = 0;
  for (const b of buckets.values()) {
    uniqueHeadwords += Object.keys(b.e).length;
  }

  const dictRecord = {
    dictId,
    pairKey: meta.pairKey,
    srcLang: meta.srcLang,
    tgtLang: meta.tgtLang,
    name: meta.name,
    source: meta.source || 'Offline Pack',
    tier: meta.tier || 'standard',
    license: meta.license || '',
    entryCount: uniqueHeadwords || total,
    sizeBytes: meta.sizeBytes || 0,
    installedAt: Date.now(),
  };

  await db.dictionaries.put(dictRecord);
  setActiveDictionaryIdForPair(meta.srcLang, meta.tgtLang, dictId);
  if (onProgress) onProgress(100, 'Installed!');
  return dictRecord;
}

/**
 * Downloads a pre-built compressed `.json.gz` dictionary pack from Cloudflare Pages CDN and installs it offline.
 */
export async function downloadAndInstallDictionary(packMeta, onProgress = null) {
  if (!packMeta || !packMeta.path) throw new Error('Invalid dictionary pack metadata.');
  const url = packMeta.path.startsWith('http') ? packMeta.path : `${DICT_CDN_BASE}${packMeta.path}`;
  if (onProgress) onProgress(5, `Downloading ${packMeta.name}...`);

  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Download failed (HTTP ${resp.status})`);

  const totalBytes = Number(resp.headers.get('content-length')) || packMeta.sizeBytes || 0;
  let downloadedBytes = 0;
  const chunks = [];

  if (resp.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      downloadedBytes += value.byteLength;
      if (onProgress && totalBytes > 0) {
        const pct = Math.min(45, 5 + Math.round((downloadedBytes / totalBytes) * 40));
        onProgress(pct, `Downloading ${formatDictSize(downloadedBytes)} / ${formatDictSize(totalBytes)}...`);
      }
    }
  } else {
    const ab = await resp.arrayBuffer();
    chunks.push(new Uint8Array(ab));
    downloadedBytes = ab.byteLength;
  }

  const combined = new Uint8Array(downloadedBytes);
  let off = 0;
  for (const c of chunks) {
    combined.set(c, off);
    off += c.byteLength;
  }

  if (onProgress) onProgress(48, 'Decompressing dictionary...');
  await new Promise((r) => setTimeout(r, 0));

  const isGzip = combined.length >= 2 && combined[0] === 0x1f && combined[1] === 0x8b;
  const jsonText = isGzip ? await gunzipToString(combined) : new TextDecoder('utf-8').decode(combined);
  const parsed = JSON.parse(jsonText);

  const srcLang = normalizeLangCode(parsed.src || packMeta.src);
  const tgtLang = normalizeLangCode(parsed.tgt || packMeta.tgt);
  const meta = {
    dictId: parsed.id || packMeta.id,
    pairKey: getPairKey(srcLang, tgtLang),
    srcLang,
    tgtLang,
    name: parsed.name || packMeta.name,
    source: parsed.source || packMeta.source || 'Wiktionary',
    tier: parsed.tier || packMeta.tier || 'standard',
    license: parsed.license || packMeta.license || '',
    sizeBytes: downloadedBytes,
  };

  return await storeShardedDictionary(meta, parsed.entries || [], onProgress);
}

export async function removeInstalledDictionary(dictId) {
  if (!dictId) return;
  const rec = await db.dictionaries.get(dictId);
  await db.transaction('rw', db.dictionaries, db.dictBuckets, async () => {
    await db.dictionaries.delete(dictId);
    await db.dictBuckets.where('dictId').equals(dictId).delete();
  });
  if (rec) {
    const currentActive = getActiveDictionaryIdForPair(rec.srcLang, rec.tgtLang);
    if (currentActive === dictId) {
      const remaining = await db.dictionaries.where('pairKey').equals(rec.pairKey).toArray();
      setActiveDictionaryIdForPair(rec.srcLang, rec.tgtLang, remaining[0]?.dictId || null);
    } else {
      notifyDictionariesChanged(rec.pairKey, '');
    }
  }
}

// --- Pure-JS Kindle .mobi (PalmDOC + HuffCDIC + INDX) & StarDict .zip Importer ---

function readAscii(bytes, start, len) {
  let s = '';
  const end = Math.min(bytes.length, start + len);
  for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function decompressPalmDoc(bytes) {
  const out = [];
  let i = 0;
  while (i < bytes.length) {
    const c = bytes[i++];
    if (c === 0) {
      out.push(0);
    } else if (c >= 1 && c <= 8) {
      for (let k = 0; k < c && i < bytes.length; k++) out.push(bytes[i++]);
    } else if (c >= 9 && c <= 0x7f) {
      out.push(c);
    } else if (c >= 0x80 && c <= 0xbf) {
      if (i >= bytes.length) break;
      const next = bytes[i++];
      const pair = ((c << 8) | next) & 0x3fff;
      const dist = pair >> 3;
      const len = (pair & 7) + 3;
      for (let k = 0; k < len; k++) {
        const srcIdx = out.length - dist;
        out.push(srcIdx >= 0 && srcIdx < out.length ? out[srcIdx] : 0x20);
      }
    } else {
      out.push(0x20);
      out.push(c ^ 0x80);
    }
  }
  return new Uint8Array(out);
}

function stripMobiTrailingData(recBytes, extraFlags) {
  let end = recBytes.length;
  if (!extraFlags || end === 0) return recBytes;

  // Bits 1..15: backward-encoded variable-width integer specifying trailing entry byte size
  for (let bit = 15; bit >= 1; bit--) {
    if ((extraFlags & (1 << bit)) !== 0) {
      let size = 0;
      let shift = 0;
      let pos = end - 1;
      while (pos >= 0 && shift < 28) {
        const b = recBytes[pos--];
        size |= (b & 0x7f) << shift;
        shift += 7;
        if (b & 0x80) break;
      }
      if (size > 0 && size <= end) {
        end -= size;
      }
    }
  }

  // Bit 0: multibyte character overlap count at end of record
  if ((extraFlags & 1) !== 0 && end > 0) {
    const overlap = (recBytes[end - 1] & 3) + 1;
    if (overlap <= end) {
      end -= overlap;
    }
  }

  return recBytes.subarray(0, end);
}

/**
 * Pure-JS Kindle HuffCDIC decompressor (Calibre HuffReader compatible).
 * Uses BigInt 64-bit sliding bit window to avoid JS 32-bit/53-bit precision bugs.
 */
function createHuffCdicDecoder(bytes, offsets, huffOffset, huffCount) {
  if (huffOffset === 0xffffffff || huffCount < 2 || huffOffset + huffCount > offsets.length - 1) {
    throw new Error('Invalid HuffCDIC table pointers in MOBI header.');
  }

  const huffStart = offsets[huffOffset];
  const huffEnd = offsets[huffOffset + 1];
  const huffRec = bytes.subarray(huffStart, huffEnd);
  if (readAscii(huffRec, 0, 4) !== 'HUFF') {
    throw new Error('Missing HUFF header record in HuffCDIC .mobi file.');
  }

  const hv = new DataView(huffRec.buffer, huffRec.byteOffset, huffRec.byteLength);
  // Calibre huffcdic.py: bytes 8..15 hold big-endian table offsets (off1, off2)
  const off1 = hv.getUint32(8, false);
  const off2 = hv.getUint32(12, false);

  // dict1: 256 big-endian uint32 entries (codelen, term, maxcode)
  const dict1 = new Array(256);
  for (let i = 0; i < 256; i++) {
    const v = hv.getUint32(off1 + i * 4, false);
    const codelen = v & 0x1f;
    const term = (v & 0x80) !== 0;
    const rawMax = BigInt(v >>> 8);
    dict1[i] = {
      codelen,
      term,
      maxcode: codelen > 0 ? (((rawMax + 1n) << BigInt(32 - codelen)) - 1n) : 0n,
    };
  }

  // dict2: 64 big-endian uint32 entries -> 32 pairs of (mincode, maxcode), 1-indexed by codelen 1..32
  const mincode = new Array(33).fill(0n);
  const maxcode = new Array(33).fill(0n);
  for (let k = 1; k <= 32; k++) {
    const rawMin = BigInt(hv.getUint32(off2 + (k - 1) * 8, false));
    const rawMax = BigInt(hv.getUint32(off2 + (k - 1) * 8 + 4, false));
    const shift = BigInt(32 - k);
    mincode[k] = rawMin << shift;
    maxcode[k] = ((rawMax + 1n) << shift) - 1n;
  }

  // Load CDIC phrase dictionary records
  const dictionary = [];
  for (let c = 1; c < huffCount; c++) {
    const recStart = offsets[huffOffset + c];
    const recEnd = offsets[huffOffset + c + 1];
    const cdic = bytes.subarray(recStart, recEnd);
    if (readAscii(cdic, 0, 4) !== 'CDIC') continue;
    const cv = new DataView(cdic.buffer, cdic.byteOffset, cdic.byteLength);
    const phrases = cv.getUint32(8, false);
    const bits = cv.getUint32(12, false);
    const n = Math.min(1 << bits, Math.max(0, phrases - dictionary.length));
    for (let i = 0; i < n; i++) {
      const entryOff = cv.getUint16(16 + i * 2, false);
      const blen = cv.getUint16(16 + entryOff, false);
      const sliceLen = blen & 0x7fff;
      const flag = (blen & 0x8000) !== 0;
      const slice = cdic.subarray(16 + entryOff + 2, 16 + entryOff + 2 + sliceLen);
      dictionary.push({ slice, flag });
    }
  }

  const readUint64BE = (buf, pos) => {
    let v = 0n;
    for (let i = 0; i < 8; i++) {
      v = (v << 8n) | BigInt(buf[pos + i] || 0);
    }
    return v;
  };

  const unpack = (data, depth = 0) => {
    if (depth > 32 || !data || data.length === 0) return new Uint8Array(0);
    const padded = new Uint8Array(data.length + 12);
    padded.set(data, 0);

    let bitsleft = data.length * 8;
    let pos = 0;
    let x = readUint64BE(padded, 0);
    let n = 32;
    const outChunks = [];
    let totalLen = 0;

    while (bitsleft > 0) {
      if (n <= 0) {
        pos += 4;
        x = readUint64BE(padded, pos);
        n += 32;
      }
      const code = (x >> BigInt(n)) & 0xffffffffn;
      const d1 = dict1[Number(code >> 24n)];
      let codelen = d1.codelen;
      let mc = d1.maxcode;

      if (!d1.term) {
        if (codelen < 1) codelen = 1;
        while (codelen < 32 && code < mincode[codelen]) {
          codelen++;
        }
        mc = maxcode[codelen];
      }

      if (codelen <= 0) break;
      n -= codelen;
      bitsleft -= codelen;
      if (bitsleft < 0) break;

      const r = Number((mc - code) >> BigInt(32 - codelen));
      const entry = dictionary[r];
      if (!entry) break;
      if (!entry.flag) {
        entry.slice = unpack(entry.slice, depth + 1);
        entry.flag = true;
      }
      outChunks.push(entry.slice);
      totalLen += entry.slice.length;
    }

    const out = new Uint8Array(totalLen);
    let off = 0;
    for (let i = 0; i < outChunks.length; i++) {
      out.set(outChunks[i], off);
      off += outChunks[i].length;
    }
    return out;
  };

  return unpack;
}

function readForwardVwi(bytes, pos) {
  let val = 0;
  let count = 0;
  while (pos < bytes.length && count < 5) {
    const b = bytes[pos++];
    val = (val << 7) | (b & 0x7f);
    count++;
    if (b & 0x80) break;
  }
  return { val, nextPos: pos };
}

function countBitsSet(n) {
  let c = 0;
  let x = n;
  while (x) {
    x &= x - 1;
    c++;
  }
  return c;
}

function parseMobiIndxTable(bytes, offsets, headerRecIdx, textDecoder) {
  if (headerRecIdx === 0xffffffff || headerRecIdx < 1 || headerRecIdx >= offsets.length - 1) {
    return null;
  }
  const hRec = bytes.subarray(offsets[headerRecIdx], offsets[headerRecIdx + 1]);
  if (hRec.length < 192 || readAscii(hRec, 0, 4) !== 'INDX') return null;

  const hv = new DataView(hRec.buffer, hRec.byteOffset, hRec.byteLength);
  const indxType = hv.getUint32(8, false);
  const indxCount = hv.getUint32(24, false);
  const indxEncoding = hv.getUint32(28, false);
  const cncxCount = hv.getUint32(52, false);
  const tagxOffset = hv.getUint32(180, false);

  if (indxCount === 0 || headerRecIdx + indxCount >= offsets.length - 1) return null;

  // Kindle dictionaries for non-Latin scripts (Arabic, Hebrew, Russian, CJK, etc.)
  // commonly encode INDX orthography leaves as UTF-16BE (encoding 65002).
  let entryDecoder = textDecoder;
  if (indxEncoding === 65002) {
    entryDecoder = new TextDecoder('utf-16be', { fatal: false });
  } else if (indxEncoding === 1252) {
    entryDecoder = new TextDecoder('windows-1252', { fatal: false });
  } else if (indxEncoding === 65001) {
    entryDecoder = new TextDecoder('utf-8', { fatal: false });
  }

  // Parse TAGX tag table
  let controlByteCount = 0;
  const tagTable = [];
  if (tagxOffset > 0 && tagxOffset + 12 <= hRec.length && readAscii(hRec, tagxOffset, 4) === 'TAGX') {
    const tagxLen = hv.getUint32(tagxOffset + 4, false);
    controlByteCount = hv.getUint32(tagxOffset + 8, false);
    const tableEnd = Math.min(hRec.length, tagxOffset + tagxLen);
    for (let p = tagxOffset + 12; p + 4 <= tableEnd; p += 4) {
      tagTable.push({
        tag: hRec[p],
        numValues: hRec[p + 1],
        bitmask: hRec[p + 2],
        eof: hRec[p + 3],
      });
    }
  }

  // Load CNCX records (used for display headword labels & inflection rules)
  const cncxMap = new Map();
  if (cncxCount > 0) {
    const cncxStartRec = headerRecIdx + 1 + indxCount;
    for (let c = 0; c < cncxCount; c++) {
      const recIdx = cncxStartRec + c;
      if (recIdx >= offsets.length - 1) break;
      const cRec = bytes.subarray(offsets[recIdx], offsets[recIdx + 1]);
      let p = 0;
      while (p < cRec.length) {
        const keyOffset = c * 0x10000 + p;
        const { val: strLen, nextPos } = readForwardVwi(cRec, p);
        p = nextPos;
        if (strLen < 0 || p + strLen > cRec.length) break;
        const str = textDecoder.decode(cRec.subarray(p, p + strLen));
        cncxMap.set(keyOffset, str);
        p += strLen;
      }
    }
  }

  const parsedEntries = [];
  for (let i = 1; i <= indxCount; i++) {
    const recIdx = headerRecIdx + i;
    if (recIdx >= offsets.length - 1) break;
    const rec = bytes.subarray(offsets[recIdx], offsets[recIdx + 1]);
    if (rec.length < 32 || readAscii(rec, 0, 4) !== 'INDX') continue;

    const rv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
    const idxtOff = rv.getUint32(20, false);
    const entryCount = rv.getUint32(24, false);
    if (idxtOff + 4 + entryCount * 2 > rec.length || readAscii(rec, idxtOff, 4) !== 'IDXT') continue;

    for (let e = 0; e < entryCount; e++) {
      const eOff = rv.getUint16(idxtOff + 4 + e * 2, false);
      if (eOff >= rec.length) continue;
      const wordLen = rec[eOff];
      if (eOff + 1 + wordLen > rec.length) continue;
      const rawWordBytes = rec.subarray(eOff + 1, eOff + 1 + wordLen);
      const word = indxType === 2 ? '' : entryDecoder.decode(rawWordBytes).trim();

      let p = eOff + 1 + wordLen;
      const controlBytes = rec.subarray(p, Math.min(rec.length, p + controlByteCount));
      p += controlByteCount;

      const tags = {};
      if (tagTable.length > 0 && controlByteCount > 0) {
        let cbIdx = 0;
        const pendingTags = [];
        for (let t = 0; t < tagTable.length; t++) {
          const entry = tagTable[t];
          if (entry.eof === 1) {
            cbIdx++;
            continue;
          }
          const cb = controlBytes[cbIdx] || 0;
          const masked = cb & entry.bitmask;
          if (masked !== 0) {
            let valueCount = null;
            let valueBytes = null;
            if (masked === entry.bitmask) {
              if (countBitsSet(entry.bitmask) > 1) {
                const vwi = readForwardVwi(rec, p);
                valueBytes = vwi.val;
                p = vwi.nextPos;
              } else {
                valueCount = 1;
              }
            } else {
              let mask = entry.bitmask;
              let val = masked;
              while ((mask & 1) === 0) {
                mask >>= 1;
                val >>= 1;
              }
              valueCount = val;
            }
            pendingTags.push({ tag: entry.tag, numValues: entry.numValues, valueCount, valueBytes });
          }
        }

        for (let k = 0; k < pendingTags.length; k++) {
          const pt = pendingTags[k];
          const vals = [];
          if (pt.valueBytes !== null) {
            const targetEnd = Math.min(rec.length, p + pt.valueBytes);
            while (p < targetEnd) {
              const vwi = readForwardVwi(rec, p);
              vals.push(vwi.val);
              p = vwi.nextPos;
            }
          } else if (pt.valueCount !== null) {
            const totalReads = pt.valueCount * Math.max(1, pt.numValues);
            for (let r = 0; r < totalReads && p < rec.length; r++) {
              const vwi = readForwardVwi(rec, p);
              vals.push(vwi.val);
              p = vwi.nextPos;
            }
          }
          tags[pt.tag] = vals;
        }
      }

      const posVal = Array.isArray(tags[1]) ? tags[1][0] : null;
      const lenVal = Array.isArray(tags[2]) ? tags[2][0] : null;
      const labelOffset = Array.isArray(tags[5]) ? tags[5][0] : null;
      const label = labelOffset !== null && cncxMap.has(labelOffset) ? cncxMap.get(labelOffset) : word;
      const inflGroups = Array.isArray(tags[42]) ? tags[42] : [];

      parsedEntries.push({
        word,
        wordBytes: indxType === 2 ? rawWordBytes : null,
        label,
        pos: posVal,
        len: lenVal,
        inflGroups,
        tags,
      });
    }
  }

  return {
    entries: parsedEntries,
    cncxMap,
    indxType,
    indxEncoding,
    nextRecordAfter: headerRecIdx + 1 + indxCount + cncxCount,
  };
}

/**
 * Applies a Kindle MOBI INFL bytecode rule (libmobi UTF-8 byte-diff format)
 * to a base headword's UTF-8 bytes to reconstruct an inflected surface form.
 */
function applyMobiInflRule(baseUtf8Bytes, ruleBytes, utf8Decoder) {
  if (!ruleBytes || ruleBytes.length === 0 || !baseUtf8Bytes || baseUtf8Bytes.length === 0) return null;
  const arr = Array.from(baseUtf8Bytes);
  let pos = arr.length;
  let mode = -1; // 1=insert@start, 2=insert@end, 3=delete@end, 4=delete@start

  for (let i = 0; i < ruleBytes.length; i++) {
    const b = ruleBytes[i];
    if (b === 1) {
      mode = 1;
      pos = 0;
    } else if (b === 2) {
      if (mode === 1 || mode === 4) pos = arr.length;
      mode = 2;
    } else if (b === 3) {
      if (mode === 1 || mode === 4) pos = arr.length;
      mode = 3;
    } else if (b === 4) {
      mode = 4;
      pos = 0;
    } else if (b >= 0x0a && b <= 0x13) {
      const shift = b - 0x0a;
      if (mode === 1 || mode === 4) pos += shift;
      else pos -= shift;
      if (pos < 0 || pos > arr.length) return null;
    } else {
      if (mode === 1) {
        arr.splice(pos, 0, b);
        pos++;
      } else if (mode === 2) {
        arr.splice(pos, 0, b);
      } else if (mode === 3) {
        if (pos > 0 && arr[pos - 1] === b) {
          arr.splice(pos - 1, 1);
          pos--;
        } else {
          return null;
        }
      } else if (mode === 4) {
        if (pos < arr.length && arr[pos] === b) {
          arr.splice(pos, 1);
        } else {
          return null;
        }
      } else {
        return null;
      }
    }
  }

  if (arr.length === 0 || arr.length > 128) return null;
  const decoded = utf8Decoder.decode(new Uint8Array(arr)).trim();
  if (!decoded || decoded.includes('\uFFFD')) return null;
  return decoded;
}

function stripHtmlClean(html = '') {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '; ')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '; ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .replace(/(\s*;\s*)+/g, '; ')
    .replace(/^[;\s]+|[;\s]+$/g, '')
    .trim();
}

/**
 * Extracts structured headword, POS-grouped senses, and embedded inflected forms
 * from Kindle dictionary HTML (supports both structured <b>/<ul><li><i>POS</i></li></ul>
 * entries like kindlearadict and generic flat HTML definitions).
 */
function parseMobiHtmlDefinition(rawHtml, fallbackHeadword = '') {
  if (!rawHtml) return null;

  const bMatch = rawHtml.match(/<b\b[^>]*>([^<]{1,80})<\/b>/i);
  const boldHead = bMatch ? stripHtmlClean(bMatch[1]) : '';
  const hasStructuredList = rawHtml.includes('<li') && rawHtml.includes('<i');

  if (hasStructuredList) {
    const posOrder = [];
    const posGlossMap = new Map();
    const extraForms = [];
    const seenForms = new Set();
    const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    let lm;
    while ((lm = liRe.exec(rawHtml)) !== null) {
      const liBody = lm[1];
      const iMatch = liBody.match(/^([\s\S]*?)<i\b[^>]*>([^<]{1,40})<\/i>([\s\S]*)$/i);
      if (iMatch) {
        const formText = stripHtmlClean(iMatch[1]);
        const posText = stripHtmlClean(iMatch[2]);
        const glossRaw = stripHtmlClean(iMatch[3]);
        if (formText && formText.length <= 48 && !seenForms.has(formText)) {
          seenForms.add(formText);
          extraForms.push(formText);
        }
        const glossList = glossRaw.split(';').map((g) => g.trim()).filter(Boolean);
        if (glossList.length > 0) {
          let gSet = posGlossMap.get(posText);
          if (!gSet) {
            gSet = new Set();
            posGlossMap.set(posText, gSet);
            posOrder.push(posText);
          }
          for (const g of glossList) {
            if (gSet.size < 6) gSet.add(g);
          }
        }
      }
    }

    if (posOrder.length > 0) {
      const senses = posOrder.slice(0, 6).map((pos) => [pos, Array.from(posGlossMap.get(pos))]);
      const rootMatch = rawHtml.match(/Root:\s*([^<\r\n]{1,32})/i);
      if (rootMatch) {
        const rootText = stripHtmlClean(rootMatch[1]);
        if (rootText) senses.push(['Root', [rootText]]);
      }
      const headword = (boldHead && boldHead.length <= 64) ? boldHead : fallbackHeadword;
      return { headword, senses, extraForms };
    }
  }

  // Generic HTML fallback
  const headword = (fallbackHeadword || boldHead || '').trim();
  if (!headword) return null;
  let cleaned = stripHtmlClean(rawHtml);
  if (!cleaned) return null;
  const lowerClean = cleaned.toLowerCase();
  const lowerHead = headword.toLowerCase();
  if (lowerClean.startsWith(lowerHead)) {
    const rest = cleaned.slice(headword.length).replace(/^[\s:;,\-–—·/]+/, '').trim();
    if (rest.length >= 2) cleaned = rest;
  }
  const glosses = cleaned.split(';').map((s) => s.trim()).filter(Boolean).slice(0, 5);
  if (glosses.length === 0) return null;
  return { headword, senses: [['', glosses]], extraForms: [] };
}

export async function parseKindleMobiBuffer(arrayBuffer, onProgress = null) {
  const view = new DataView(arrayBuffer);
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.length < 100) throw new Error('File is too small to be a valid Kindle .mobi dictionary.');

  const numRecords = view.getUint16(76, false);
  if (numRecords < 2 || 78 + numRecords * 8 > bytes.length) {
    throw new Error('Invalid PDB/MOBI record header.');
  }

  const offsets = [];
  for (let i = 0; i < numRecords; i++) {
    offsets.push(view.getUint32(78 + i * 8, false));
  }
  offsets.push(bytes.length);

  const rec0Start = offsets[0];
  const rec0Len = offsets[1] - rec0Start;
  const compression = view.getUint16(rec0Start, false);
  const textRecordCount = view.getUint16(rec0Start + 8, false);
  const encryption = view.getUint16(rec0Start + 12, false);

  if (encryption !== 0) {
    throw new Error('This Kindle dictionary is DRM-encrypted and cannot be imported. Please use a DRM-free .mobi, StarDict .zip, or download a free built-in pack.');
  }
  if (compression !== 1 && compression !== 2 && compression !== 17480) {
    throw new Error(`Unsupported MOBI compression type (${compression}).`);
  }

  let textEncoding = 65001;
  let huffOffset = 0xffffffff;
  let huffCount = 0;
  let trailingFlags = 0;
  let orthIndex = 0xffffffff;
  let inflIndex = 0xffffffff;

  if (rec0Len >= 120 && readAscii(bytes, rec0Start + 16, 4) === 'MOBI') {
    const mobiHeaderLen = view.getUint32(rec0Start + 20, false);
    textEncoding = view.getUint32(rec0Start + 28, false);
    huffOffset = view.getUint32(rec0Start + 112, false);
    huffCount = view.getUint32(rec0Start + 116, false);
    if (mobiHeaderLen >= 228 && rec0Len >= 244) {
      trailingFlags = view.getUint32(rec0Start + 240, false);
    }
    if (mobiHeaderLen >= 232 && rec0Len >= 248) {
      orthIndex = view.getUint32(rec0Start + 244, false);
    }
    if (mobiHeaderLen >= 236 && rec0Len >= 252) {
      inflIndex = view.getUint32(rec0Start + 248, false);
    }
  }

  let huffUnpack = null;
  if (compression === 17480) {
    if (onProgress) onProgress(18, 'Loading Kindle HuffCDIC tables...');
    huffUnpack = createHuffCdicDecoder(bytes, offsets, huffOffset, huffCount);
  }

  const maxRec = Math.min(textRecordCount, numRecords - 1);
  const decompChunks = [];
  let totalDecompBytes = 0;

  for (let r = 1; r <= maxRec; r++) {
    const rawRec = bytes.subarray(offsets[r], offsets[r + 1]);
    const cleanRec = stripMobiTrailingData(rawRec, trailingFlags);
    let decomp;
    if (compression === 2) {
      decomp = decompressPalmDoc(cleanRec);
    } else if (compression === 17480) {
      decomp = huffUnpack(cleanRec);
    } else {
      decomp = cleanRec;
    }
    decompChunks.push(decomp);
    totalDecompBytes += decomp.length;

    if (r % 80 === 0) {
      if (onProgress) {
        const pct = 20 + Math.round((r / maxRec) * 24);
        onProgress(pct, `Decompressing Kindle text (${r}/${maxRec} blocks)...`);
      }
      await new Promise((res) => setTimeout(res, 0));
    }
  }

  const fullHtmlBytes = new Uint8Array(totalDecompBytes);
  let byteOff = 0;
  for (let i = 0; i < decompChunks.length; i++) {
    fullHtmlBytes.set(decompChunks[i], byteOff);
    byteOff += decompChunks[i].length;
  }

  const encodingName = textEncoding === 1252 ? 'windows-1252' : 'utf-8';
  const textDecoder = new TextDecoder(encodingName, { fatal: false });
  const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
  const utf8Encoder = new TextEncoder();
  const entries = [];
  const coveredNormHeadwords = new Set();

  // Strategy 1: Binary MOBI INDX table (used by kindlegen / HuffCDIC dictionaries)
  if (orthIndex === 0xffffffff) {
    // Scan records after text records for the primary dictionary INDX header if header pointer omitted
    for (let r = maxRec + 1; r < numRecords; r++) {
      const rec = bytes.subarray(offsets[r], offsets[r + 1]);
      if (rec.length >= 192 && readAscii(rec, 0, 4) === 'INDX') {
        const rv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
        const type = rv.getUint32(8, false);
        if (type === 0 && rv.getUint32(180, false) > 0 && rv.getUint32(24, false) > 0) {
          orthIndex = r;
          break;
        }
      }
    }
  }

  if (orthIndex !== 0xffffffff) {
    if (onProgress) onProgress(46, 'Reading Kindle INDX headword & inflection index...');
    await new Promise((res) => setTimeout(res, 0));
    const orthTable = parseMobiIndxTable(bytes, offsets, orthIndex, textDecoder);

    if (orthTable && orthTable.entries.length > 0) {
      // Locate an accompanying inflection INDX table (direct pointer or scan right after orthTable)
      let inflTable = null;
      if (inflIndex !== 0xffffffff && inflIndex < numRecords) {
        inflTable = parseMobiIndxTable(bytes, offsets, inflIndex, textDecoder);
      }
      if (!inflTable) {
        const scanEnd = Math.min(numRecords, orthTable.nextRecordAfter + 12);
        for (let r = orthTable.nextRecordAfter; r < scanEnd; r++) {
          const rec = bytes.subarray(offsets[r], offsets[r + 1]);
          if (rec.length >= 192 && readAscii(rec, 0, 4) === 'INDX') {
            const rv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
            const iType = rv.getUint32(8, false);
            const leaves = rv.getUint32(24, false);
            const tOff = rv.getUint32(180, false);
            if (tOff > 0 && leaves > 0 && (iType === 2 || leaves > 2)) {
              const candidate = parseMobiIndxTable(bytes, offsets, r, textDecoder);
              if (candidate && candidate.entries.length > 0) {
                inflTable = candidate;
                break;
              }
            }
          }
        }
      }

      // Build inflection lookup (supports both rule-based indxType===2 with tag 26 AND word-list tag 1)
      const isRuleBasedInfl = Boolean(
        inflTable && (inflTable.indxType === 2 || inflTable.entries.some((e) => Array.isArray(e.tags[26]) && e.tags[26].length > 0))
      );
      const inflectionsByGroup = new Map();
      if (inflTable && !isRuleBasedInfl) {
        for (const ie of inflTable.entries) {
          const groupIdx = Array.isArray(ie.tags[1]) ? ie.tags[1][0] : null;
          if (groupIdx !== null && ie.word && ie.word.length <= 48) {
            let arr = inflectionsByGroup.get(groupIdx);
            if (!arr) {
              arr = [];
              inflectionsByGroup.set(groupIdx, arr);
            }
            if (arr.length < 32 && !arr.includes(ie.word)) arr.push(ie.word);
          }
        }
      }

      // Filter entries with valid text byte offsets and sort by offset for fallback length calculation
      const validOrth = orthTable.entries.filter((e) => e.pos !== null && e.pos >= 0 && e.pos < fullHtmlBytes.length);
      const sortedPos = validOrth.map((e) => e.pos).sort((a, b) => a - b);
      const nextPosMap = new Map();
      for (let i = 0; i < sortedPos.length - 1; i++) {
        if (!nextPosMap.has(sortedPos[i]) && sortedPos[i + 1] > sortedPos[i]) {
          nextPosMap.set(sortedPos[i], sortedPos[i + 1]);
        }
      }

      const maxEntries = Math.min(validOrth.length, 200000);
      for (let i = 0; i < maxEntries; i++) {
        const item = validOrth[i];
        const rawOrthWord = (item.label || item.word || '').trim();
        if (!rawOrthWord || rawOrthWord.length > 64) continue;

        const startByte = item.pos;
        let lenBytes = item.len && item.len > 0 ? item.len : ((nextPosMap.get(startByte) || (startByte + 1024)) - startByte);
        lenBytes = Math.min(lenBytes, 4096, fullHtmlBytes.length - startByte);
        if (lenBytes <= 0) continue;

        const rawHtml = textDecoder.decode(fullHtmlBytes.subarray(startByte, startByte + lenBytes));
        // If an INDX entry slice contains multiple <hr>-delimited sub-entries (e.g. morphological
        // analyzers that emit several analyses per surface form), split them so senses and <li>
        // forms from one headword never bleed into a neighboring headword.
        const rawSubBlocks = rawHtml.includes('<hr') && rawHtml.includes('<b>')
          ? rawHtml.split(/<hr\s*\/?>/i).filter((s) => s && s.includes('<'))
          : [rawHtml];

        const parsedSubs = [];
        for (const sb of rawSubBlocks) {
          const pd = parseMobiHtmlDefinition(sb, rawSubBlocks.length === 1 ? rawOrthWord : '');
          if (pd && pd.headword && pd.senses.length > 0) {
            parsedSubs.push(pd);
          }
        }
        if (parsedSubs.length === 0) continue;

        // Expand inflection forms from INFL index once for this orthography item
        const inflForms = [];
        const inflSeen = new Set();
        const pushInfl = (f) => {
          const nf = normalizeLookupWord(f);
          if (nf && nf.length <= 48 && !inflSeen.has(nf) && inflForms.length < 48) {
            inflSeen.add(nf);
            inflForms.push(nf);
          }
        };
        if (item.word) pushInfl(item.word);
        if (item.label && item.label !== item.word) pushInfl(item.label);

        if (item.inflGroups.length > 0 && inflTable) {
          if (isRuleBasedInfl) {
            const baseBytes = utf8Encoder.encode(item.word || rawOrthWord);
            for (const gIdx of item.inflGroups) {
              const gEntry = inflTable.entries[gIdx];
              const ruleIds = gEntry && Array.isArray(gEntry.tags[26]) ? gEntry.tags[26] : null;
              if (!ruleIds) continue;
              for (let r = 0; r < ruleIds.length && inflForms.length < 48; r++) {
                const ruleEntry = inflTable.entries[ruleIds[r]];
                if (!ruleEntry || !ruleEntry.wordBytes) continue;
                const inflected = applyMobiInflRule(baseBytes, ruleEntry.wordBytes, utf8Decoder);
                if (inflected) pushInfl(inflected);
              }
            }
          } else {
            for (const gIdx of item.inflGroups) {
              const gForms = inflectionsByGroup.get(gIdx);
              if (gForms) {
                for (const f of gForms) pushInfl(f);
              }
            }
          }
        }

        // Helper: when an INDX slice holds multiple <hr> analyses (e.g. فكتبت -> تبت + كتب),
        // only attach an inflected form to a sub-entry if it is a single sub-entry OR the form
        // shares the sub-entry's core stem/extraForm characters (prevents Tibet stealing يكتب).
        const formMatchesSub = (nf, sub, normHead) => {
          if (parsedSubs.length === 1) return true;
          if (nf === normHead || nf.includes(normHead)) return true;
          for (const ef of sub.extraForms) {
            const nef = normalizeLookupWord(ef);
            if (nef && (nf === nef || nf.includes(nef))) return true;
          }
          // Loose Arabic stem overlap check (at least 2 consecutive chars of headword in form)
          const lHead = normalizeArabicLoose(normHead);
          const lForm = normalizeArabicLoose(nf);
          if (lHead.length >= 2 && lForm.includes(lHead)) return true;
          return false;
        };

        for (const parsedDef of parsedSubs) {
          const headword = parsedDef.headword;
          const normHead = normalizeLookupWord(headword);
          if (!normHead) continue;
          coveredNormHeadwords.add(normHead);

          const forms = [];
          const formSeen = new Set([normHead]);
          const pushForm = (f) => {
            const nf = normalizeLookupWord(f);
            if (nf && nf.length <= 48 && !formSeen.has(nf) && forms.length < 48) {
              formSeen.add(nf);
              forms.push(nf);
            }
          };

          for (const ef of parsedDef.extraForms) pushForm(ef);
          for (const inf of inflForms) {
            if (formMatchesSub(inf, parsedDef, normHead)) pushForm(inf);
          }

          const row = [headword, parsedDef.senses, ''];
          if (forms.length) row.push(forms);
          entries.push(row);
        }

        if (i > 0 && i % 5000 === 0) {
          if (onProgress) onProgress(48 + Math.round((i / maxEntries) * 5), `Extracted ${i.toLocaleString()} indexed entries...`);
          await new Promise((res) => setTimeout(res, 0));
        }
      }
    }
  }

  // Strategy 1B: Full HTML sweep for structured <hr><b>HEADWORD</b><ul><li>...<i>POS</i>...</li></ul>
  // dictionaries (e.g. kindlearadict has 114,589 <hr> entries vs 53,264 INDX orthography roots).
  const fullHtml = textDecoder.decode(fullHtmlBytes);
  if (fullHtml.includes('<hr') && fullHtml.includes('<b>') && fullHtml.includes('<li>') && fullHtml.includes('<i>')) {
    if (onProgress) onProgress(53, 'Scanning full structured HTML entries...');
    await new Promise((res) => setTimeout(res, 0));
    const hrBlocks = fullHtml.split(/<hr\s*\/?>/i);
    if (hrBlocks.length > 20) {
      for (let i = 1; i < hrBlocks.length && entries.length < 350000; i++) {
        const blk = hrBlocks[i];
        if (!blk || blk.length < 15 || !blk.includes('<b>')) continue;
        const parsedDef = parseMobiHtmlDefinition(blk, '');
        if (!parsedDef || !parsedDef.headword || parsedDef.senses.length === 0) continue;
        const row = [parsedDef.headword, parsedDef.senses, ''];
        if (parsedDef.extraForms.length > 0) {
          row.push(parsedDef.extraForms.slice(0, 24));
        }
        entries.push(row);
        if (i % 15000 === 0) {
          await new Promise((res) => setTimeout(res, 0));
        }
      }
    }
  }

  // Strategy 2: Fallback to <idx:entry> / <idx:orth> HTML markup parsing
  if (entries.length === 0) {
    if (onProgress) onProgress(48, 'Scanning HTML dictionary entries...');
    const entryRe = /<idx:entry\b[^>]*>([\s\S]*?)<\/idx:entry>/gi;
    let m;
    while ((m = entryRe.exec(fullHtml)) !== null && entries.length < 200000) {
      const block = m[1];
      const orthMatch = block.match(/<idx:orth\b[^>]*value=["']([^"']+)["'][^>]*>/i)
        || block.match(/<idx:orth\b[^>]*>([\s\S]*?)<\/idx:orth>/i);
      if (!orthMatch) continue;
      const headword = stripHtmlClean(orthMatch[1]);
      if (!headword || headword.length > 64) continue;

      const forms = [];
      const iformRe = /<idx:iform\b[^>]*value=["']([^"']+)["']/gi;
      let im;
      while ((im = iformRe.exec(block)) !== null) {
        const fv = stripHtmlClean(im[1]);
        if (fv && forms.length < 24 && !forms.includes(fv)) forms.push(fv);
      }

      const bodyOnly = block.replace(/<idx:orth\b[\s\S]*?<\/idx:orth>/gi, '').replace(/<idx:infl\b[\s\S]*?<\/idx:infl>/gi, '');
      const defText = stripHtmlClean(bodyOnly);
      if (!defText) continue;
      const glosses = defText.split(';').map((s) => s.trim()).filter(Boolean).slice(0, 5);
      if (glosses.length === 0) continue;

      const row = [headword, [['', glosses]], ''];
      if (forms.length) row.push(forms);
      entries.push(row);
    }
  }

  if (entries.length === 0) {
    throw new Error('No dictionary entries (INDX or <idx:entry>) were found inside this .mobi file.');
  }
  return entries;
}

async function parseStarDictZipBuffer(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const files = Object.values(zip.files).filter((f) => !f.dir);
  const idxFile = files.find((f) => f.name.toLowerCase().endsWith('.idx'));
  const dictDzFile = files.find((f) => f.name.toLowerCase().endsWith('.dict.dz'));
  const dictFile = files.find((f) => f.name.toLowerCase().endsWith('.dict'));

  if (!idxFile || (!dictDzFile && !dictFile)) {
    throw new Error('StarDict .zip must contain an .idx file and a .dict or .dict.dz file.');
  }

  const idxBytes = new Uint8Array(await idxFile.async('arraybuffer'));
  let dictBytes;
  if (dictDzFile) {
    const rawDz = new Uint8Array(await dictDzFile.async('arraybuffer'));
    dictBytes = await gunzipToBytes(rawDz);
  } else {
    dictBytes = new Uint8Array(await dictFile.async('arraybuffer'));
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const idxView = new DataView(idxBytes.buffer, idxBytes.byteOffset, idxBytes.byteLength);
  const entries = [];
  let pos = 0;

  while (pos < idxBytes.length && entries.length < 120000) {
    let nul = pos;
    while (nul < idxBytes.length && idxBytes[nul] !== 0) nul++;
    if (nul + 9 > idxBytes.length) break;

    const headword = decoder.decode(idxBytes.subarray(pos, nul)).trim();
    const dataOff = idxView.getUint32(nul + 1, false);
    const dataLen = idxView.getUint32(nul + 5, false);
    pos = nul + 9;

    if (!headword || headword.length > 64 || dataOff + dataLen > dictBytes.length) continue;
    const rawDef = decoder.decode(dictBytes.subarray(dataOff, dataOff + dataLen));
    const cleaned = stripHtmlClean(rawDef);
    if (!cleaned) continue;
    const glosses = cleaned.split(';').map((s) => s.trim()).filter(Boolean).slice(0, 5);
    if (glosses.length > 0) {
      entries.push([headword, [['', glosses]], '']);
    }
  }

  if (entries.length === 0) {
    throw new Error('Could not extract dictionary entries from StarDict archive.');
  }
  return entries;
}

/**
 * Sideloads a user's personal DRM-free Kindle `.mobi`/`.prc`, StarDict `.zip`, or `.json`/`.json.gz` dictionary file.
 */
export async function importLocalDictionaryFile(file, { srcLang, tgtLang, name } = {}, onProgress = null) {
  if (!file) throw new Error('No file selected.');
  const lower = file.name.toLowerCase();
  const s = normalizeLangCode(srcLang || 'de');
  const t = normalizeLangCode(tgtLang || 'en');
  const displayName = (name || file.name.replace(/\.(mobi|prc|azw|zip|json\.gz|gz|json|bedict)$/i, '')).trim();

  if (onProgress) onProgress(15, `Reading ${file.name}...`);
  const arrayBuffer = await file.arrayBuffer();
  let entries = [];

  if (lower.endsWith('.json') || lower.endsWith('.json.gz') || lower.endsWith('.bedict') || lower.endsWith('.gz')) {
    const bytes = new Uint8Array(arrayBuffer);
    const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    const text = isGzip ? await gunzipToString(bytes) : new TextDecoder('utf-8').decode(bytes);
    const parsed = JSON.parse(text);
    entries = Array.isArray(parsed) ? parsed : (parsed.entries || []);
  } else if (lower.endsWith('.mobi') || lower.endsWith('.prc') || lower.endsWith('.azw')) {
    if (onProgress) onProgress(18, 'Parsing Kindle .mobi dictionary...');
    entries = await parseKindleMobiBuffer(arrayBuffer, onProgress);
  } else if (lower.endsWith('.zip')) {
    if (onProgress) onProgress(30, 'Parsing StarDict .zip dictionary...');
    entries = await parseStarDictZipBuffer(arrayBuffer);
  } else {
    throw new Error('Unsupported dictionary format. Use .mobi (DRM-free), StarDict .zip, or .json.gz.');
  }

  const dictId = `custom-${s}-${t}-${Date.now()}`;
  const meta = {
    dictId,
    pairKey: getPairKey(s, t),
    srcLang: s,
    tgtLang: t,
    name: displayName || `Custom ${formatPairLabel(s, t)}`,
    source: lower.endsWith('.mobi') || lower.endsWith('.prc') ? 'Imported Kindle (.mobi)' : 'Imported Local File',
    tier: 'custom',
    license: 'User-imported',
    sizeBytes: file.size || arrayBuffer.byteLength,
  };

  return await storeShardedDictionary(meta, entries, onProgress);
}

const ARABIC_PREFIXES = ['وال', 'فال', 'بال', 'كال', 'ال', 'لل', 'وس', 'فس', 'و', 'ف', 'ب', 'ل', 'ك', 'س'];
const ARABIC_SUFFIXES = ['ون', 'ين', 'ان', 'ات', 'ها', 'هم', 'هن', 'كم', 'كن', 'نا', 'ني', 'تم', 'تن', 'وا', 'ه', 'ك', 'ي', 'ت', 'ة'];

function generateArabicAffixCandidates(word) {
  const cands = [];
  if (!word || word.length <= 2) return cands;

  const stems = new Set([word]);
  // 1. Proclitic stripping
  for (const pre of ARABIC_PREFIXES) {
    if (word.startsWith(pre) && word.length - pre.length >= 2) {
      const stripped = word.slice(pre.length);
      cands.push(stripped);
      stems.add(stripped);
      // Special case: لل + noun (e.g. للكتاب -> كتاب and الكتاب)
      if (pre === 'لل' && stripped.length >= 2) {
        cands.push('ل' + stripped);
        stems.add('ل' + stripped);
      }
    }
  }

  // 2. Suffix stripping on original word & proclitic-stripped stems
  for (const stem of stems) {
    for (const suf of ARABIC_SUFFIXES) {
      if (stem.endsWith(suf) && stem.length - suf.length >= 3) {
        const base = stem.slice(0, stem.length - suf.length);
        cands.push(base);
        // Feminine construct restoration: مدرستهم -> مدرست -> مدرسة
        if (base.endsWith('ت') && base.length >= 3) {
          cands.push(base.slice(0, -1) + 'ة');
        }
      }
    }
  }

  return Array.from(new Set(cands));
}

const CHINESE_TRAILING_PARTICLES = ['的', '了', '着', '过', '過', '们', '們', '吗', '嗎', '呢', '吧', '啊', '呀', '地', '得'];

function generateChineseFallbackCandidates(word) {
  const cands = [];
  if (!word || word.length < 2) return cands;
  // 1. Strip common trailing grammatical particles (e.g., 我们的 -> 我们, 看了 -> 看)
  for (const p of CHINESE_TRAILING_PARTICLES) {
    if (word.endsWith(p) && word.length > p.length) {
      cands.push(word.slice(0, -p.length));
    }
  }
  // 2. For longer multi-character compounds not listed verbatim, try longest sub-words (2-char, then single Hanzi)
  if (word.length >= 3) {
    for (let len = Math.min(word.length - 1, 3); len >= 2; len--) {
      for (let i = 0; i <= word.length - len; i++) {
        cands.push(word.slice(i, i + len));
      }
    }
  }
  if (word.length >= 2) {
    for (const ch of word) {
      if (CJK_CHAR_RE.test(ch)) cands.push(ch);
    }
  }
  return Array.from(new Set(cands));
}

/**
 * Performs an instant (<5ms) offline lookup in the user's installed dictionary for (srcLang, tgtLang).
 * Automatically handles diacritic stripping, lowercasing, embedded lemmas, Arabic affixes/loose
 * orthography fallback, Chinese particle/sub-word fallback, and inflection mappings.
 */
export async function lookupOfflineWord(word, srcLang, tgtLang, embeddedLemma = '') {
  const installed = await getInstalledDictionaryForPair(srcLang, tgtLang);
  if (!installed) {
    return { installed: false, found: false, dict: null };
  }

  const dictId = installed.dictId;
  const rawClean = normalizeLookupWord(word);
  const lemmaClean = normalizeLookupWord(embeddedLemma);
  if (!rawClean && !lemmaClean) {
    return { installed: true, found: false, dict: installed };
  }

  const sCode = normalizeLangCode(srcLang);
  const isArabic = sCode === 'ar' || ARABIC_CHAR_RE.test(rawClean) || ARABIC_CHAR_RE.test(lemmaClean);
  const isChinese = sCode === 'zh' || CJK_CHAR_RE.test(rawClean) || CJK_CHAR_RE.test(lemmaClean);

  const tier1 = Array.from(new Set([rawClean, lemmaClean].filter(Boolean)));
  const tier2 = isArabic
    ? Array.from(new Set([
        ...generateArabicAffixCandidates(rawClean),
        ...(lemmaClean && lemmaClean !== rawClean ? generateArabicAffixCandidates(lemmaClean) : []),
      ].filter((c) => c && !tier1.includes(c))))
    : isChinese
      ? Array.from(new Set([
          ...generateChineseFallbackCandidates(rawClean),
          ...(lemmaClean && lemmaClean !== rawClean ? generateChineseFallbackCandidates(lemmaClean) : []),
        ].filter((c) => c && !tier1.includes(c))))
      : [];
  const tier3 = isArabic
    ? Array.from(new Set([
        ...tier1.map(normalizeArabicLoose),
        ...tier2.map(normalizeArabicLoose),
      ].filter((c) => c && !tier1.includes(c) && !tier2.includes(c))))
    : [];

  const bucketCache = new Map();
  const loadBucket = async (bId) => {
    if (bucketCache.has(bId)) return bucketCache.get(bId);
    const rec = await db.dictBuckets.get([dictId, bId]);
    bucketCache.set(bId, rec || null);
    return rec || null;
  };

  const results = [];
  const seenHeadwords = new Set();

  const searchTier = async (candidates) => {
    if (!candidates || candidates.length === 0) return;

    // 1. Direct headword hits
    for (const cand of candidates) {
      const b = await loadBucket(getBucketId(cand));
      const directEntry = getOwn(b?.e, cand);
      if (Array.isArray(directEntry)) {
        const [displayWord, senses, ipa] = directEntry;
        if (!seenHeadwords.has(cand)) {
          seenHeadwords.add(cand);
          results.push({
            headword: displayWord,
            senses,
            ipa: ipa || '',
            matchedViaInflection: cand !== rawClean,
            matchedForm: cand !== rawClean ? word : null,
          });
        }
      }
    }

    // 2. Inflection / form_of table hits (prefer shorter/core base lemmas like كتب/قال over derived stems)
    for (const cand of candidates) {
      const b = await loadBucket(getBucketId(cand));
      const lemmaList = getOwn(b?.f, cand);
      if (Array.isArray(lemmaList)) {
        const sortedLemmas = lemmaList.length > 1
          ? [...lemmaList].sort((a, bKey) => a.length - bKey.length)
          : lemmaList;
        for (const lemmaKey of sortedLemmas) {
          if (seenHeadwords.has(lemmaKey)) continue;
          const lb = await loadBucket(getBucketId(lemmaKey));
          const lemmaEntry = getOwn(lb?.e, lemmaKey);
          if (Array.isArray(lemmaEntry)) {
            seenHeadwords.add(lemmaKey);
            const [displayWord, senses, ipa] = lemmaEntry;
            results.push({
              headword: displayWord,
              senses,
              ipa: ipa || '',
              matchedViaInflection: true,
              matchedForm: word,
            });
          }
        }
      }
    }
  };

  await searchTier(tier1);
  if (results.length === 0 && tier2.length > 0) {
    await searchTier(tier2);
  }
  if (results.length === 0 && tier3.length > 0) {
    await searchTier(tier3);
  }

  if (results.length === 0) {
    return { installed: true, found: false, dict: installed, entries: [] };
  }

  const primary = results[0];
  return {
    installed: true,
    found: true,
    dict: installed,
    headword: primary.headword,
    ipa: primary.ipa,
    senses: primary.senses,
    matchedViaInflection: primary.matchedViaInflection,
    entries: results,
    conciseSummary: formatConciseDefinition(primary.senses),
  };
}
