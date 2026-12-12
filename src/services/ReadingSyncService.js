/**
 * ReadingSyncService.js
 * Cross-device reading progress synchronization backed by Cloudflare D1 (SQLite)
 * via https://ebook-store-api.jeremyhbullard.workers.dev/api/reading-progress.
 *
 * Zero-timer, write-efficient sync:
 * - Page turns only stage the latest position locally (no network or D1 writes while reading).
 * - Syncs to Cloudflare D1 only when exiting the book, backgrounding/closing the app,
 *   coming back online with unsent changes, or tapping "Sync Now".
 * - Skips redundant writes when the position has not changed since the last cloud sync.
 */

import SHA256 from 'crypto-js/sha256';
import { Capacitor } from '@capacitor/core';
import { STORE_API_BASE_URL, getAuthToken } from './ReaderAuthService';

const PENDING_QUEUE_KEY = 'bilingual_pending_progress_sync';
const LAST_SYNC_AT_KEY = 'bilingual_last_sync_at';
const LAST_SYNCED_POS_KEY = 'bilingual_last_synced_positions';

const latestPayloads = new Map();
const inFlightKeys = new Set();

export function getDeviceName() {
  try {
    if (Capacitor.isNativePlatform()) {
      const platform = Capacitor.getPlatform();
      return platform === 'ios' ? 'iOS App' : 'Android App';
    }
  } catch (_) {}
  if (typeof window !== 'undefined' && window.innerWidth < 768) {
    return 'Mobile Web';
  }
  return 'Desktop Web';
}

function normalizeTextForKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/^aligned[_\s-]+/i, '')
    .replace(/\.(epub|zip)$/i, '')
    .replace(/\([^)]*&_[^)]*\)/g, '') // strip language suffixes like (EN_&_DE)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Compute a deterministic cross-device book key from book metadata so the same book
 * produces the exact same key on Android, Desktop Web, and Tablet.
 */
export function computeBookKey(bookRecord) {
  if (!bookRecord) return null;
  if (bookRecord.bookKey && typeof bookRecord.bookKey === 'string') {
    return bookRecord.bookKey;
  }

  const normTitle = normalizeTextForKey(bookRecord.title || '');
  const normAuthor = normalizeTextForKey(bookRecord.author || '');

  // Ignore generic placeholder authors like "Unknown Author"
  const cleanAuthor =
    !normAuthor || normAuthor === 'unknown' || normAuthor === 'unknown author'
      ? ''
      : normAuthor;

  const base = normTitle
    ? `${normTitle}|${cleanAuthor}`
    : (bookRecord.jobId ? `job:${bookRecord.jobId}` : `id:${bookRecord.id}`);

  const hash = SHA256(base).toString().slice(0, 24);
  return `bk_${hash}`;
}

function loadPendingQueue() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(PENDING_QUEUE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function savePendingQueue(queue) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PENDING_QUEUE_KEY, JSON.stringify(queue));
    }
  } catch (_) {}
}

function loadLastSyncedPositions() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LAST_SYNCED_POS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function recordLastSyncedPosition(bookKey, cfi) {
  if (!bookKey || !cfi) return;
  try {
    if (typeof localStorage !== 'undefined') {
      const map = loadLastSyncedPositions();
      map[bookKey] = String(cfi);
      localStorage.setItem(LAST_SYNCED_POS_KEY, JSON.stringify(map));
    }
  } catch (_) {}
}

function markLastSyncNow() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LAST_SYNC_AT_KEY, String(Date.now()));
    }
  } catch (_) {}
}

export function getLastSyncTime() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_SYNC_AT_KEY);
    return raw ? Number(raw) : null;
  } catch (_) {
    return null;
  }
}

function buildPayload(bookRecord, locData, force = false) {
  const bookKey = computeBookKey(bookRecord);
  if (!bookKey) return null;
  const cfi = (locData && locData.cfi) ? String(locData.cfi).trim() : '';
  const chapterHref = (locData && (locData.href || locData.chapter_href))
    ? String(locData.href || locData.chapter_href).trim()
    : '';
  if (!cfi && !chapterHref) return null;

  return {
    book_key: bookKey,
    book_title: String(bookRecord.title || '').slice(0, 240),
    book_author: String(bookRecord.author || '').slice(0, 180),
    cfi: cfi || chapterHref,
    chapter_href: chapterHref,
    page_index: Number.isFinite(Number(locData.pageIndex)) ? Number(locData.pageIndex) : 0,
    total_pages: Number.isFinite(Number(locData.totalPages)) ? Number(locData.totalPages) : 0,
    percentage: Number.isFinite(Number(locData.percentage)) ? Number(locData.percentage) : 0,
    device_name: getDeviceName(),
    updated_at: Number(locData.updatedAt) || Date.now(),
    force: Boolean(force),
  };
}

async function sendProgressPayload(payload) {
  const token = getAuthToken();
  if (!token || !payload) return false;

  const key = payload.book_key;
  if (!payload.force) {
    const lastSynced = loadLastSyncedPositions();
    if (lastSynced[key] && lastSynced[key] === payload.cfi) {
      // Position already matches cloud — skip redundant D1 write
      const q = loadPendingQueue();
      if (q[key] && q[key].updated_at <= payload.updated_at) {
        delete q[key];
        savePendingQueue(q);
      }
      return false;
    }
  }

  if (inFlightKeys.has(key)) return false;
  inFlightKeys.add(key);

  try {
    const res = await fetch(`${STORE_API_BASE_URL}/api/reading-progress`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      keepalive: true,
    });
    if (res.ok) {
      markLastSyncNow();
      recordLastSyncedPosition(key, payload.cfi);
      // Remove from offline queue if it was queued
      const q = loadPendingQueue();
      if (q[key] && q[key].updated_at <= payload.updated_at) {
        delete q[key];
        savePendingQueue(q);
      }
      return true;
    }
  } catch (err) {
    console.warn('[ReadingSync] Cloud push failed, queued for retry:', err?.message || err);
  } finally {
    inFlightKeys.delete(key);
  }

  // Queue for offline retry
  const queue = loadPendingQueue();
  queue[key] = payload;
  savePendingQueue(queue);
  return false;
}

/**
 * Stages the latest reading position locally without firing any timer or network call.
 * It will be pushed to Cloudflare D1 only when exiting the book, backgrounding/closing
 * the app, reconnecting online, or triggering manual "Sync Now".
 */
export function schedulePushProgress(bookRecord, locData) {
  if (!getAuthToken()) return;
  const payload = buildPayload(bookRecord, locData, false);
  if (!payload) return;

  const key = payload.book_key;
  const lastSynced = loadLastSyncedPositions();
  if (lastSynced[key] && lastSynced[key] === payload.cfi) {
    return;
  }

  latestPayloads.set(key, payload);
  // Persist to local pending queue so even an abrupt OS kill syncs on next launch
  const queue = loadPendingQueue();
  queue[key] = payload;
  savePendingQueue(queue);
}

/**
 * Immediately force-push a specific reading position (e.g., when user clicks Undo on a sync toast).
 */
export async function forcePushProgress(bookRecord, locData) {
  if (!getAuthToken()) return false;
  const payload = buildPayload(bookRecord, locData, true);
  if (!payload) return false;

  latestPayloads.delete(payload.book_key);
  return await sendProgressPayload(payload);
}

/**
 * Flush all staged and offline-queued progress updates immediately.
 * Called on book exit, app background/close, online reconnect, and manual "Sync Now".
 */
export async function flushPendingSync() {
  if (!getAuthToken()) return { flushed: 0 };

  const toSend = new Map();
  for (const [key, payload] of latestPayloads.entries()) {
    toSend.set(key, payload);
  }
  latestPayloads.clear();

  const queued = loadPendingQueue();
  for (const [key, payload] of Object.entries(queued)) {
    if (!toSend.has(key) || payload.updated_at > toSend.get(key).updated_at) {
      toSend.set(key, payload);
    }
  }

  let flushed = 0;
  for (const payload of toSend.values()) {
    const ok = await sendProgressPayload(payload);
    if (ok) flushed++;
  }
  return { flushed };
}

/**
 * Fetch latest cloud reading progress for a book (fast timeout so offline/slow networks never block reading).
 */
export async function fetchCloudProgress(bookRecord, timeoutMs = 3500) {
  const token = getAuthToken();
  if (!token || !bookRecord) return null;

  const bookKey = computeBookKey(bookRecord);
  if (!bookKey) return null;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch(
      `${STORE_API_BASE_URL}/api/reading-progress?book_key=${encodeURIComponent(bookKey)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller ? controller.signal : undefined,
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.progress) {
      markLastSyncNow();
      if (data.progress.cfi) {
        recordLastSyncedPosition(bookKey, data.progress.cfi);
      }
      return data.progress;
    }
    return null;
  } catch (err) {
    console.warn('[ReadingSync] Cloud fetch skipped/timed out:', err?.message || err);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Auto-flush pending updates when browser comes back online, tab hides, or window closes
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    flushPendingSync();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushPendingSync();
    }
  });
  window.addEventListener('pagehide', () => {
    flushPendingSync();
  });
  window.addEventListener('beforeunload', () => {
    flushPendingSync();
  });
}
