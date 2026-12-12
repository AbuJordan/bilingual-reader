import JSZip from 'jszip';
import ePub from 'epubjs';
import { saveBook, deleteBook, saveBookLocation } from '../db';
import {
  importAudioClipsFromZip,
  detectEpubLanguagePair,
} from './TtsAudioCacheService';
import {
  getInstalledDictionaryForPair,
  fetchDictionaryCatalog,
  downloadAndInstallDictionary,
  markPromptedForPair,
} from './OfflineDictionaryService';

export const SAMPLE_ROGER_ACKROYD_ID = 'roger-ackroyd-en-fr';
export const SAMPLE_BOOK_FILENAME = 'The_Murder_of_Roger_Ackroyd_Sample.be';
export const FULL_BOOK_FILENAME = 'The_Murder_of_Roger_Ackroyd.be';
export const SAMPLE_START_HREF = 'index_split_002.html'; // Chapter 1: Dr. Sheppard at The Breakfast Table
export const FULL_BOOK_START_HREF = 'index_split_004.html'; // Chapter 3: The Man Who Grew Vegetable Marrows

const SAMPLE_CDN_BASE = 'https://ebook-store-api.jeremyhbullard.workers.dev';
export const SAMPLE_BOOK_URL = `${SAMPLE_CDN_BASE}/api/sample-library/download/${SAMPLE_BOOK_FILENAME}`;
export const FULL_BOOK_URL = `${SAMPLE_CDN_BASE}/api/sample-library/download/${FULL_BOOK_FILENAME}`;

export const SAMPLE_HANDLED_KEY = 'be_sample_roger_ackroyd_handled_v1';
export const SAMPLE_TUTORIAL_SEEN_KEY = 'be_sample_tutorial_seen_v2';
const VISITOR_ID_KEY = 'be_anon_visitor_id_v1';
const ANALYTICS_ENDPOINT = 'https://ebook-store-api.jeremyhbullard.workers.dev/api/analytics/sample-session';

// Pre-baked French-for-English-learners demo AI content for the Ghost Hand Tutorial on "hall" (Chapter 1)
// Used strictly during the one-time tutorial so unsigned visitors see all AI features before being prompted to sign in.
export const SAMPLE_GHOST_DEMO_HALL = {
  wordId: 's_c03s005w020',
  word: 'hall',
  machineModelName: 'AI Demo',
  machineHtml:
    'J’ai ouvert la porte d’entrée avec ma clé et je me suis volontairement attardé quelques instants dans le <span class="highlight-active">hall d’entrée</span>, en accrochant mon chapeau et le manteau léger que j’avais jugé prudent de prendre contre la fraîcheur d’un début de matinée d’automne.',
  offlineFallback: {
    installed: true,
    found: true,
    dict: { name: 'Wiktionary English–French (Full)', source: 'Wiktionary (WikDict)' },
    entry: {
      headword: 'hall',
      pos: 'noun',
      senses: [
        'hall, vestibule, entrée (pièce d’entrée d’une maison)',
        'salle, grande pièce (ex. concert hall, dining hall)',
        'couloir (anglais américain)',
      ],
    },
    conciseSummary: 'hall, vestibule, entrée',
  },
  fullExplanation: `
    <p><strong>hall</strong> (nom) — <em>hall d’entrée, vestibule</em></p>
    <p>Dans cette phrase d’Agatha Christie (<em>« purposely delayed a few moments in the hall »</em>), <strong>hall</strong> désigne l’<strong>entrée / le vestibule</strong> d’une maison anglaise, où l’on accroche son chapeau et son manteau dès qu’on passe la porte d’entrée.</p>
    <p><strong>Nuance de traduction :</strong> Le traducteur littéraire a choisi <em>« le vestibule »</em> (style classique du XX<sup>e</sup> siècle), tandis qu’en français courant d’aujourd’hui on dirait plutôt <em>« l’entrée »</em> ou <em>« le hall d’entrée »</em>.</p>
  `,
  examples: [
    {
      source: 'He left his umbrella standing in the <em>hall</em>.',
      target: 'Il a laissé son parapluie dans le <em>vestibule</em>.',
    },
    {
      source: 'Voices echoed down the long <em>hall</em>.',
      target: 'Des voix résonnaient le long du grand <em>couloir</em>.',
    },
    {
      source: 'The guests gathered in the main <em>hall</em> before dinner.',
      target: 'Les invités se sont rassemblés dans la grande <em>salle</em> avant le dîner.',
    },
    {
      source: 'She hung her coat in the front <em>hall</em>.',
      target: 'Elle a accroché son manteau dans le <em>hall d’entrée</em>.',
    },
  ],
  inflections: `
    <table class="inflections-table">
      <thead><tr><th>Forme</th><th>Anglais</th><th>Français</th></tr></thead>
      <tbody>
        <tr><td>Singulier</td><td><strong>hall</strong></td><td>le hall / le vestibule</td></tr>
        <tr><td>Pluriel</td><td><strong>halls</strong></td><td>les halls / les vestibules</td></tr>
        <tr><td>Possessif</td><td><strong>hall’s</strong></td><td>du hall</td></tr>
        <tr><td>Composé courant</td><td><strong>hallway</strong></td><td>le couloir / l’entrée</td></tr>
      </tbody>
    </table>
  `,
};

let activeAutoLoadPromise = null;
let activeEnFrDictPromise = null;

export function markSampleBookHandled(reason = 'deleted') {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SAMPLE_HANDLED_KEY, String(reason));
    }
  } catch (_) {}
}

export function isSampleBookRecord(book) {
  if (!book) return false;
  return Boolean(book.isSample || book.sampleId === SAMPLE_ROGER_ACKROYD_ID);
}

/**
 * Silently pre-loads the English–French Wiktionary offline dictionary pack (635 KB)
 * for the Sample book so users never see a dictionary download prompt.
 */
export async function ensureSampleEnFrDictionaryPreloaded() {
  if (activeEnFrDictPromise) return activeEnFrDictPromise;
  activeEnFrDictPromise = (async () => {
    try {
      markPromptedForPair('en', 'fr', 'installed');
      const installed = await getInstalledDictionaryForPair('en', 'fr');
      if (installed) return installed;
      const catalog = await fetchDictionaryCatalog();
      const packs = Array.isArray(catalog?.packs) ? catalog.packs : [];
      const enFrPack =
        packs.find((p) => p.id === 'en-fr-wiktionary') ||
        packs.find((p) => p.pairKey === 'en-fr' || (p.src === 'en' && p.tgt === 'fr'));
      if (!enFrPack) return null;
      await downloadAndInstallDictionary(enFrPack);
      markPromptedForPair('en', 'fr', 'installed');
      return await getInstalledDictionaryForPair('en', 'fr');
    } catch (err) {
      console.warn('[SampleLibrary] Silent en-fr dictionary preload warning:', err);
      return null;
    } finally {
      activeEnFrDictPromise = null;
    }
  })();
  return activeEnFrDictPromise;
}

export function getOrCreateVisitorId() {
  try {
    if (typeof localStorage !== 'undefined') {
      let id = localStorage.getItem(VISITOR_ID_KEY);
      if (id && id.length >= 8) return id;
      id = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(VISITOR_ID_KEY, id);
      return id;
    }
  } catch (_) {}
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createSampleSessionId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function pingSampleBookAnalytics({
  sessionId,
  bookKey = SAMPLE_ROGER_ACKROYD_ID,
  durationSeconds = 0,
  upgradedFull = false,
  useBeacon = false,
} = {}) {
  if (!sessionId) return;
  const payload = JSON.stringify({
    visitor_id: getOrCreateVisitorId(),
    session_id: sessionId,
    book_key: bookKey,
    duration_seconds: Math.max(0, Math.floor(Number(durationSeconds) || 0)),
    upgraded_full: Boolean(upgradedFull),
  });
  try {
    if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'text/plain;charset=UTF-8' });
      navigator.sendBeacon(ANALYTICS_ENDPOINT, blob);
      return;
    }
    fetch(ANALYTICS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch (_) {}
}

export async function downloadBeWithProgress(url, onProgress = null) {
  const resp = await fetch(url, { mode: 'cors' });
  if (!resp.ok) {
    throw new Error(`Download failed (HTTP ${resp.status})`);
  }

  const totalBytes =
    Number(resp.headers.get('X-File-Size') || resp.headers.get('Content-Length') || 0) || 0;

  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const buf = await resp.arrayBuffer();
    if (onProgress) onProgress(100, buf.byteLength, buf.byteLength);
    return buf;
  }

  const reader = resp.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastEmit = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      loaded += value.byteLength;
      const now = Date.now();
      if (onProgress && (now - lastEmit >= 120 || (totalBytes > 0 && loaded >= totalBytes))) {
        lastEmit = now;
        const pct = totalBytes > 0 ? Math.min(100, Math.round((loaded / totalBytes) * 100)) : 50;
        onProgress(pct, loaded, totalBytes);
      }
    }
  }

  const combined = new Uint8Array(loaded);
  let offset = 0;
  for (const ch of chunks) {
    combined.set(ch, offset);
    offset += ch.byteLength;
  }
  if (onProgress) onProgress(100, loaded, totalBytes || loaded);
  return combined.buffer;
}

export async function importBeArrayBuffer(arrayBuffer, fileName, extraMeta = {}, onProgress = null) {
  if (onProgress) onProgress(5, 'Unzipping book bundle...');
  const zip = await JSZip.loadAsync(arrayBuffer);

  const epubFile = Object.values(zip.files).find((f) => !f.dir && f.name.endsWith('.epub'));
  if (!epubFile) {
    throw new Error('Could not find an .epub inside the downloaded bundle.');
  }

  if (onProgress) onProgress(18, 'Extracting EPUB & cover art...');
  const epubBuffer = await epubFile.async('arraybuffer');

  const book = ePub(epubBuffer);
  const epubMetadata = await book.loaded.metadata;
  const coverUrl = await book.coverUrl();
  let coverBlob = null;
  if (coverUrl) {
    try {
      const coverResp = await fetch(coverUrl);
      coverBlob = await coverResp.blob();
    } catch (_) {}
  }

  if (onProgress) onProgress(30, 'Detecting language pair...');
  const langInfo = await detectEpubLanguagePair(epubBuffer);

  let manifestJson = null;
  const manifestEntry = Object.values(zip.files).find(
    (f) => !f.dir && /(^|\/)bilingual_manifest\.json$/i.test(f.name)
  );
  if (manifestEntry) {
    try {
      manifestJson = JSON.parse(await manifestEntry.async('text'));
    } catch (_) {}
  }

  if (onProgress) onProgress(40, 'Loading word alignment database...');
  let mappingsDbBuffer = null;
  const dbFiles = Object.values(zip.files).filter((f) => !f.dir && f.name.endsWith('.db'));
  if (dbFiles.length > 0) {
    const chapterDbs = dbFiles.filter((f) => f.name.includes('_c'));
    if (chapterDbs.length > 0) {
      const chaptersMap = {};
      for (const cdb of chapterDbs) {
        const match = cdb.name.match(/_c(\d+)\.db$/);
        if (match) {
          chaptersMap[`c${match[1]}`] = await cdb.async('arraybuffer');
        }
      }
      mappingsDbBuffer = { isSplit: true, chapters: chaptersMap };
    } else {
      mappingsDbBuffer = await dbFiles[0].async('arraybuffer');
    }
  }

  let lcplData = null;
  const lcplFile = Object.values(zip.files).find((f) => !f.dir && f.name.endsWith('.lcpl'));
  if (lcplFile) {
    try {
      lcplData = JSON.parse(await lcplFile.async('text'));
    } catch (_) {}
  }

  const resolvedIsSample =
    extraMeta.isSample !== undefined ? Boolean(extraMeta.isSample) : Boolean(manifestJson?.isSample);
  const resolvedSampleId =
    extraMeta.sampleId !== undefined ? extraMeta.sampleId : (manifestJson?.sampleId || null);

  const metadata = {
    sourceFileName: fileName,
    title: epubMetadata.title || manifestJson?.title || fileName.replace(/\.(be|zip)$/i, ''),
    author: epubMetadata.creator || manifestJson?.author || 'Unknown Author',
    hasLcp: !!lcplData,
    cover: coverBlob,
    translationType: manifestJson?.translationType || 'human',
    sourceLang: langInfo.sourceLang,
    targetLang: langInfo.targetLang,
    languagePair: langInfo.languagePair,
    isSample: resolvedIsSample,
    sampleId: resolvedSampleId,
    fullBookUrl: extraMeta.fullBookUrl || (resolvedIsSample ? FULL_BOOK_URL : null),
  };

  if (onProgress) onProgress(50, 'Saving book into Library...');
  const newBookId = await saveBook(metadata, epubBuffer, lcplData, mappingsDbBuffer);

  // Task 3: Open Sample book immediately on Chapter 1 (Dr. Sheppard at The Breakfast Table)
  if (resolvedIsSample) {
    try {
      await saveBookLocation(newBookId, { cfi: '', href: SAMPLE_START_HREF, pageIndex: 0 });
    } catch (_) {}
    // Task 5: Pre-load English-French Wiktionary dictionary silently
    ensureSampleEnFrDictionaryPreloaded().catch(() => {});
  }

  await importAudioClipsFromZip(newBookId, zip, (audioPct, statusMsg) => {
    if (onProgress) {
      const mapped = 52 + Math.round((Number(audioPct || 0) / 100) * 46);
      onProgress(mapped, statusMsg || 'Importing synced audiobook...');
    }
  });

  if (onProgress) onProgress(100, '✓ Ready to read!');
  return { bookId: newBookId, title: metadata.title };
}

export async function ensureDefaultSampleBookLoaded(existingBooks = [], onProgress = null) {
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(SAMPLE_HANDLED_KEY)) {
      return null;
    }
  } catch (_) {}

  const alreadyHasBook = (existingBooks || []).some((b) => {
    if (b.sampleId === SAMPLE_ROGER_ACKROYD_ID) return true;
    const t = String(b.title || '').toLowerCase();
    return t.includes('murder of roger ackroyd');
  });
  if (alreadyHasBook) {
    // Still ensure en-fr dictionary is preloaded if they already have the sample
    const existingSample = (existingBooks || []).find((b) => isSampleBookRecord(b));
    if (existingSample) ensureSampleEnFrDictionaryPreloaded().catch(() => {});
    return null;
  }

  if (activeAutoLoadPromise) return activeAutoLoadPromise;

  activeAutoLoadPromise = (async () => {
    try {
      // Kick off en-fr dictionary preload in parallel with sample download
      ensureSampleEnFrDictionaryPreloaded().catch(() => {});

      if (onProgress) onProgress(5, 'Downloading free sample book...');
      const arrayBuffer = await downloadBeWithProgress(SAMPLE_BOOK_URL, (pct, loaded, total) => {
        if (!onProgress) return;
        const dlPct = Math.round((pct / 100) * 50);
        const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
        const mbTotal = total > 0 ? ` / ${(total / (1024 * 1024)).toFixed(1)} MB` : ' MB';
        onProgress(dlPct, `Downloading free sample (${mbLoaded}${mbTotal})...`);
      });

      const imported = await importBeArrayBuffer(
        arrayBuffer,
        SAMPLE_BOOK_FILENAME,
        {
          isSample: true,
          sampleId: SAMPLE_ROGER_ACKROYD_ID,
          fullBookUrl: FULL_BOOK_URL,
        },
        (impPct, statusText) => {
          if (!onProgress) return;
          const totalPct = 50 + Math.round((impPct / 100) * 50);
          onProgress(totalPct, statusText);
        }
      );

      return imported?.bookId || null;
    } catch (err) {
      console.warn('[SampleLibrary] Auto-load sample book failed:', err);
      return null;
    } finally {
      activeAutoLoadPromise = null;
    }
  })();

  return activeAutoLoadPromise;
}

export async function upgradeSampleToFullBook(sampleBookId, fullBookUrl = FULL_BOOK_URL, onProgress = null, sessionId = null) {
  const targetUrl = fullBookUrl || FULL_BOOK_URL;

  if (onProgress) onProgress(2, 'Connecting to sample library...');
  const arrayBuffer = await downloadBeWithProgress(targetUrl, (pct, loaded, total) => {
    if (!onProgress) return;
    const dlPct = Math.max(2, Math.round((pct / 100) * 62));
    const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
    const mbTotal = total > 0 ? ` / ${(total / (1024 * 1024)).toFixed(1)} MB` : ' MB';
    onProgress(dlPct, `Downloading full book (${mbLoaded}${mbTotal})...`);
  });

  const imported = await importBeArrayBuffer(
    arrayBuffer,
    FULL_BOOK_FILENAME,
    {
      isSample: false,
      sampleId: null,
      fullBookUrl: null,
    },
    (impPct, statusText) => {
      if (!onProgress) return;
      const mapped = 62 + Math.round((impPct / 100) * 34);
      onProgress(mapped, statusText);
    }
  );

  // Task 2: Open full book immediately on Chapter 3 ("The Man Who Grew Vegetable Marrows")
  if (imported?.bookId) {
    try {
      await saveBookLocation(imported.bookId, {
        cfi: '',
        href: FULL_BOOK_START_HREF,
        pageIndex: 0,
      });
    } catch (_) {}
  }

  markSampleBookHandled('upgraded');

  if (onProgress) onProgress(98, 'Removing sample copy...');
  if (sampleBookId) {
    try {
      await deleteBook(sampleBookId);
    } catch (delErr) {
      console.warn('[SampleLibrary] Could not delete sample book after upgrade:', delErr);
    }
  }

  if (sessionId) {
    pingSampleBookAnalytics({
      sessionId,
      bookKey: SAMPLE_ROGER_ACKROYD_ID,
      upgradedFull: true,
    });
  }

  if (onProgress) onProgress(100, '✓ Opening Chapter 3...');
  return { newBookId: imported.bookId, title: imported.title };
}
