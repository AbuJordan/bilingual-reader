import JSZip from 'jszip';
import { saveBook, getAllBooks } from '../db';
import { importAudioClipsFromZip, detectEpubLanguagePair } from './TtsAudioCacheService';

const importedUrls = new Set();

export function clearImportedUrls() {
  importedUrls.clear();
}

/**
 * Downloads an alignment .zip bundle, extracts app.epub & mappings.db,
 * auto-populates the Reader Library database, and triggers notifications.
 * 
 * @param {string} zipUrl - Download URL for the finished zip bundle
 * @param {string} defaultTitle - Fallback book title
 * @param {function} onComplete - Callback when book is auto-imported
 */
export function formatBilingualFilename(jobId = '', rawFilename = '') {
  let cleanName = rawFilename || jobId || 'bilingual_ebook';
  cleanName = cleanName
    .replace(/^aligned_/, '')
    .replace(/_bundle\.(zip|be)$/i, '')
    .replace(/\.(zip|be)$/i, '')
    .replace(/^job_\d+_\d+_/, '');
  cleanName = cleanName.replace(/_decrypted/gi, '');

  let srcLang = 'EN';
  let tgtLang = 'DE';

  const langMatch = cleanName.match(/_([a-z]{2})$/i);
  if (langMatch) {
    tgtLang = langMatch[1].toUpperCase();
    cleanName = cleanName.substring(0, cleanName.length - 3);
  }

  cleanName = cleanName.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleanName) cleanName = "Bilingual Ebook";
  
  return `${cleanName} (${srcLang}_&_${tgtLang}).be`;
}

async function saveToNativeDocumentsFolder(jobId, rawFilename, arrayBuffer) {
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const targetFilename = formatBilingualFilename(jobId, rawFilename);
    const targetPath = `BilingualEditions/${targetFilename}`;
    const targetDir = Directory.Downloads || Directory.Documents;

    // Check if file already exists in Download/BilingualEditions/ to prevent duplicates
    try {
      const existing = await Filesystem.stat({
        path: targetPath,
        directory: targetDir
      });
      if (existing && existing.size > 0) {
        console.log(`[AutoImport] File already exists natively at Download/${targetPath}, skipping duplicate write.`);
        return;
      }
    } catch (statErr) {
      // File does not exist yet, proceed to write
    }

    let binary = '';
    const bytes = new Uint8Array(arrayBuffer);
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const base64Data = window.btoa(binary);

    await Filesystem.writeFile({
      path: targetPath,
      data: base64Data,
      directory: targetDir,
      recursive: true
    });
    console.log(`✓ Automatically saved single backup zip to Native Download/${targetPath}`);

    try {
      fetch('https://bilingual-epub-generator-622300804783.us-central1.run.app/api/alignment/confirm-download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_id: jobId || rawFilename, device: 'Android Client (AutoImport)' })
      }).catch(() => {});
    } catch (pingErr) {}
  } catch (fsErr) {
    console.warn("[AutoImport] Filesystem write warning:", fsErr);
  }
}

export async function importAlignedZipBundle(zipUrl, defaultTitle = "Bilingual Edition", jobId = null, onComplete = null, onProgress = null) {
  if (importedUrls.has(zipUrl)) {
    console.log(`[AutoImport] Skipping already imported bundle: ${zipUrl}`);
    return null;
  }

  try {
    if (onProgress) onProgress(20, 'Downloading aligned zip bundle from Cloud Run...');
    await new Promise(resolve => setTimeout(resolve, 0));

    console.log(`[AutoImport] Downloading finished bundle from ${zipUrl}...`);
    const resp = await fetch(zipUrl);
    if (!resp.ok) throw new Error(`HTTP error ${resp.status}`);
    const zipData = await resp.arrayBuffer();

    if (onProgress) onProgress(50, 'Saving bundle to Documents folder & decompressing...');
    await new Promise(resolve => setTimeout(resolve, 0));

    // Save single copy to native device Documents folder automatically
    const rawFilename = zipUrl.split('/').pop() || 'aligned_bilingual_edition.be';
    const cleanFilename = decodeURIComponent(rawFilename);
    saveToNativeDocumentsFolder(jobId, cleanFilename, zipData);

    const zip = await JSZip.loadAsync(zipData);
    
    let epubBuffer = null;
    let mappingsDbBuffer = null;
    let lcplData = null;

    const epubFile = Object.values(zip.files).find(f => f.name.endsWith('.epub'));
    const dbFile = Object.values(zip.files).find(f => f.name.endsWith('.db'));
    const lcplFile = Object.values(zip.files).find(f => f.name.endsWith('.lcpl'));

    if (!epubFile) {
      throw new Error("No .epub file found in downloaded alignment bundle");
    }

    epubBuffer = await epubFile.async('arraybuffer');

    // Extract metadata & cover from EPUB with UI thread yields
    let title = defaultTitle || 'Bilingual Edition';
    let author = 'Unknown Author';
    let coverDataUrl = null;

    try {
      await new Promise(r => setTimeout(r, 0));
      const epubZip = await JSZip.loadAsync(epubBuffer);
      const opfEntry = Object.values(epubZip.files).find(f => f.name.endsWith('.opf'));
      if (opfEntry) {
        const opfText = await opfEntry.async('text');
        const titleMatch = opfText.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i);
        if (titleMatch && titleMatch[1]) {
          const cleanT = titleMatch[1].replace(/\uFFFD/g, '').trim();
          if (cleanT) title = cleanT;
        }
        const creatorMatch = opfText.match(/<dc:creator[^>]*>([^<]+)<\/dc:creator>/i);
        if (creatorMatch && creatorMatch[1]) {
          const cleanA = creatorMatch[1].replace(/\uFFFD/g, '').trim();
          if (cleanA) author = cleanA;
        }
      }

      await new Promise(r => setTimeout(r, 0));
      const imageFiles = Object.values(epubZip.files).filter(f => !f.dir && /\.(jpg|jpeg|png|webp|gif)$/i.test(f.name));
      if (imageFiles.length > 0) {
        imageFiles.sort((a, b) => {
          const aCover = a.name.toLowerCase().includes('cover');
          const bCover = b.name.toLowerCase().includes('cover');
          if (aCover && !bCover) return -1;
          if (!aCover && bCover) return 1;
          return 0;
        });
        const targetEntry = imageFiles[0];
        const base64Str = await targetEntry.async('base64');
        if (base64Str && base64Str.length < 500000) {
          const ext = targetEntry.name.split('.').pop().toLowerCase();
          const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
          coverDataUrl = `data:${mime};base64,${base64Str}`;
        }
      }
    } catch (zipMetaErr) {
      console.warn("[AutoImport] JSZip metadata extraction warning:", zipMetaErr);
    }

    const dbFiles = Object.values(zip.files).filter(f => f.name.endsWith('.db'));
    if (dbFiles.length > 0) {
      const chapterDbs = dbFiles.filter(f => f.name.includes('_c'));
      if (chapterDbs.length > 0) {
        const chaptersMap = {};
        for (const cdb of chapterDbs) {
          const match = cdb.name.match(/_c(\d+)\.db$/);
          if (match) {
            const buf = await cdb.async('arraybuffer');
            const numKey = `c${parseInt(match[1], 10)}`;
            const rawKey = `c${match[1]}`;
            chaptersMap[numKey] = buf;
            chaptersMap[rawKey] = buf;
          }
        }
        mappingsDbBuffer = { isSplit: true, chapters: chaptersMap };
      } else {
        mappingsDbBuffer = await dbFiles[0].async('arraybuffer');
      }
    }

    if (lcplFile) {
      const lcplText = await lcplFile.async('text');
      lcplData = JSON.parse(lcplText);
    }

    const langInfo = await detectEpubLanguagePair(epubBuffer);

    const metadata = {
      jobId,
      title,
      author,
      hasLcp: !!lcplData,
      cover: coverDataUrl,
      translationType: mappingsDbBuffer ? 'human' : 'machine',
      sourceLang: langInfo.sourceLang,
      targetLang: langInfo.targetLang,
      languagePair: langInfo.languagePair,
      dateAdded: new Date()
    };

    if (onProgress) onProgress(85, 'Saving into Library shelf...');
    const bookId = await saveBook(metadata, epubBuffer, lcplData, mappingsDbBuffer);
    await importAudioClipsFromZip(bookId, zip);
    if (onProgress) onProgress(100, '✓ Complete! Book added to Library.');
    importedUrls.add(zipUrl);
    console.log(`[AutoImport] Successfully auto-imported book ID ${bookId}: ${metadata.title}`);

    // Trigger Notification
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification("Bilingual Edition Ready!", {
        body: `"${metadata.title}" has been aligned and added to your library shelf.`,
        icon: "https://bilingualedition.com/bookIcon.png"
      });
    }

    if (onComplete) onComplete(bookId, metadata);
    return bookId;
  } catch (err) {
    importedUrls.delete(zipUrl);
    console.error("[AutoImport] Error auto-importing aligned bundle:", err);
    throw err;
  }
}

const localImportedFiles = new Set();
let isScanningFolders = false;

function normalizeBookKey(title = '', author = '') {
  const t = String(title || '').toLowerCase().replace(/[^a-z0-9\u00c0-\u024f\u0400-\u04ff\u0600-\u06ff\u4e00-\u9fff]+/g, ' ').trim();
  const a = String(author || '').toLowerCase().replace(/[^a-z0-9\u00c0-\u024f\u0400-\u04ff\u0600-\u06ff\u4e00-\u9fff]+/g, ' ').trim();
  return `${t}||${a}`;
}

function cleanDisplayFileName(fileName = '') {
  return String(fileName || '').replace(/\.(epub|zip|be)$/i, '').replace(/[_]+/g, ' ').trim() || fileName;
}

async function findExistingBookRecord(fileName, title = '', author = '') {
  try {
    const existingBooks = await getAllBooks();
    const lowerFile = String(fileName || '').toLowerCase().trim();
    const strippedFile = cleanDisplayFileName(fileName).toLowerCase();
    const targetKey = title ? normalizeBookKey(title, author) : '';
    const targetTitleOnly = title ? normalizeBookKey(title, '') : '';

    return existingBooks.find(b => {
      const bFile = String(b.sourceFileName || '').toLowerCase().trim();
      if (lowerFile && bFile && bFile === lowerFile) return true;
      const bTitleNorm = normalizeBookKey(b.title || '', '');
      if (strippedFile && bTitleNorm && bTitleNorm === normalizeBookKey(strippedFile, '')) return true;
      if (targetKey && normalizeBookKey(b.title || '', b.author || '') === targetKey) return true;
      if (targetTitleOnly && bTitleNorm && bTitleNorm === targetTitleOnly) return true;
      return false;
    }) || null;
  } catch (_) {
    return null;
  }
}

async function findExistingDuplicate(fileName, title = '', author = '') {
  return Boolean(await findExistingBookRecord(fileName, title, author));
}

export async function scanFolderForZips(onBookAdded = null, onProgress = null) {
  if (isScanningFolders) return;
  isScanningFolders = true;
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    try {
      await Filesystem.requestPermissions();
    } catch (pErr) {}

    const locationsToScan = [
      { path: 'DCIM', dir: Directory.ExternalStorage },
      { path: 'Download', dir: Directory.ExternalStorage },
      { path: 'Books', dir: Directory.ExternalStorage },
      { path: 'Documents', dir: Directory.ExternalStorage },
      { path: 'BilingualEditions', dir: Directory.ExternalStorage },
      { path: '', dir: Directory.ExternalStorage }
    ];

    // 1. Collect all unique candidate files first so we know exact total count and skip duplicates
    const seenNames = new Set();
    const candidates = [];

    for (const loc of locationsToScan) {
      try {
        const result = await Filesystem.readdir({ path: loc.path, directory: loc.dir });
        if (!result || !Array.isArray(result.files)) continue;
        for (const fileObj of result.files) {
          const fileName = typeof fileObj === 'string' ? fileObj : fileObj.name;
          if (!fileName) continue;
          const lowerName = fileName.toLowerCase();
          if (!lowerName.endsWith('.be') && !lowerName.endsWith('.zip') && !lowerName.endsWith('.epub')) continue;

          const fullPath = loc.path ? `${loc.path}/${fileName}` : fileName;
          if (localImportedFiles.has(lowerName) || seenNames.has(lowerName)) continue;

          const alreadyInLibrary = await findExistingDuplicate(fileName);
          if (alreadyInLibrary) {
            localImportedFiles.add(lowerName);
            continue;
          }

          seenNames.add(lowerName);
          candidates.push({ fileName, lowerName, fullPath, dir: loc.dir });
        }
      } catch (_) {
        // Skip unreadable or non-existent directories
      }
    }

    if (candidates.length === 0) return;

    // 2. Import each unique candidate sequentially with clear progress updates
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      localImportedFiles.add(cand.lowerName);
      if (onProgress) {
        onProgress({
          active: true,
          current: i + 1,
          total: candidates.length,
          fileName: cleanDisplayFileName(cand.fileName)
        });
      }
      // Allow UI to paint the progress dialog before heavy unzip/parse
      await new Promise(r => setTimeout(r, 30));

      try {
        const fileContent = await Filesystem.readFile({
          path: cand.fullPath,
          directory: cand.dir
        });

        if (fileContent && fileContent.data) {
          const base64Str = fileContent.data;
          const binaryStr = window.atob(base64Str);
          const len = binaryStr.length;
          const bytes = new Uint8Array(len);
          for (let j = 0; j < len; j++) {
            bytes[j] = binaryStr.charCodeAt(j);
          }

          const importedId = await importLocalZipOrEpubBuffer(bytes.buffer, cand.fileName);
          if (importedId && onBookAdded) {
            onBookAdded();
          }
        }
      } catch (readErr) {
        console.warn(`[AutoScanner] Could not read ${cand.fullPath}:`, readErr);
      }
    }
  } catch (e) {
    console.warn("[AutoScanner] Folder scanner warning:", e);
  } finally {
    isScanningFolders = false;
    if (onProgress) {
      onProgress({ active: false, current: 0, total: 0, fileName: '' });
    }
  }
}

export async function importLocalZipOrEpubBuffer(arrayBuffer, fileName, options = {}) {
  const result = await importLocalBookBundleDetailed(arrayBuffer, fileName, options);
  return result ? result.bookId : null;
}

export async function importLocalBookBundleDetailed(arrayBuffer, fileName, options = {}) {
  const { openIfDuplicate = false } = options || {};
  try {
    const ePub = (await import('epubjs')).default;
    const lowerName = String(fileName || '').toLowerCase();

    if (lowerName.endsWith('.epub')) {
      const book = ePub(arrayBuffer);
      const epubMetadata = await book.loaded.metadata;
      const title = epubMetadata.title || fileName.replace(/\.epub$/i, '');
      const author = epubMetadata.creator || 'Unknown Author';
      const existing = await findExistingBookRecord(fileName, title, author);
      if (existing) {
        console.log(`[AutoScanner] Skipping duplicate EPUB: ${title}`);
        return openIfDuplicate ? { bookId: existing.id, title: existing.title || title, alreadyExisted: true, audioCount: 0 } : null;
      }
      const coverUrl = await book.coverUrl();
      let coverBlob = null;
      if (coverUrl) {
        try {
          const coverResp = await fetch(coverUrl);
          coverBlob = await coverResp.blob();
        } catch (err) {}
      }
      const langInfo = await detectEpubLanguagePair(arrayBuffer);
      const metadata = {
        sourceFileName: fileName,
        title,
        author,
        hasLcp: false,
        cover: coverBlob,
        translationType: 'human',
        sourceLang: langInfo.sourceLang,
        targetLang: langInfo.targetLang,
        languagePair: langInfo.languagePair,
        dateAdded: new Date()
      };
      const bookId = await saveBook(metadata, arrayBuffer, null, null);
      return { bookId, title, alreadyExisted: false, audioCount: 0 };
    }

    const zip = await JSZip.loadAsync(arrayBuffer);
    const epubFile = Object.values(zip.files).find(f => !f.dir && f.name.endsWith('.epub'));
    if (!epubFile) return null;

    const epubBuffer = await epubFile.async('arraybuffer');
    const book = ePub(epubBuffer);
    const epubMetadata = await book.loaded.metadata;
    const title = epubMetadata.title || fileName.replace(/\.(be|zip)$/i, '');
    const author = epubMetadata.creator || 'Unknown Author';
    const existing = await findExistingBookRecord(fileName, title, author);
    if (existing) {
      // Even if the book already exists, merge any embedded TTS audio clips from this .be/.zip bundle
      const audioRes = await importAudioClipsFromZip(existing.id, zip);
      if (openIfDuplicate) {
        return {
          bookId: existing.id,
          title: existing.title || title,
          alreadyExisted: true,
          audioCount: audioRes.importedCount,
        };
      }
      console.log(`[AutoScanner] Skipping duplicate bundle: ${title} (merged ${audioRes.importedCount} audio clips)`);
      return null;
    }
    const coverUrl = await book.coverUrl();
    let coverBlob = null;
    if (coverUrl) {
      try {
        const coverResp = await fetch(coverUrl);
        coverBlob = await coverResp.blob();
      } catch (err) {}
    }

    let mappingsDbBuffer = null;
    let lcplData = null;

    const dbFiles = Object.values(zip.files).filter(f => !f.dir && f.name.endsWith('.db'));
    if (dbFiles.length > 0) {
      const chapterDbs = dbFiles.filter(f => f.name.includes('_c'));
      if (chapterDbs.length > 0) {
        const chaptersMap = {};
        for (const cdb of chapterDbs) {
          const match = cdb.name.match(/_c(\d+)\.db$/);
          if (match) {
            const buf = await cdb.async('arraybuffer');
            const numKey = `c${parseInt(match[1], 10)}`;
            const rawKey = `c${match[1]}`;
            chaptersMap[numKey] = buf;
            chaptersMap[rawKey] = buf;
          }
        }
        mappingsDbBuffer = { isSplit: true, chapters: chaptersMap };
      } else {
        mappingsDbBuffer = await dbFiles[0].async('arraybuffer');
      }
    }

    const lcplFile = Object.values(zip.files).find(f => !f.dir && f.name.endsWith('.lcpl'));
    if (lcplFile) {
      const lcplText = await lcplFile.async('text');
      lcplData = JSON.parse(lcplText);
    }

    let isMachine = false;
    try {
      const epubZip = await JSZip.loadAsync(epubBuffer);
      const opfFile = Object.values(epubZip.files).find(f => !f.dir && f.name.endsWith('.opf'));
      if (opfFile) {
        const opfText = await opfFile.async('text');
        isMachine = opfText.includes('ChSelect AI') || opfText.includes('machine-translation');
      }
    } catch (_) {}

    const langInfo = await detectEpubLanguagePair(epubBuffer);

    const metadata = {
      sourceFileName: fileName,
      title,
      author,
      hasLcp: !!lcplData,
      cover: coverBlob,
      translationType: isMachine ? 'machine' : (mappingsDbBuffer ? 'human' : 'machine'),
      sourceLang: langInfo.sourceLang,
      targetLang: langInfo.targetLang,
      languagePair: langInfo.languagePair,
      dateAdded: new Date()
    };

    const bookId = await saveBook(metadata, epubBuffer, lcplData, mappingsDbBuffer);
    const audioRes = await importAudioClipsFromZip(bookId, zip);
    return {
      bookId,
      title,
      alreadyExisted: false,
      audioCount: audioRes.importedCount,
    };
  } catch (err) {
    console.error("[AutoScanner] Error importing local file buffer:", err);
    return null;
  }
}
