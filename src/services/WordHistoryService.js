import JSZip from 'jszip';
import { Capacitor } from '@capacitor/core';
import { db } from '../db';
import { GOOGLE_CLIENT_ID } from './ReaderAuthService';
import {
  lookupOfflineWord,
  getInstalledDictionaryForPair,
  getPairKey,
  normalizeLangCode,
  LANGUAGE_LABELS,
} from './OfflineDictionaryService';
import { hasAiAccess, sendAiChatCompletion } from './AiCreditService';

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

function cleanWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function cleanWord(text) {
  return cleanWhitespace(text).replace(/^[.,/#!$%^&*;:{}=\-_`~()"'«»“”‘’¿¡?،؛]+|[.,/#!$%^&*;:{}=\-_`~()"'«»“”‘’¿¡?،؛]+$/g, '').trim();
}

function notifyHistoryChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('beWordHistoryUpdated'));
  }
}

/**
 * Record or update a word in Word History (triggered by long-press/right-click or Star button).
 * Deduplicates by (bookId, wordId) when wordId is present, else (bookId, chapterKey, wordLower).
 */
export async function recordWordHistory({
  bookId,
  bookTitle = 'Untitled Book',
  bookAuthor = '',
  chapterKey = 'ch_0',
  chapterTitle = 'Chapter',
  chapterIndex = 0,
  word = '',
  wordId = '',
  definition = '',
  definitionSource = '',
  sentence = '',
  translation = '',
  sourceLang = '',
  targetLang = 'EN',
  isStarred = undefined,
  source = 'longpress',
}) {
  const cleaned = cleanWord(word);
  if (!cleaned || !bookId) return null;

  const wordLower = cleaned.toLowerCase();
  const normBookId = Number(bookId) || bookId;
  const normChapterKey = String(chapterKey || chapterTitle || 'ch_0');
  const normChapterTitle = cleanWhitespace(chapterTitle) || 'Chapter';
  const normDef = cleanWhitespace(definition);
  const normSentence = cleanWhitespace(sentence);
  const normTranslation = cleanWhitespace(translation);
  const now = Date.now();

  try {
    let existing = null;
    if (wordId) {
      const byWordId = await db.wordHistory.where('wordId').equals(String(wordId)).toArray();
      existing = byWordId.find((r) => String(r.bookId) === String(normBookId)) || null;
    }
    if (!existing) {
      const byBook = await db.wordHistory.where('bookId').equals(normBookId).toArray();
      existing = byBook.find((r) => r.chapterKey === normChapterKey && r.wordLower === wordLower) || null;
    }

    if (existing) {
      const patch = {
        bookTitle: cleanWhitespace(bookTitle) || existing.bookTitle,
        bookAuthor: cleanWhitespace(bookAuthor) || existing.bookAuthor || '',
        chapterKey: normChapterKey,
        chapterTitle: normChapterTitle || existing.chapterTitle,
        chapterIndex: typeof chapterIndex === 'number' ? chapterIndex : (existing.chapterIndex ?? 0),
        word: cleaned,
        wordId: wordId ? String(wordId) : (existing.wordId || ''),
        definition: normDef || existing.definition || '',
        definitionSource: definitionSource || existing.definitionSource || (normDef ? 'alignment' : 'none'),
        sentence: normSentence || existing.sentence || '',
        translation: normTranslation || existing.translation || '',
        sourceLang: (sourceLang || existing.sourceLang || '').toUpperCase(),
        targetLang: (targetLang || existing.targetLang || 'EN').toUpperCase(),
        updatedAt: now,
      };
      if (typeof isStarred === 'boolean') {
        patch.isStarred = isStarred ? 1 : 0;
      }
      await db.wordHistory.update(existing.id, patch);
      notifyHistoryChanged();
      return { id: existing.id, ...existing, ...patch };
    }

    const record = {
      bookId: normBookId,
      bookTitle: cleanWhitespace(bookTitle) || 'Untitled Book',
      bookAuthor: cleanWhitespace(bookAuthor) || '',
      chapterKey: normChapterKey,
      chapterTitle: normChapterTitle,
      chapterIndex: typeof chapterIndex === 'number' ? chapterIndex : 0,
      word: cleaned,
      wordLower,
      wordId: wordId ? String(wordId) : '',
      definition: normDef,
      definitionSource: definitionSource || (normDef ? 'alignment' : 'none'),
      sentence: normSentence,
      translation: normTranslation,
      sourceLang: (sourceLang || '').toUpperCase(),
      targetLang: (targetLang || 'EN').toUpperCase(),
      isStarred: isStarred ? 1 : 0,
      source,
      createdAt: now,
      updatedAt: now,
    };
    const id = await db.wordHistory.add(record);
    notifyHistoryChanged();
    return { id, ...record };
  } catch (err) {
    console.warn('recordWordHistory failed:', err);
    return null;
  }
}

/**
 * Enrich an existing word history entry's definition once dictionary or AI lookup completes.
 */
export async function updateWordHistoryDefinition(entryId, definition, definitionSource = '') {
  const normDef = cleanWhitespace(definition);
  if (!entryId || !normDef) return;
  try {
    const patch = { definition: normDef, updatedAt: Date.now() };
    if (definitionSource) patch.definitionSource = definitionSource;
    await db.wordHistory.update(entryId, patch);
    notifyHistoryChanged();
  } catch (err) {
    console.warn('updateWordHistoryDefinition failed:', err);
  }
}

/**
 * Task 3: Resolve a clean dictionary definition for Word History:
 *   1. User's installed offline dictionary for (sourceLang, targetLang)
 *   2. Lightweight AI gloss summary grouped by part(s) of speech (if credits/BYOK available)
 */
export async function resolveWordHistoryDefinition({
  word,
  embeddedLemma = '',
  sourceLang = 'de',
  targetLang = 'en',
  apiKey = '',
  model = 'google/gemini-2.5-flash-lite',
} = {}) {
  const cleaned = cleanWord(word);
  if (!cleaned) return null;

  // 1. Try installed offline dictionary first (instant, $0, offline)
  try {
    const offline = await lookupOfflineWord(cleaned, sourceLang, targetLang, embeddedLemma);
    if (offline?.found && offline.conciseSummary) {
      return { definition: offline.conciseSummary, source: 'dictionary' };
    }
  } catch (err) {
    console.warn('Offline word history lookup warning:', err);
  }

  // 2. Fallback to concise AI POS + gloss summary if AI Credits or BYOK key are available
  if (hasAiAccess(apiKey)) {
    try {
      const sCode = normalizeLangCode(sourceLang);
      const tCode = normalizeLangCode(targetLang);
      const sName = LANGUAGE_LABELS[sCode] || sCode.toUpperCase();
      const tName = LANGUAGE_LABELS[tCode] || tCode.toUpperCase();
      const resp = await sendAiChatCompletion(
        {
          model: model || 'google/gemini-2.5-flash-lite',
          max_tokens: 90,
          temperature: 0.1,
          messages: [
            {
              role: 'user',
              content: `Give a concise dictionary summary for the ${sName} word "${cleaned}" in ${tName}. List common glosses grouped by abbreviated part(s) of speech (e.g., "v. to run, to walk; n. course, barrel"). Return ONLY one plain line with no markdown or extra commentary.`,
            },
          ],
        },
        apiKey
      );
      if (resp && resp.ok) {
        const json = await resp.json().catch(() => null);
        const raw = json?.choices?.[0]?.message?.content || '';
        const cleanedAi = cleanWhitespace(raw.replace(/^["'`*]+|["'`*]+$/g, '').replace(/\*\*/g, ''));
        if (cleanedAi && cleanedAi.toLowerCase() !== cleaned.toLowerCase()) {
          return { definition: cleanedAi.slice(0, 200), source: 'ai' };
        }
      }
    } catch (aiErr) {
      console.warn('AI gloss summary fallback warning:', aiErr);
    }
  }

  return null;
}

/**
 * Finds language pairs present in Word History that do not yet have an offline dictionary installed.
 */
export async function findWordHistoryPairsMissingDictionary() {
  try {
    const allWords = await db.wordHistory.toArray();
    if (!allWords || allWords.length === 0) return [];

    const pairMap = new Map();
    for (const w of allWords) {
      const src = normalizeLangCode(w.sourceLang || '');
      const tgt = normalizeLangCode(w.targetLang || 'en');
      if (!src) continue;
      const pk = getPairKey(src, tgt);
      if (!pairMap.has(pk)) {
        pairMap.set(pk, { pairKey: pk, srcLang: src, tgtLang: tgt, wordCount: 0, needsDefCount: 0 });
      }
      const entry = pairMap.get(pk);
      entry.wordCount += 1;
      if (w.definitionSource !== 'dictionary') {
        entry.needsDefCount += 1;
      }
    }

    const missing = [];
    for (const info of pairMap.values()) {
      const installed = await getInstalledDictionaryForPair(info.srcLang, info.tgtLang);
      if (!installed && info.wordCount > 0) {
        missing.push(info);
      }
    }
    missing.sort((a, b) => b.wordCount - a.wordCount);
    return missing;
  } catch (err) {
    console.warn('findWordHistoryPairsMissingDictionary failed:', err);
    return [];
  }
}

/**
 * Upgrades definitions for all Word History rows matching (srcLang, tgtLang)
 * using the newly installed offline dictionary.
 */
export async function backfillWordHistoryDefinitionsForPair(srcLang, tgtLang) {
  const targetPair = getPairKey(srcLang, tgtLang);
  const installed = await getInstalledDictionaryForPair(srcLang, tgtLang);
  if (!installed) return { updatedCount: 0, totalChecked: 0 };

  let updatedCount = 0;
  let totalChecked = 0;
  try {
    const allWords = await db.wordHistory.toArray();
    for (const row of allWords) {
      const rowPair = getPairKey(row.sourceLang || '', row.targetLang || 'en');
      if (rowPair !== targetPair) continue;
      // Refresh entries that don't yet have a dictionary definition (missing, alignment, or legacy)
      if (row.definitionSource === 'dictionary' && row.definition) continue;
      totalChecked += 1;
      const res = await lookupOfflineWord(row.word, srcLang, tgtLang);
      if (res?.found && res.conciseSummary) {
        await db.wordHistory.update(row.id, {
          definition: res.conciseSummary,
          definitionSource: 'dictionary',
          updatedAt: Date.now(),
        });
        updatedCount += 1;
      }
    }
    if (updatedCount > 0) {
      notifyHistoryChanged();
    }
  } catch (err) {
    console.warn('backfillWordHistoryDefinitionsForPair failed:', err);
  }
  return { updatedCount, totalChecked, dictName: installed.name };
}

/**
 * Toggle starred highlight status for a word.
 * - When starring: keeps word highlighted permanently in text AND adds/updates it in Word History.
 * - When unstarring: clears permanent highlight (`isStarred = 0`).
 */
export async function toggleStarredWord(entry) {
  const normBookId = Number(entry.bookId) || entry.bookId;
  const cleaned = cleanWord(entry.word);
  if (!normBookId || !cleaned) return { starred: false };

  const wordLower = cleaned.toLowerCase();
  const wordId = entry.wordId ? String(entry.wordId) : '';
  const chapterKey = String(entry.chapterKey || entry.chapterTitle || 'ch_0');

  try {
    let existing = null;
    if (wordId) {
      const byWordId = await db.wordHistory.where('wordId').equals(wordId).toArray();
      existing = byWordId.find((r) => String(r.bookId) === String(normBookId)) || null;
    }
    if (!existing) {
      const byBook = await db.wordHistory.where('bookId').equals(normBookId).toArray();
      existing = byBook.find((r) => r.chapterKey === chapterKey && r.wordLower === wordLower) || null;
    }

    if (existing && existing.isStarred) {
      await db.wordHistory.update(existing.id, { isStarred: 0, updatedAt: Date.now() });
      notifyHistoryChanged();
      return { starred: false, record: { ...existing, isStarred: 0 } };
    }

    const saved = await recordWordHistory({
      ...entry,
      isStarred: true,
      source: 'star',
    });
    return { starred: true, record: saved };
  } catch (err) {
    console.warn('toggleStarredWord failed:', err);
    return { starred: false };
  }
}

export async function getStarredWordIdsForBook(bookId) {
  const normBookId = Number(bookId) || bookId;
  const result = new Set();
  if (!normBookId) return result;
  try {
    const rows = await db.wordHistory.where('bookId').equals(normBookId).toArray();
    rows.forEach((r) => {
      if (r.isStarred && r.wordId) {
        result.add(String(r.wordId));
      }
    });
  } catch (err) {
    console.warn('getStarredWordIdsForBook failed:', err);
  }
  return result;
}

export async function deleteWordHistoryEntries(ids = []) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  try {
    await db.wordHistory.bulkDelete(ids);
    notifyHistoryChanged();
  } catch (err) {
    console.warn('deleteWordHistoryEntries failed:', err);
  }
}

/**
 * Load library books + grouped word history by Book -> Chapter -> Words.
 */
export async function getGroupedWordHistory() {
  const [libraryBooks, allWords] = await Promise.all([
    db.books.orderBy('dateAdded').reverse().toArray().catch(() => []),
    db.wordHistory.toArray().catch(() => []),
  ]);

  const bookMap = new Map();

  libraryBooks.forEach((b) => {
    bookMap.set(String(b.id), {
      id: b.id,
      title: b.title || 'Untitled Book',
      author: b.author || '',
      sourceLang: '',
      targetLang: 'EN',
      chaptersMap: new Map(),
    });
  });

  allWords.forEach((w) => {
    const bKey = String(w.bookId);
    if (!bookMap.has(bKey)) {
      bookMap.set(bKey, {
        id: w.bookId,
        title: w.bookTitle || 'Untitled Book',
        author: w.bookAuthor || '',
        sourceLang: w.sourceLang || '',
        targetLang: w.targetLang || 'EN',
        chaptersMap: new Map(),
      });
    }
    const bookEntry = bookMap.get(bKey);
    if (!bookEntry.sourceLang && w.sourceLang) bookEntry.sourceLang = w.sourceLang;
    if (w.targetLang) bookEntry.targetLang = w.targetLang;

    const chKey = w.chapterKey || w.chapterTitle || 'ch_0';
    if (!bookEntry.chaptersMap.has(chKey)) {
      bookEntry.chaptersMap.set(chKey, {
        id: `${bKey}::${chKey}`,
        key: chKey,
        title: w.chapterTitle || 'Chapter',
        index: typeof w.chapterIndex === 'number' ? w.chapterIndex : 9999,
        words: [],
      });
    }
    bookEntry.chaptersMap.get(chKey).words.push(w);
  });

  const PALETTES = [
    'linear-gradient(135deg, #0ea5e9, #2563eb)',
    'linear-gradient(135deg, #7c3aed, #db2777)',
    'linear-gradient(135deg, #d97706, #b45309)',
    'linear-gradient(135deg, #059669, #0d9488)',
    'linear-gradient(135deg, #0284c7, #4f46e5)',
    'linear-gradient(135deg, #e11d48, #9333ea)',
  ];

  const books = Array.from(bookMap.values()).map((b, idx) => {
    const chapters = Array.from(b.chaptersMap.values())
      .sort((a, c) => (a.index !== c.index ? a.index - c.index : a.title.localeCompare(c.title)))
      .map((ch) => ({
        ...ch,
        words: ch.words.sort((a, c) => (a.createdAt || 0) - (c.createdAt || 0)),
      }));

    const src = (b.sourceLang || '').toUpperCase();
    const trg = (b.targetLang || 'EN').toUpperCase();
    const rtl = ['AR', 'HE', 'FA', 'UR'].includes(src);
    const abbr = (b.title || 'BK')
      .replace(/[^A-Za-z0-9\u0600-\u06FF\s]/g, '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p.charAt(0).toUpperCase())
      .join('') || 'BK';

    return {
      id: b.id,
      title: b.title,
      author: b.author,
      langPair: src ? `${src} → ${trg}` : '',
      rtl,
      color: PALETTES[idx % PALETTES.length],
      abbr,
      chapters,
    };
  });

  return books;
}

/* ============================================================================
   EXPORTERS: CSV (UTF-8 BOM), REAL OOXML XLSX (via JSZip), GOOGLE SHEETS DRIVE
   ============================================================================ */

function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCsvString(rows, includeMeta = true) {
  const headers = includeMeta
    ? ['Book', 'Chapter', 'Word', 'In-Context Definition', 'Example Sentence', 'Translation Sentence']
    : ['Word', 'In-Context Definition', 'Example Sentence', 'Translation Sentence'];

  const lines = [headers.map(csvCell).join(',')];
  rows.forEach((r) => {
    const vals = includeMeta
      ? [r.book, r.chapter, r.word, r.definition, r.sentence, r.translation]
      : [r.word, r.definition, r.sentence, r.translation];
    lines.push(vals.map(csvCell).join(','));
  });
  return '\uFEFF' + lines.join('\r\n');
}

export function buildCsvBlob(rows, includeMeta = true) {
  return new Blob([buildCsvString(rows, includeMeta)], { type: 'text/csv;charset=utf-8;' });
}

function xmlEscape(val) {
  return String(val ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetter(idx) {
  let s = '';
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * Generates a 100% spec-compliant modern OOXML .xlsx spreadsheet using JSZip.
 * Opens cleanly in Excel, Google Sheets, Apple Numbers, LibreOffice, and Android apps.
 */
export async function buildXlsxBlob(rows, includeMeta = true) {
  const headers = includeMeta
    ? ['Book', 'Chapter', 'Word', 'In-Context Definition', 'Example Sentence', 'Translation Sentence']
    : ['Word', 'In-Context Definition', 'Example Sentence', 'Translation Sentence'];

  const colWidths = includeMeta
    ? [28, 28, 18, 34, 48, 48]
    : [20, 36, 52, 52];

  const colsXml = colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  const buildRowXml = (values, rowNum, styleIdx) => {
    const cells = values
      .map((val, colIdx) => {
        const ref = `${colIndexToLetter(colIdx)}${rowNum}`;
        return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${xmlEscape(val)}</t></is></c>`;
      })
      .join('');
    return `<row r="${rowNum}">${cells}</row>`;
  };

  const sheetRows = [buildRowXml(headers, 1, 1)];
  rows.forEach((r, i) => {
    const vals = includeMeta
      ? [r.book, r.chapter, r.word, r.definition, r.sentence, r.translation]
      : [r.word, r.definition, r.sentence, r.translation];
    sheetRows.push(buildRowXml(vals, i + 2, 2));
  });

  const lastCol = colIndexToLetter(headers.length - 1);
  const lastRow = rows.length + 1;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Word History" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><color rgb="FF111827"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">
      <alignment vertical="center" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">
      <alignment vertical="top" wrapText="1"/>
    </xf>
  </cellXfs>
</styleSheet>`;

  const sheet1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:${lastCol}${lastRow}"/>
  <sheetViews>
    <sheetView tabSelected="1" workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <cols>${colsXml}</cols>
  <sheetData>${sheetRows.join('')}</sheetData>
</worksheet>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.folder('_rels').file('.rels', rootRelsXml);
  const xl = zip.folder('xl');
  xl.file('workbook.xml', workbookXml);
  xl.folder('_rels').file('workbook.xml.rels', workbookRelsXml);
  xl.file('styles.xml', stylesXml);
  xl.folder('worksheets').file('sheet1.xml', sheet1Xml);

  return await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    compression: 'DEFLATE',
  });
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
 * Downloads a Blob on Web, or writes & invokes native Share sheet on Android.
 */
export async function downloadOrShareBlob(blob, filename) {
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
        url: written.uri,
        dialogTitle: 'Export Flashcards',
      });
      return { shared: true };
    } catch (err) {
      console.warn('Native share fallback to download:', err);
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { downloaded: true };
}

function ensureGisLoaded() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') return reject(new Error('Browser required.'));
    if (window.google?.accounts?.oauth2) return resolve(true);
    let script = document.querySelector(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = GIS_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    const timeout = setTimeout(() => reject(new Error('Google Sign-In script timed out.')), 10000);
    script.addEventListener('load', () => {
      clearTimeout(timeout);
      if (window.google?.accounts?.oauth2) resolve(true);
      else reject(new Error('Google OAuth library unavailable.'));
    }, { once: true });
    script.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error('Could not load Google Sign-In library.'));
    }, { once: true });
  });
}

function requestGoogleDriveAccessToken() {
  return new Promise(async (resolve, reject) => {
    try {
      await ensureGisLoaded();
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: DRIVE_FILE_SCOPE,
        callback: (resp) => {
          if (resp && resp.access_token) {
            resolve(resp.access_token);
          } else {
            reject(new Error(resp?.error_description || resp?.error || 'Google Drive authorization was cancelled.'));
          }
        },
        error_callback: (err) => {
          reject(new Error(err?.type === 'popup_closed' ? 'Google authorization popup was closed.' : 'Could not open Google Drive authorization.'));
        },
      });
      client.requestAccessToken({ prompt: '' });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Uploads selected flashcard words directly to the user's Google Drive as a native Google Sheet
 * using Google's narrow non-sensitive `drive.file` scope.
 */
export async function exportToGoogleSheets(rows, includeMeta = true, title = 'BilingualEdition Word History') {
  const isNative = typeof Capacitor !== 'undefined' && Boolean(Capacitor.isNativePlatform?.());
  if (isNative) {
    throw new Error('To send directly to Google Drive, open reader.bilingualedition.com in your browser, or export CSV/XLSX here.');
  }
  const accessToken = await requestGoogleDriveAccessToken();
  const csvContent = buildCsvString(rows, includeMeta);

  const boundary = '-------bilingualedition_sheet_' + Date.now();
  const metadata = {
    name: title,
    mimeType: 'application/vnd.google-apps.spreadsheet',
  };

  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: text/csv; charset=UTF-8\r\n\r\n` +
    `${csvContent}\r\n` +
    `--${boundary}--`;

  const resp = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.id) {
    const apiMsg = data?.error?.message || `Google Drive upload failed (HTTP ${resp.status}).`;
    throw new Error(apiMsg);
  }
  const sheetUrl = data.webViewLink || `https://docs.google.com/spreadsheets/d/${data.id}/edit`;
  return { id: data.id, name: data.name, url: sheetUrl };
}
