import Dexie from 'dexie';
import { schedulePushProgress, computeBookKey } from './services/ReadingSyncService';

export const db = new Dexie('BilingualReaderDB');

// Define the database schema
db.version(2).stores({
  books: '++id, jobId, title, author, dateAdded, cover', // Metadata table
  files: 'bookId',                        // Binary storage table (.epub ArrayBuffer)
  licenses: 'bookId',                     // License storage table (.lcpl string or object)
  mappings: 'bookId'                      // SQLite database storage table (.db ArrayBuffer)
});

// v3: Add Word History table for long-pressed / right-clicked and starred vocabulary
db.version(3).stores({
  books: '++id, jobId, title, author, dateAdded, cover',
  files: 'bookId',
  licenses: 'bookId',
  mappings: 'bookId',
  wordHistory: '++id, bookId, chapterKey, wordLower, wordId, isStarred, createdAt'
});

// v4: Add persistent compressed MP3 TTS audio cache table
db.version(4).stores({
  books: '++id, jobId, title, author, dateAdded, cover',
  files: 'bookId',
  licenses: 'bookId',
  mappings: 'bookId',
  wordHistory: '++id, bookId, chapterKey, wordLower, wordId, isStarred, createdAt',
  audioClips: '++id, &[bookId+clipKey], bookId, sentenceId, createdAt'
});

// v5: Add offline local dictionaries metadata + 256-shard lookup buckets
db.version(5).stores({
  books: '++id, jobId, title, author, dateAdded, cover',
  files: 'bookId',
  licenses: 'bookId',
  mappings: 'bookId',
  wordHistory: '++id, bookId, chapterKey, wordLower, wordId, isStarred, createdAt',
  audioClips: '++id, &[bookId+clipKey], bookId, sentenceId, createdAt',
  dictionaries: 'dictId, pairKey, srcLang, tgtLang, installedAt',
  dictBuckets: '&[dictId+bucket], dictId'
});

// v6: Add embedded synced audiobook manifest + compressed track storage
db.version(6).stores({
  books: '++id, jobId, title, author, dateAdded, cover',
  files: 'bookId',
  licenses: 'bookId',
  mappings: 'bookId',
  wordHistory: '++id, bookId, chapterKey, wordLower, wordId, isStarred, createdAt',
  audioClips: '++id, &[bookId+clipKey], bookId, sentenceId, createdAt',
  dictionaries: 'dictId, pairKey, srcLang, tgtLang, installedAt',
  dictBuckets: '&[dictId+bucket], dictId',
  audiobooks: 'bookId',
  audiobookTracks: '&[bookId+trackId], bookId'
});

// v7: Add chunked audiobook storage fallback + resumable Whisper transcript cache
db.version(7).stores({
  books: '++id, jobId, title, author, dateAdded, cover',
  files: 'bookId',
  licenses: 'bookId',
  mappings: 'bookId',
  wordHistory: '++id, bookId, chapterKey, wordLower, wordId, isStarred, createdAt',
  audioClips: '++id, &[bookId+clipKey], bookId, sentenceId, createdAt',
  dictionaries: 'dictId, pairKey, srcLang, tgtLang, installedAt',
  dictBuckets: '&[dictId+bucket], dictId',
  audiobooks: 'bookId',
  audiobookTracks: '&[bookId+trackId], bookId',
  audiobookChunks: '&[bookId+trackId+chunkIdx], bookId, [bookId+trackId]',
  audiobookTranscriptCache: '&cacheKey, bookId, updatedAt'
});

// v8: Persist File System Access API directory handles for real-file desktop audio storage
db.version(8).stores({
  books: '++id, jobId, title, author, dateAdded, cover',
  files: 'bookId',
  licenses: 'bookId',
  mappings: 'bookId',
  wordHistory: '++id, bookId, chapterKey, wordLower, wordId, isStarred, createdAt',
  audioClips: '++id, &[bookId+clipKey], bookId, sentenceId, createdAt',
  dictionaries: 'dictId, pairKey, srcLang, tgtLang, installedAt',
  dictBuckets: '&[dictId+bucket], dictId',
  audiobooks: 'bookId',
  audiobookTracks: '&[bookId+trackId], bookId',
  audiobookChunks: '&[bookId+trackId+chunkIdx], bookId, [bookId+trackId]',
  audiobookTranscriptCache: '&cacheKey, bookId, updatedAt',
  fsHandles: 'key'
});

/**
 * Saves a book, its associated license, and optional mappings DB to IndexedDB
 * @param {Object} metadata - The book metadata { title, author, etc }
 * @param {ArrayBuffer} epubBuffer - The encrypted EPUB file as an ArrayBuffer
 * @param {Object|null} lcplData - The parsed LCPL JSON object, if any
 * @param {ArrayBuffer|null} mappingsDbBuffer - The SQLite database as an ArrayBuffer
 * @returns {Promise<number>} - The new book ID
 */
export async function saveBook(metadata, epubBuffer, lcplData = null, mappingsDbBuffer = null) {
  // Yield to UI thread looper
  await new Promise(resolve => setTimeout(resolve, 0));

  // Convert ArrayBuffers to Blob to prevent Chromium IndexedDB main-thread ANR freezes
  const epubDataToStore = (epubBuffer instanceof ArrayBuffer || ArrayBuffer.isView(epubBuffer)) 
    ? new Blob([epubBuffer], { type: 'application/epub+zip' }) 
    : epubBuffer;

  let mappingsDataToStore = mappingsDbBuffer;
  if (mappingsDbBuffer) {
    if (mappingsDbBuffer instanceof ArrayBuffer || ArrayBuffer.isView(mappingsDbBuffer)) {
      mappingsDataToStore = new Blob([mappingsDbBuffer], { type: 'application/x-sqlite3' });
    } else if (mappingsDbBuffer.isSplit && mappingsDbBuffer.chapters) {
      const convertedChapters = {};
      for (const [k, v] of Object.entries(mappingsDbBuffer.chapters)) {
        if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
          convertedChapters[k] = new Blob([v], { type: 'application/x-sqlite3' });
        } else {
          convertedChapters[k] = v;
        }
      }
      mappingsDataToStore = { isSplit: true, chapters: convertedChapters };
    }
  }

  // 1. Add metadata
  const bookId = await db.books.add({
    ...metadata,
    dateAdded: new Date()
  });

  // Yield to UI looper
  await new Promise(resolve => setTimeout(resolve, 0));

  // 2. Add epub binary
  await db.files.put({
    bookId,
    data: epubDataToStore
  });

  // Yield to UI looper
  await new Promise(resolve => setTimeout(resolve, 0));

  // 3. Add license data if present
  if (lcplData) {
    await db.licenses.put({
      bookId,
      data: lcplData
    });
  }

  // 4. Add mappings db if present
  if (mappingsDataToStore) {
    await db.mappings.put({
      bookId,
      data: mappingsDataToStore
    });
  }

  return bookId;
}

/**
 * Gets all books metadata
 * @returns {Promise<Array>}
 */
export async function getAllBooks() {
  return await db.books.orderBy('dateAdded').reverse().toArray();
}

/**
 * Gets the binary file, license, and mapping DB for a specific book
 * @param {number} bookId 
 * @returns {Promise<Object>} { file: ArrayBuffer, license: Object, mappingsDb: ArrayBuffer }
 */
export async function getBookData(bookId) {
  const fileRecord = await db.files.get(bookId);
  const licenseRecord = await db.licenses.get(bookId);
  const mappingRecord = await db.mappings.get(bookId);
  
  let fileBuffer = null;
  if (fileRecord && fileRecord.data) {
    if (fileRecord.data instanceof Blob) {
      fileBuffer = await fileRecord.data.arrayBuffer();
    } else {
      fileBuffer = fileRecord.data;
    }
  }

  let mappingsBuffer = null;
  if (mappingRecord && mappingRecord.data) {
    if (mappingRecord.data instanceof Blob) {
      mappingsBuffer = await mappingRecord.data.arrayBuffer();
    } else if (mappingRecord.data.isSplit && mappingRecord.data.chapters) {
      const restoredChapters = {};
      for (const [k, v] of Object.entries(mappingRecord.data.chapters)) {
        if (v instanceof Blob) {
          restoredChapters[k] = await v.arrayBuffer();
        } else {
          restoredChapters[k] = v;
        }
      }
      mappingsBuffer = { isSplit: true, chapters: restoredChapters };
    } else {
      mappingsBuffer = mappingRecord.data;
    }
  }

  return {
    file: fileBuffer,
    license: licenseRecord ? licenseRecord.data : null,
    mappingsDb: mappingsBuffer
  };
}

/**
 * Deletes a book and all associated files/licenses/audioClips
 * @param {number} bookId 
 */
async function removeOpfsAudiobooksBestEffort(bookId = null) {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.getDirectory !== 'function') return;
    const root = await navigator.storage.getDirectory();
    if (!root) return;
    if (bookId === null || bookId === undefined) {
      await root.removeEntry('be_audiobooks', { recursive: true });
    } else {
      const base = await root.getDirectoryHandle('be_audiobooks', { create: false });
      await base.removeEntry(`book_${bookId}`, { recursive: true });
    }
  } catch (_) {}
}

export async function deleteBook(id) {
  const numId = Number(id);
  const keyId = isNaN(numId) ? id : numId;
  await db.transaction('rw', db.books, db.files, db.licenses, db.mappings, db.audioClips, db.audiobooks, db.audiobookTracks, db.audiobookChunks, async () => {
    await db.books.delete(id);
    await db.files.delete(id);
    await db.licenses.delete(id);
    await db.mappings.delete(id);
    await db.audioClips.where('bookId').equals(keyId).delete();
    await db.audiobooks.delete(keyId);
    await db.audiobookTracks.where('bookId').equals(keyId).delete();
    await db.audiobookChunks.where('bookId').equals(keyId).delete();
  });
  await removeOpfsAudiobooksBestEffort(keyId);
  _bookMetaCache.delete(keyId);
  const t = _pendingLocTimers.get(keyId);
  if (t) { clearTimeout(t); _pendingLocTimers.delete(keyId); }
}

export async function deleteAllBooks() {
  await db.transaction('rw', db.books, db.files, db.licenses, db.mappings, db.audioClips, db.audiobooks, db.audiobookTracks, db.audiobookChunks, async () => {
    await db.books.clear();
    await db.files.clear();
    await db.licenses.clear();
    await db.mappings.clear();
    await db.audioClips.clear();
    await db.audiobooks.clear();
    await db.audiobookTracks.clear();
    await db.audiobookChunks.clear();
  });
  await removeOpfsAudiobooksBestEffort(null);
  _bookMetaCache.clear();
  _pendingLocTimers.forEach((t) => clearTimeout(t));
  _pendingLocTimers.clear();
}


/**
 * Persists reading location for a specific book to both localStorage and IndexedDB (db.books).
 * Ensures location survives Android app termination, device reboots, and storage flushes.
 */
const _bookMetaCache = new Map();
const _pendingLocTimers = new Map();

export async function getBookMetadata(bookId) {
  if (!bookId) return null;
  try {
    const id = Number(bookId);
    if (!isNaN(id)) {
      const record = await db.books.get(id);
      if (record) {
        const enriched = {
          ...record,
          bookKey: record.bookKey || computeBookKey(record),
        };
        _bookMetaCache.set(id, enriched);
        return enriched;
      }
    }
  } catch (e) {
    console.warn("Failed to read metadata from db.books", e);
  }
  return null;
}

export async function saveBookLocation(bookId, locationData, options = {}) {
  if (!bookId) return;
  const enriched =
    typeof locationData === 'object' && locationData !== null
      ? { ...locationData, updatedAt: locationData.updatedAt || Date.now() }
      : { cfi: String(locationData), updatedAt: Date.now() };
  const serialized = JSON.stringify(enriched);

  // Instant, synchronous persistence so sudden termination never loses the current page
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`lastLocation_${bookId}`, serialized);
    }
  } catch (e) {}

  const id = Number(bookId);
  if (isNaN(id)) return;

  // Stage cloud progress immediately using cached metadata (zero IndexedDB read per page turn)
  const cachedMeta = _bookMetaCache.get(id);
  if (!options.skipCloudPush && cachedMeta) {
    try {
      schedulePushProgress(cachedMeta, enriched);
    } catch (syncErr) {
      console.warn("Cloud progress schedule warning:", syncErr);
    }
  }

  const flushToIdb = async () => {
    try {
      await db.books.update(id, {
        lastLocation: enriched,
        lastRead: new Date(enriched.updatedAt)
      });
      if (!_bookMetaCache.has(id)) {
        const fresh = await db.books.get(id);
        if (fresh) {
          const withKey = { ...fresh, bookKey: fresh.bookKey || computeBookKey(fresh) };
          _bookMetaCache.set(id, withKey);
          if (!options.skipCloudPush) {
            try { schedulePushProgress(withKey, enriched); } catch (_) {}
          }
        }
      }
    } catch (e) {
      console.warn("Failed to persist location in db.books", e);
    }
  };

  if (options.immediate) {
    const prevTimer = _pendingLocTimers.get(id);
    if (prevTimer) {
      clearTimeout(prevTimer);
      _pendingLocTimers.delete(id);
    }
    await flushToIdb();
    return;
  }

  // Debounce IndexedDB flash writes during rapid page turns (800ms)
  const existingTimer = _pendingLocTimers.get(id);
  if (existingTimer) clearTimeout(existingTimer);
  const timerId = setTimeout(() => {
    _pendingLocTimers.delete(id);
    flushToIdb();
  }, 800);
  _pendingLocTimers.set(id, timerId);
}

/**
 * Retrieves the last saved reading location for a book from localStorage or IndexedDB fallback.
 */
export async function getBookLocation(bookId) {
  if (!bookId) return null;
  let loc = null;
  try {
    if (typeof localStorage !== "undefined") {
      loc = localStorage.getItem(`lastLocation_${bookId}`);
    }
  } catch (e) {}

  if (!loc) {
    try {
      const id = Number(bookId);
      if (!isNaN(id)) {
        const record = await db.books.get(id);
        if (record && record.lastLocation) {
          loc = typeof record.lastLocation === 'string' ? record.lastLocation : JSON.stringify(record.lastLocation);
        }
      }
    } catch (e) {
      console.warn("Failed to read location from db.books", e);
    }
  }
  return loc;
}
