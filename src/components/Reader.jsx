import React, { useEffect, useRef, useState, useMemo } from 'react';
import * as OpenCC from 'opencc-js';
import {
  IS_NATIVE_APP,
  isEinkActive,
  getEinkModePreference,
  setEinkModePreference,
  detectNativeEinkHardware
} from '../services/deviceDetection';

const DEFAULT_TRANS_SLIDES = ['explain', 'human', 'machine'];
const DEFAULT_DICT_SLIDES = ['dict', 'concordance', 'localdict', 'explain', 'inflect'];

const TRANS_SLIDE_LABELS = {
  explain: 'Source Language Explanation',
  human: 'Professional Translation',
  machine: 'AI Translation'
};

const DICT_SLIDE_LABELS = {
  dict: 'Example Sentences',
  concordance: 'Concordance',
  localdict: 'Dictionary (Offline)',
  explain: 'AI Context',
  inflect: 'Inflection'
};

const DICT_TAB_SHORT_LABELS = {
  dict: 'Examples',
  concordance: 'Concord.',
  localdict: 'Dict',
  explain: 'AI',
  inflect: 'Inflect'
};

const normalizeSlideOrder = (order, fallback) => {
  if (!Array.isArray(order)) return [...fallback];
  const valid = order.filter((id) => fallback.includes(id));
  const unique = Array.from(new Set(valid));
  fallback.forEach((id) => {
    if (!unique.includes(id)) unique.push(id);
  });
  return unique;
};

const getEffectiveTransOrder = (order, isAlreadyAi) => {
  const base = normalizeSlideOrder(order, DEFAULT_TRANS_SLIDES);
  return isAlreadyAi ? base.filter((id) => id !== 'machine') : base;
};
import initSqlJs from 'sql.js';
import initSqlJsAsm from 'sql.js/dist/sql-asm.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { getBookData, getBookMetadata, db, saveBookLocation, getBookLocation } from '../db';
import { fetchCloudProgress, flushPendingSync, forcePushProgress } from '../services/ReadingSyncService';
import {
  buildAudioClipKey,
  encodePcm16ToMp3Blob,
  getCachedSentenceAudio,
  saveCachedSentenceAudio,
  getBookAudiobook,
  getBookAudiobookTrackBlob,
  getBookAudioStats,
  getTotalAudioCacheStats,
  formatAudioBytes,
  supportsLocalAudioFolder,
  getLocalAudioFolderStatus,
  connectLocalAudioFolder,
} from '../services/TtsAudioCacheService';
import { ReaderProvider } from '../ReaderProvider';
import AuthModal from './AuthModal';
import './Reader.css';
import { getAuthState, subscribeAuth } from '../services/ReaderAuthService';
import {
  fetchAiCreditBalance,
  createAiCreditCheckoutSession,
  verifyAiCreditCheckoutSession,
  sendAiChatCompletion,
  formatAiCreditUsd,
  getCachedAiCreditBalance,
  hasAiAccess,
} from '../services/AiCreditService';
import domainAnchors from '../config/domainAnchors.json';
import {
  recordWordHistory,
  updateWordHistoryDefinition,
  toggleStarredWord,
  getStarredWordIdsForBook,
  resolveWordHistoryDefinition,
  backfillWordHistoryDefinitionsForPair,
} from '../services/WordHistoryService';
import {
  lookupOfflineWord,
  getInstalledDictionaryForPair,
  hasPromptedForPair,
  markPromptedForPair,
  formatPairLabel,
  getPairKey,
  normalizeLangCode,
} from '../services/OfflineDictionaryService';
import DictionaryManagerModal from './DictionaryManagerModal';
import AudiobookAttachModal from './AudiobookAttachModal';
import {
  extractEpubLookupMeta,
  checkAudiobookAvailability,
  alignAndInstallAudiobook,
  resumeServerAudiobookJob,
  getActiveAudiobookJob,
  cancelServerAudiobookJob,
  clearActiveAudiobookJob,
} from '../services/AudiobookAlignService';
import {
  SAMPLE_ROGER_ACKROYD_ID,
  SAMPLE_TUTORIAL_SEEN_KEY,
  SAMPLE_START_HREF,
  SAMPLE_GHOST_DEMO_HALL,
  FULL_BOOK_URL,
  isSampleBookRecord,
  ensureSampleEnFrDictionaryPreloaded,
  createSampleSessionId,
  pingSampleBookAnalytics,
  upgradeSampleToFullBook,
} from '../services/SampleLibraryService';
import { useI18n } from '../i18n';

const RTL_LANGUAGES = ['ar', 'he', 'fa', 'ur', 'ug', 'ps', 'yi', 'sd'];

const openCcCache = { s2t: null, t2s: null };
const getOpenCcConverter = (variant) => {
  try {
    if (variant === 's2t') {
      if (!openCcCache.s2t && typeof OpenCC !== 'undefined' && OpenCC.Converter) {
        openCcCache.s2t = OpenCC.Converter({ from: 'cn', to: 'tw' });
      }
      return openCcCache.s2t;
    }
    if (variant === 't2s') {
      if (!openCcCache.t2s && typeof OpenCC !== 'undefined' && OpenCC.Converter) {
        openCcCache.t2s = OpenCC.Converter({ from: 'tw', to: 'cn' });
      }
      return openCcCache.t2s;
    }
  } catch (e) {
    console.warn("OpenCC Converter initialization error:", e);
  }
  return null;
};

const applyChineseConversionToDoc = (doc, variant) => {
  if (!doc || !variant || variant === 'original') return;
  const converter = getOpenCcConverter(variant);
  if (!converter) return;

  try {
    const walker = doc.createTreeWalker(doc.body || doc, NodeFilter.SHOW_TEXT, null, false);
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.trim().length > 0) {
        const parentName = node.parentNode ? node.parentNode.nodeName.toLowerCase() : '';
        if (parentName !== 'script' && parentName !== 'style') {
          try {
            node.nodeValue = converter(node.nodeValue);
          } catch (err) {}
        }
      }
    }
  } catch (e) {
    console.warn("Chinese conversion failed:", e);
  }
};


const normalizeHref = (href) => {
  if (!href) return "";
  return href.split('#')[0].split('?')[0].split('/').pop().toLowerCase() || "";
};

const TRANSLATION_MODELS = [
  { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash ($0.30/$2.50 per 1M)', short: 'Gemini 2.5 Flash', inPerM: 0.30, outPerM: 2.50, supportsReasoning: true },
  { id: 'google/gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash Lite ($0.10/$0.40 per 1M)', short: 'Gemini 2.5 Flash Lite', inPerM: 0.10, outPerM: 0.40, supportsReasoning: true },
  { id: 'deepseek/deepseek-chat', name: 'DeepSeek-V3 ($0.14/$0.28 per 1M)', short: 'DeepSeek-V3', inPerM: 0.14, outPerM: 0.28, supportsReasoning: false },
  { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Llama 3.3 70B ($0.12/$0.30 per 1M)', short: 'Llama 3.3 70B', inPerM: 0.12, outPerM: 0.30, supportsReasoning: false },
  { id: 'qwen/qwen-2.5-72b-instruct', name: 'Qwen 2.5 72B ($0.35/$0.40 per 1M)', short: 'Qwen 2.5 72B', inPerM: 0.35, outPerM: 0.40, supportsReasoning: false },
  { id: 'anthropic/claude-3.5-haiku', name: 'Claude 3.5 Haiku ($0.80/$4.00 per 1M)', short: 'Claude 3.5 Haiku', inPerM: 0.80, outPerM: 4.00, supportsReasoning: false }
];

const estimateModelLookupPricing = (m, reasoningEnabled) => {
  const inTokens = 250;
  const outTokens = (m.supportsReasoning && reasoningEnabled) ? 800 : 350;
  const costPerLookup = (inTokens * m.inPerM + outTokens * m.outPerM) / 1_000_000;
  const perCent = Math.max(1, Math.round(0.01 / Math.max(costPerLookup, 1e-7)));
  return {
    costPerLookup,
    perCent,
    effectiveOutLabel: (m.supportsReasoning && !reasoningEnabled)
      ? `${m.inPerM.toFixed(2)} in · ${m.outPerM.toFixed(2)} out / 1M (no thinking tokens)`
      : (m.supportsReasoning && reasoningEnabled)
        ? `${m.inPerM.toFixed(2)} in · ${m.outPerM.toFixed(2)} out / 1M (incl. thinking)`
        : `${m.inPerM.toFixed(2)} in · ${m.outPerM.toFixed(2)} out / 1M`
  };
};

const TTS_MODELS = [
  { id: 'openai/gpt-audio-mini', short: 'GPT Audio Mini', desc: 'Fast & natural voice (Recommended)', inPerM: 0.60, audioOutPerM: 20.00, estPerMin: 0.024 },
  { id: 'openai/gpt-audio', short: 'GPT Audio (HD)', desc: 'Highest studio voice quality', inPerM: 2.50, audioOutPerM: 64.00, estPerMin: 0.078 },
  { id: 'openai/gpt-4o-mini-audio-preview', short: 'GPT-4o Mini Audio', desc: 'Legacy compact audio model', inPerM: 0.15, audioOutPerM: 20.00, estPerMin: 0.024 },
  { id: 'openai/gpt-4o-audio-preview', short: 'GPT-4o Audio', desc: 'Legacy full audio model', inPerM: 2.50, audioOutPerM: 80.00, estPerMin: 0.096 }
];

const detectTextLanguage = (text) => {
  if (!text) return 'en';
  const textLower = text.toLowerCase();
  
  // Arabic character detection
  if (/[\u0600-\u06FF]/.test(text)) {
    return 'ar';
  }
  
  // Stop words mapping
  const stopWords = {
    en: ['the', 'and', 'of', 'to', 'a', 'in', 'is', 'that', 'it', 'he', 'was', 'for', 'on', 'are', 'as', 'with', 'his', 'they', 'i', 'be', 'you'],
    de: ['der', 'die', 'das', 'und', 'ist', 'in', 'zu', 'den', 'von', 'mit', 'sich', 'auf', 'nicht', 'eine', 'einen', 'ein', 'dem', 'es', 'ich', 'sie', 'er'],
    fr: ['le', 'la', 'les', 'et', 'en', 'un', 'une', 'est', 'dans', 'de', 'des', 'du', 'qui', 'que', 'pour', 'sur', 'je', 'vous', 'il']
  };
  
  // Tokenize
  const words = textLower.match(/\b\w+\b/g) || [];
  if (words.length === 0) return 'en';
  
  const counts = { en: 0, de: 0, fr: 0 };
  for (const word of words) {
    if (stopWords.en.includes(word)) counts.en++;
    if (stopWords.de.includes(word)) counts.de++;
    if (stopWords.fr.includes(word)) counts.fr++;
  }
  
  // Determine winner
  let maxCount = 0;
  let detected = 'en';
  for (const lang of ['en', 'de', 'fr']) {
    if (counts[lang] > maxCount) {
      maxCount = counts[lang];
      detected = lang;
    }
  }
  return detected;
};

export default function Reader({ bookId, onBack, onSwitchBook = null, backHandlerRef = null }) {
  const { t: tr } = useI18n();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showToolbar, setShowToolbar] = useState(false);
  const [isTocOpen, setIsTocOpen] = useState(false);
  const [toc, setToc] = useState([]);
  const [currentChapterTitle, setCurrentChapterTitle] = useState('');
  const [showMobileConcordance, setShowMobileConcordance] = useState(false);
  const tocRef = useRef([]);
  const toolbarTimerRef = useRef(null);
  const bookMetaRef = useRef({ title: '', author: '', isSample: false, sampleId: null, fullBookUrl: null });
  const [isCurrentBookSample, setIsCurrentBookSample] = useState(false);
  const [sampleGuidePhase, setSampleGuidePhase] = useState(null); // null | 'intro'
  const [ghostHand, setGhostHand] = useState({
    active: false,
    x: 0,
    y: 0,
    pressing: false,
    longPressing: false,
    rippleKey: 0,
    rippleX: 0,
    rippleY: 0,
    caption: '',
    transitionMs: 650,
  });
  const ghostAbortRef = useRef(false);
  const [sampleUpgradeProgress, setSampleUpgradeProgress] = useState({ active: false, pct: 0, text: '', error: '' });
  const sampleSessionIdRef = useRef(null);
  const handleUpgradeSampleBookRef = useRef(null);
  const currentChapterTitleRef = useRef('');
  const starredWordIdsRef = useRef(new Set());
  const scrollToElementPageRef = useRef(null);
  const activeHistoryEntryIdRef = useRef(null);
  const transCardLongPressTimerRef = useRef(null);
  const transCardLongPressTriggeredRef = useRef(false);
  const transCardTouchStartRef = useRef({ x: 0, y: 0 });

  const updateActiveChapterTitle = (activeHref, currentTocList = tocRef.current) => {
    if (!activeHref) return "";
    const normalizedActiveHref = normalizeHref(activeHref);
    
    const flatten = (items) => {
      let list = [];
      if (!items || !Array.isArray(items)) return list;
      items.forEach(item => {
        list.push(item);
        if (item.subitems && item.subitems.length > 0) {
          list = list.concat(flatten(item.subitems));
        }
      });
      return list;
    };

    const flatToc = flatten(currentTocList);

    // 1. Try exact match by normalized filename
    let match = flatToc.find(item => item.href && normalizeHref(item.href) === normalizedActiveHref);

    // 2. Try partial match if exact match failed
    if (!match && normalizedActiveHref) {
      match = flatToc.find(item => {
        const normItem = item.href ? normalizeHref(item.href) : '';
        return normItem && (normalizedActiveHref.includes(normItem) || normItem.includes(normalizedActiveHref));
      });
    }

    if (match && match.label) {
      const cleanLabel = match.label.replace(/[\n\r\t]+/g, ' ').trim();
      if (cleanLabel) {
        setCurrentChapterTitle(cleanLabel);
        return cleanLabel;
      }
    }

    // 3. Check spine item index fallback
    if (renditionRef.current && renditionRef.current.book && renditionRef.current.book.spine) {
      const spineItems = renditionRef.current.book.spine.spineItems || [];
      const idx = spineItems.findIndex(s => s.href && normalizeHref(s.href) === normalizedActiveHref);
      if (idx !== -1) {
        const fallbackTitle = `Chapter ${idx + 1}`;
        setCurrentChapterTitle(fallbackTitle);
        return fallbackTitle;
      }
    }

    setCurrentChapterTitle("Chapter");
    return "Chapter";
  };

  useEffect(() => {
    currentChapterTitleRef.current = currentChapterTitle;
  }, [currentChapterTitle]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [meta, starredSet] = await Promise.all([
          getBookMetadata(bookId).catch(() => null),
          getStarredWordIdsForBook(bookId).catch(() => new Set()),
        ]);
        if (cancelled) return;
        if (meta) {
          const isSamp = isSampleBookRecord(meta);
          bookMetaRef.current = {
            title: meta.title || '',
            author: meta.author || '',
            isSample: isSamp,
            sampleId: meta.sampleId || null,
            fullBookUrl: meta.fullBookUrl || (isSamp ? FULL_BOOK_URL : null),
          };
          setIsCurrentBookSample(isSamp);
          if (isSamp) {
            // Task 5: Pre-load English-French Wiktionary offline dictionary silently (no prompt)
            ensureSampleEnFrDictionaryPreloaded().catch(() => {});
            try {
              const seen = typeof localStorage !== 'undefined' && localStorage.getItem(SAMPLE_TUTORIAL_SEEN_KEY);
              if (!seen) {
                setSampleGuidePhase('intro');
              }
            } catch (_) {}
          }
        }
        starredWordIdsRef.current = starredSet instanceof Set ? starredSet : new Set();
        // Apply starred highlights to any already-mounted EPUB contents
        try {
          const contentsList = renditionRef.current?.getContents?.() || [];
          contentsList.forEach((c) => {
            const d = c?.document;
            if (!d) return;
            starredWordIdsRef.current.forEach((wid) => {
              const el = d.getElementById(wid);
              if (el) el.classList.add('word-starred');
            });
          });
        } catch (_) {}
      } catch (_) {}
    })();
    return () => { cancelled = true; };
  }, [bookId]);

  useEffect(() => {
    tocRef.current = toc;
    if (lastActiveHrefRef.current) {
      updateActiveChapterTitle(lastActiveHrefRef.current, toc);
    }
  }, [toc]);

  // Task 6a: Track unique sample book opens & visible reading minutes for daily noon summary email
  useEffect(() => {
    if (!isCurrentBookSample) return;
    const sessionId = createSampleSessionId();
    sampleSessionIdRef.current = sessionId;
    const bookKey = bookMetaRef.current?.sampleId || SAMPLE_ROGER_ACKROYD_ID;
    let visibleSeconds = 0;
    let lastTick = Date.now();

    const accumulateVisible = () => {
      const now = Date.now();
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        const deltaSec = Math.max(0, Math.min(60, Math.round((now - lastTick) / 1000)));
        visibleSeconds += deltaSec;
      }
      lastTick = now;
      return visibleSeconds;
    };

    // Immediate open ping
    pingSampleBookAnalytics({ sessionId, bookKey, durationSeconds: 0 });

    const intervalId = setInterval(() => {
      const secs = accumulateVisible();
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        pingSampleBookAnalytics({ sessionId, bookKey, durationSeconds: secs });
      }
    }, 30000);

    const flushBeacon = () => {
      const secs = accumulateVisible();
      pingSampleBookAnalytics({ sessionId, bookKey, durationSeconds: secs, useBeacon: true });
    };

    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        flushBeacon();
      } else {
        lastTick = Date.now();
      }
    };

    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('pagehide', flushBeacon);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('pagehide', flushBeacon);
      flushBeacon();
      sampleSessionIdRef.current = null;
    };
  }, [isCurrentBookSample, bookId]);

  const stopGhostHandTutorial = () => {
    ghostAbortRef.current = true;
    setGhostHand((prev) => ({
      ...prev,
      active: false,
      pressing: false,
      longPressing: false,
      caption: '',
    }));
  };

  useEffect(() => {
    return () => {
      ghostAbortRef.current = true;
    };
  }, [bookId]);

  const dismissSampleGuide = () => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SAMPLE_TUTORIAL_SEEN_KEY, '1');
      }
    } catch (_) {}
    setSampleGuidePhase(null);
  };

  const runGhostHandTutorial = async () => {
    dismissSampleGuide();
    ghostAbortRef.current = false;

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const aborted = () => Boolean(ghostAbortRef.current);

    const getLatestContents = () => {
      try {
        const list = renditionRef.current?.getContents?.();
        if (Array.isArray(list) && list.length > 0) return list[0];
      } catch (_) {}
      return activeContents;
    };

    const findHallElement = () => {
      const c = getLatestContents();
      const d = c?.document;
      if (!d) return { contents: null, el: null };
      let el = d.getElementById(SAMPLE_GHOST_DEMO_HALL.wordId);
      if (!el) {
        const allW = Array.from(d.querySelectorAll('span.src w'));
        el = allW.find((w) => /^hall\b/i.test((w.textContent || '').trim())) || allW[0] || null;
      }
      return { contents: c, el };
    };

    const getElementViewportCenter = (el, contents) => {
      if (!el) return { x: window.innerWidth * 0.4, y: window.innerHeight * 0.35 };
      const r = el.getBoundingClientRect();
      const iframe = contents?.document?.defaultView?.frameElement;
      const ir = iframe ? iframe.getBoundingClientRect() : { left: 0, top: 0 };
      return {
        x: ir.left + r.left + r.width / 2,
        y: ir.top + r.top + r.height / 2,
      };
    };

    try {
      let found = { contents: null, el: null };
      for (let attempt = 0; attempt < 20; attempt++) {
        if (aborted()) return;
        found = findHallElement();
        if (found.el) break;
        await sleep(200);
      }

      if (!found.el && renditionRef.current) {
        try {
          initialPageIndexRef.current = 0;
          await renditionRef.current.display(SAMPLE_START_HREF);
          await sleep(450);
          found = findHallElement();
        } catch (_) {}
      }
      if (!found.el || aborted()) return;

      const { contents, el: hallEl } = found;
      const isScrolled = readerSettingsRef.current?.readingMode === 'scrolled';
      if (!isScrolled && typeof scrollToElementPageRef.current === 'function') {
        scrollToElementPageRef.current(hallEl);
      } else if (typeof hallEl.scrollIntoView === 'function') {
        hallEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      await sleep(320);
      if (aborted()) return;

      const hallPos = getElementViewportCenter(hallEl, contents);

      // --- SCENE 1: Single press on "hall" for instant translation ---
      setGhostHand({
        active: true,
        x: Math.min(window.innerWidth - 50, hallPos.x + 70),
        y: Math.min(window.innerHeight - 80, hallPos.y + 80),
        pressing: false,
        longPressing: false,
        rippleKey: 0,
        rippleX: hallPos.x,
        rippleY: hallPos.y,
        caption: 'Tap any word for instant translation',
        transitionMs: 0,
      });
      await sleep(80);
      if (aborted()) return;

      setGhostHand((prev) => ({
        ...prev,
        x: hallPos.x,
        y: hallPos.y,
        transitionMs: 650,
      }));
      await sleep(720);
      if (aborted()) return;

      setGhostHand((prev) => ({
        ...prev,
        pressing: true,
        rippleKey: prev.rippleKey + 1,
        rippleX: hallPos.x,
        rippleY: hallPos.y,
      }));
      hallEl.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          view: contents?.window || window,
        })
      );
      await sleep(260);
      if (aborted()) return;
      setGhostHand((prev) => ({ ...prev, pressing: false }));
      await sleep(1550);
      if (aborted()) return;

      // --- SCENE 2: Swipe left on translation card for AI fallback (sign-in bypassed with demo AI) ---
      const cardEl = document.querySelector('.floating-trans-card');
      const cardRect = cardEl
        ? cardEl.getBoundingClientRect()
        : { left: Math.max(24, hallPos.x - 140), top: hallPos.y + 24, width: 280, height: 96 };
      const swipeStartX = cardRect.left + cardRect.width * 0.78;
      const swipeEndX = cardRect.left + cardRect.width * 0.18;
      const swipeY = cardRect.top + Math.min(cardRect.height * 0.5, 48);

      setGhostHand((prev) => ({
        ...prev,
        x: swipeStartX,
        y: swipeY,
        caption: 'Swipe left for an AI fallback translation',
        transitionMs: 550,
      }));
      await sleep(620);
      if (aborted()) return;

      setGhostHand((prev) => ({
        ...prev,
        pressing: true,
        rippleKey: prev.rippleKey + 1,
        rippleX: swipeStartX,
        rippleY: swipeY,
      }));
      await sleep(160);
      if (aborted()) return;

      setGhostHand((prev) => ({
        ...prev,
        x: swipeEndX,
        y: swipeY,
        transitionMs: 580,
      }));
      await sleep(320);
      if (aborted()) return;

      setFloatingTranslation((prev) =>
        prev
          ? {
              ...prev,
              mode: 'machine',
              machineHtml: SAMPLE_GHOST_DEMO_HALL.machineHtml,
              machineModelName: SAMPLE_GHOST_DEMO_HALL.machineModelName,
            }
          : prev
      );
      await sleep(320);
      if (aborted()) return;
      setGhostHand((prev) => ({ ...prev, pressing: false }));
      await sleep(2200);
      if (aborted()) return;

      // --- SCENE 3: Long press on "hall" for full Word Analysis (sign-in bypassed with demo AI) ---
      setFloatingTranslation(null);
      await sleep(220);
      if (aborted()) return;

      const hallPos2 = getElementViewportCenter(hallEl, contents);
      setGhostHand((prev) => ({
        ...prev,
        x: hallPos2.x,
        y: hallPos2.y,
        caption: 'Long press any word for full Word Analysis',
        transitionMs: 620,
      }));
      await sleep(680);
      if (aborted()) return;

      setGhostHand((prev) => ({
        ...prev,
        pressing: true,
        longPressing: true,
        rippleKey: prev.rippleKey + 1,
        rippleX: hallPos2.x,
        rippleY: hallPos2.y,
      }));
      await sleep(860);
      if (aborted()) return;

      try {
        const d = contents?.document;
        if (d) {
          d.querySelectorAll('.highlight-active, .sentence-active').forEach((n) => {
            n.classList.remove('highlight-active');
            n.classList.remove('sentence-active');
          });
          hallEl.classList.add('highlight-active');
          const parentSpan = hallEl.closest('span.src');
          if (parentSpan) parentSpan.classList.add('sentence-active');
        }
      } catch (_) {}

      let offlineResult = SAMPLE_GHOST_DEMO_HALL.offlineFallback;
      try {
        const realOffline = await lookupOfflineWord('hall', 'en', 'fr', 'hall');
        if (realOffline && realOffline.found) {
          offlineResult = realOffline;
        }
      } catch (_) {}

      setSelectedWordId(hallEl.id || SAMPLE_GHOST_DEMO_HALL.wordId);
      setConcordanceOverride(null);
      setAnimateDictSwipe(false);
      setShowMobileConcordance(false);
      setDesktopTopTab('localdict');
      setDesktopLlmTab('concordance');
      setDictPanelMode('localdict');
      setDictionaryData({
        word: 'hall',
        embeddedLemma: 'hall',
        from: 'EN',
        to: 'FR',
        isMonolingual: false,
        definition: offlineResult?.conciseSummary || 'hall, vestibule, entrée',
        alternatives: [],
        examples: SAMPLE_GHOST_DEMO_HALL.examples,
        examplesLoaded: true,
        isExamplesLoading: false,
        offlineDict: offlineResult,
        fullExplanation: SAMPLE_GHOST_DEMO_HALL.fullExplanation,
        isFullExplanationLoading: false,
        inflections: SAMPLE_GHOST_DEMO_HALL.inflections,
        isInflectionsLoading: false,
        sentenceText:
          'I opened the front door with my latch-key, and purposely delayed a few moments in the hall, hanging up my hat and the light overcoat that I had deemed a wise precaution against the chill of an early autumn morning.',
        domain: 'general',
      });

      setGhostHand((prev) => ({ ...prev, pressing: false, longPressing: false }));
      await sleep(1650);
      if (aborted()) return;

      // --- SCENE 4: Swipe left & right on the Word Analysis panel, then tap non-adjacent tabs ---
      const isDesktopSidebar = window.innerWidth >= 800;
      const getPanelSwipeCoords = (direction = 'left', preferLowerDesktop = false) => {
        const panelEl = isDesktopSidebar
          ? document.querySelector(preferLowerDesktop ? '.desktop-bottom-pane' : '.desktop-top-pane') ||
            document.querySelector('.desktop-sidebar')
          : document.querySelector('.dict-panel .dict-content') || document.querySelector('.dict-panel');
        const pr = panelEl
          ? panelEl.getBoundingClientRect()
          : { left: window.innerWidth * 0.1, top: window.innerHeight * 0.42, width: window.innerWidth * 0.8, height: 240 };
        const rightX = pr.left + pr.width * 0.78;
        const leftX = pr.left + pr.width * 0.22;
        return {
          startX: direction === 'left' ? rightX : leftX,
          endX: direction === 'left' ? leftX : rightX,
          y: pr.top + Math.min(Math.max(pr.height * 0.42, 75), 165),
        };
      };

      const performPanelSwipe = async (direction, caption, onSwitch, preferLowerDesktop = false, holdMs = 1750) => {
        if (aborted()) return;
        const coords = getPanelSwipeCoords(direction, preferLowerDesktop);
        setGhostHand((prev) => ({
          ...prev,
          x: coords.startX,
          y: coords.y,
          caption,
          transitionMs: 520,
        }));
        await sleep(580);
        if (aborted()) return;

        setGhostHand((prev) => ({
          ...prev,
          pressing: true,
          rippleKey: prev.rippleKey + 1,
          rippleX: coords.startX,
          rippleY: coords.y,
        }));
        await sleep(140);
        if (aborted()) return;

        setGhostHand((prev) => ({
          ...prev,
          x: coords.endX,
          y: coords.y,
          transitionMs: 540,
        }));
        await sleep(270);
        if (aborted()) return;

        onSwitch();
        await sleep(310);
        if (aborted()) return;
        setGhostHand((prev) => ({ ...prev, pressing: false }));
        await sleep(holdMs);
      };

      const performTabTap = async (tabId, caption, onSwitch, holdMs = 1850) => {
        if (aborted()) return;
        const selector = isDesktopSidebar
          ? `.desktop-sidebar [data-wa-tab="${tabId}"]`
          : `.dict-panel [data-wa-tab="${tabId}"]`;
        const tabBtn = document.querySelector(selector) || document.querySelector(`[data-wa-tab="${tabId}"]`);
        const tr = tabBtn
          ? tabBtn.getBoundingClientRect()
          : { left: window.innerWidth * 0.75, top: window.innerHeight * 0.22, width: 64, height: 32 };
        const tx = tr.left + tr.width / 2;
        const ty = tr.top + tr.height / 2;

        setGhostHand((prev) => ({
          ...prev,
          x: tx,
          y: ty,
          caption,
          transitionMs: 560,
        }));
        await sleep(620);
        if (aborted()) return;

        setGhostHand((prev) => ({
          ...prev,
          pressing: true,
          rippleKey: prev.rippleKey + 1,
          rippleX: tx,
          rippleY: ty,
        }));
        onSwitch();
        await sleep(260);
        if (aborted()) return;

        setGhostHand((prev) => ({ ...prev, pressing: false }));
        await sleep(holdMs);
      };

      // 1. Swipe LEFT from Dict (center) -> AI Context
      await performPanelSwipe(
        'left',
        'Swipe left for AI Context',
        () => {
          setAnimateDictSwipe(true);
          setDesktopTopTab('explain');
          setDictPanelMode('explain');
        },
        false,
        1850
      );
      if (aborted()) return;

      // 2. Swipe RIGHT back to Dict
      await performPanelSwipe(
        'right',
        'Swipe right to return to Dictionary',
        () => {
          setAnimateDictSwipe(true);
          setDesktopTopTab('localdict');
          setDictPanelMode('localdict');
        },
        false,
        1150
      );
      if (aborted()) return;

      // 3. Swipe RIGHT again -> Concordance
      await performPanelSwipe(
        'right',
        'Swipe right again for Concordance',
        () => {
          setAnimateDictSwipe(true);
          setDesktopLlmTab('concordance');
          setDictPanelMode('concordance');
        },
        true,
        1750
      );
      if (aborted()) return;

      // 4. Tap a non-adjacent tab (Concord. -> Inflect, skipping Dict & AI)
      await performTabTap(
        'inflect',
        'Or tap any tab directly — like Inflections',
        () => {
          setAnimateDictSwipe(true);
          setDesktopLlmTab('inflect');
          setDictPanelMode('inflect');
        },
        1850
      );
      if (aborted()) return;

      // 5. Tap another non-adjacent tab across the bar (Inflect -> Examples)
      await performTabTap(
        'dict',
        'Tap Examples to jump straight across tabs',
        () => {
          setAnimateDictSwipe(true);
          setDesktopLlmTab('dict');
          setDictPanelMode('dict');
        },
        1850
      );
      if (aborted()) return;

      setGhostHand((prev) => ({
        ...prev,
        active: false,
        pressing: false,
        longPressing: false,
        caption: '',
      }));
      if (!isDesktopSidebar) {
        resetDictionaryToPlaceholder();
      }
    } catch (err) {
      console.warn('[GhostTutorial] Error:', err);
      setGhostHand((prev) => ({ ...prev, active: false, pressing: false, longPressing: false, caption: '' }));
    }
  };

  const handleUpgradeSampleBook = async () => {
    if (sampleUpgradeProgress.active) return;
    setSampleUpgradeProgress({ active: true, pct: 2, text: 'Preparing full book download...', error: '' });
    try {
      const res = await upgradeSampleToFullBook(
        bookId,
        bookMetaRef.current?.fullBookUrl || FULL_BOOK_URL,
        (pct, text) => {
          setSampleUpgradeProgress({ active: true, pct, text, error: '' });
        },
        sampleSessionIdRef.current
      );
      setSampleUpgradeProgress({ active: false, pct: 100, text: '', error: '' });
      try {
        window.dispatchEvent(new CustomEvent('beLibraryUpdated'));
      } catch (_) {}
      if (res?.newBookId && typeof onSwitchBook === 'function') {
        onSwitchBook(res.newBookId);
      } else if (typeof onBack === 'function') {
        onBack();
      }
    } catch (err) {
      console.error('[SampleUpgrade] Failed:', err);
      setSampleUpgradeProgress({
        active: false,
        pct: 0,
        text: '',
        error: err?.message || 'Could not download the full book. Please check your connection and try again.',
      });
    }
  };
  handleUpgradeSampleBookRef.current = handleUpgradeSampleBook;
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [enlargedImageSrc, setEnlargedImageSrc] = useState(null);
  const [readerSettings, setReaderSettings] = useState(() => {
    const saved = localStorage.getItem('readerSettings');
    let parsed = saved ? JSON.parse(saved) : null;
    const defaultReadingMode = IS_NATIVE_APP
      ? (isEinkActive() ? 'paginated' : 'scrolled')
      : 'paginated';
    const defaultSettings = {
      theme: 'light',
      fontFamily: 'system-ui',
      fontSize: 100,
      lineHeight: 1.6,
      paragraphSpacing: 0.7,
      margin: 12,
      isBilingual: false,
      readingMode: defaultReadingMode,
      readingModeUserSet: false,
      healedParagraphs: [],
      openrouterApiKey: '',
      translationModel: 'google/gemini-2.5-flash-lite',
      aiReasoningEnabled: false,
      aiModelUserSet: false,
      ttsModel: 'openai/gpt-audio-mini',
      chineseVariant: 'original',
      transSlideOrder: DEFAULT_TRANS_SLIDES,
      transDefaultSlide: 'human',
      dictSlideOrder: DEFAULT_DICT_SLIDES,
      dictDefaultSlide: 'localdict',
      dictSlideOrderUserSet: false,
      dictTabsV2Migrated: true
    };
    if (parsed) {
      if (!parsed.openrouterApiKey || (parsed.openrouterApiKey.startsWith('sk-or-v1-bcff') && parsed.openrouterApiKey.endsWith('4041'))) {
        parsed.openrouterApiKey = '';
      }
      if (!parsed.aiModelUserSet) {
        parsed.translationModel = 'google/gemini-2.5-flash-lite';
        parsed.aiReasoningEnabled = false;
      } else if (!parsed.translationModel) {
        parsed.translationModel = 'google/gemini-2.5-flash-lite';
      }
      if (!parsed.ttsModel) {
        parsed.ttsModel = 'openai/gpt-audio-mini';
      }
      if (!parsed.chineseVariant) {
        parsed.chineseVariant = 'original';
      }
      if (IS_NATIVE_APP && !parsed.readingModeUserSet) {
        parsed.readingMode = defaultReadingMode;
      }
      parsed.transSlideOrder = normalizeSlideOrder(parsed.transSlideOrder, DEFAULT_TRANS_SLIDES);
      if (!DEFAULT_TRANS_SLIDES.includes(parsed.transDefaultSlide)) {
        parsed.transDefaultSlide = 'human';
      }
      if (!parsed.dictTabsV2Migrated || !parsed.dictSlideOrderUserSet) {
        parsed.dictSlideOrder = [...DEFAULT_DICT_SLIDES];
        parsed.dictDefaultSlide = 'localdict';
        parsed.dictTabsV2Migrated = true;
      } else {
        parsed.dictSlideOrder = normalizeSlideOrder(parsed.dictSlideOrder, DEFAULT_DICT_SLIDES);
        if (!DEFAULT_DICT_SLIDES.includes(parsed.dictDefaultSlide)) {
          parsed.dictDefaultSlide = 'localdict';
        }
      }
      return { ...defaultSettings, ...parsed };
    }
    return defaultSettings;
  });
  
  // Persist settings
  useEffect(() => {
    localStorage.setItem('readerSettings', JSON.stringify(readerSettings));
  }, [readerSettings]);
  const [debugMsg, setDebugMsg] = useState("Initialized");
  const [syncToast, setSyncToast] = useState(null); // { deviceName, prevLocation, bookMeta }
  const syncToastTimerRef = useRef(null);
  const [bookLanguage, setBookLanguage] = useState("de"); // Default to DE for your tests
  const [targetLanguage, setTargetLanguage] = useState("en");
  const [isMachineTranslated, setIsMachineTranslated] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [einkModePref, setEinkModePref] = useState(() => getEinkModePreference());
  
  const bookLanguageRef = useRef("de");
  const targetLanguageRef = useRef("en");
  const isLoadingNextChapterRef = useRef(false);
  const appendedSectionsRef = useRef(new Set());
  const lastAppendedIndexRef = useRef(null);
  const lastScrollAppendTimeRef = useRef(0);
  
  const isRtl = useMemo(() => {
    return RTL_LANGUAGES.includes((bookLanguage || '').toLowerCase());
  }, [bookLanguage]);

  const isArabicScript = useMemo(() => {
    const lang = (bookLanguage || bookLanguageRef.current || '').toLowerCase();
    return ['ar', 'fa', 'ur', 'ug', 'ps'].includes(lang) || (isRtl && lang !== 'he');
  }, [bookLanguage, isRtl]);

  const isChineseBook = useMemo(() => {
    const lang = (bookLanguage || bookLanguageRef.current || '').toLowerCase();
    return lang.startsWith('zh') || lang === 'chi' || lang === 'zho' || lang === 'cmn';
  }, [bookLanguage]);

  const fontOptions = useMemo(() => {
    if (isArabicScript) {
      return [
        { name: 'System', value: 'system-ui' },
        { name: 'Traditional Arabic', value: "'Traditional Arabic', serif" },
        { name: 'DecoType Naskh', value: "'DecoType Naskh', serif" },
        { name: 'Scheherazade New', value: "'Scheherazade New', serif" }
      ];
    }
    return [
      { name: 'System', value: 'system-ui' },
      { name: 'Serif', value: "'Literata', serif" },
      { name: 'Sans', value: "'Inter', sans-serif" },
      { name: 'Modern', value: "'Outfit', sans-serif" }
    ];
  }, [isArabicScript]);
  
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === 'undefined') return false;
    const isEink = /OBOOK|EINK|BOYUE|MEEBOOK|ONYX|NOOK|KINDLE/i.test(navigator.userAgent || '') || 
                   window.AndroidNativeFileBridge !== undefined || 
                   (window.screen && window.screen.colorDepth <= 16);
    if (isEink) return true;
    return window.innerWidth <= 768 || /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent || '');
  });
  useEffect(() => {
    const checkMobile = () => {
      const isEink = /OBOOK|EINK|BOYUE|MEEBOOK|ONYX|NOOK|KINDLE/i.test(navigator.userAgent || '') || 
                     window.AndroidNativeFileBridge !== undefined || 
                     (window.screen && window.screen.colorDepth <= 16);
      setIsMobile(
        isEink ||
        window.innerWidth <= 768 || 
        /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent || '')
      );
    };
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  useEffect(() => {
    document.body.classList.add('in-reader-mode');
    return () => {
      document.body.classList.remove('in-reader-mode');
    };
  }, []);

  const [mobilePage, setMobilePage] = useState({ current: 1, total: 1 });
  const mobilePageRef = useRef({ current: 1, total: 1 });
  const isRetreatingToPrevChapterRef = useRef(false);

  const getValidSpineItems = () => {
    const book = bookRef.current;
    if (!book || !book.spine || !book.spine.spineItems) return [];
    return book.spine.spineItems.filter(item => {
      const href = item.href ? item.href.toLowerCase() : "";
      return !href.includes("cover") && !href.includes("nav") && !href.includes("toc");
    });
  };
  
  useEffect(() => {
    bookLanguageRef.current = bookLanguage;
  }, [bookLanguage]);
  
  useEffect(() => {
    targetLanguageRef.current = targetLanguage;
  }, [targetLanguage]);
  const [dictionaryData, setDictionaryData] = useState({
    word: '',
    from: 'DE',
    to: 'EN',
    definition: '',
    alternatives: [],
    examples: [],
    isPlaceholder: true
  });
  const [isDictLoading, setIsDictLoading] = useState(false);
  const [panelHeight, setPanelHeight] = useState(250); // height in pixels
  const [floatingTranslation, setFloatingTranslation] = useState(null); // { html, x, y, isAbove, mode: 'human', machineHtml: null, sourceText: null }
  const [dictPanelMode, setDictPanelMode] = useState('dict'); // 'explain', 'dict', 'inflect'
  const [desktopLlmTab, setDesktopLlmTab] = useState('concordance'); // bottom pane: 'dict' | 'concordance' | 'inflect'
  const [desktopTopTab, setDesktopTopTab] = useState('localdict'); // top pane: 'localdict' | 'explain'
  const [activeInflectionFilter, setActiveInflectionFilter] = useState('All');
  const [activeTranslationFilter, setActiveTranslationFilter] = useState('All');
  const [selectedWordId, setSelectedWordId] = useState('');
  const [concordanceRows, setConcordanceRows] = useState([]);
  const [mappedTargetWords, setMappedTargetWords] = useState([]);
  const [activeLemma, setActiveLemma] = useState('');
  const [concordanceOverride, setConcordanceOverride] = useState(null); // { lemma, isSource, displayWord } | null
  const [concordanceIsReversed, setConcordanceIsReversed] = useState(false);
  const [concordanceReturnLoc, setConcordanceReturnLoc] = useState(null);
  const pendingConcordanceHighlightRef = useRef(null);
  const pendingReturnScrollTopRef = useRef(null);
  const currentPageIndexRef = useRef(0);
  const goToDiscretePageRef = useRef(null);
  const [activeContents, setActiveContents] = useState(null);
  const [sidebarWidth, setSidebarWidth] = useState(380);
  const [isResizing, setIsResizing] = useState(false);
  const domainIndexRef = useRef(new Map());

  useEffect(() => {
    setConcordanceReturnLoc(null);
    pendingConcordanceHighlightRef.current = null;
    pendingReturnScrollTopRef.current = null;
  }, [bookId]);

  useEffect(() => {
    setActiveInflectionFilter('All');
    setActiveTranslationFilter('All');
  }, [dictionaryData?.word]);

  const availableInflections = useMemo(() => {
    if (!dictionaryData || !Array.isArray(dictionaryData.examples)) return [];
    const map = new Map();
    for (const ex of dictionaryData.examples) {
      const m = /<em>(.*?)<\/em>/i.exec(ex.source || '');
      if (m && m[1].trim()) {
        const lower = m[1].trim().toLowerCase();
        if (!map.has(lower)) {
          map.set(lower, lower);
        }
      }
    }
    return Array.from(map.values());
  }, [dictionaryData]);

  const translationStats = useMemo(() => {
    if (!dictionaryData || !Array.isArray(dictionaryData.examples)) return { mostFrequent: '', list: [] };
    
    const freq = new Map();
    const stopWords = new Set([
      'a', 'an', 'the', 'is', 'was', 'are', 'were', 'be', 'been', 'being',
      'have', 'has', 'had', 'do', 'does', 'did', 'to', 'of', 'at', 'by',
      'for', 'with', 'about', 'against', 'between', 'into', 'through', 'during',
      'before', 'after', 'above', 'below', 'from', 'up', 'down', 'in', 'out',
      'on', 'off', 'over', 'under', 'again', 'further', 'then', 'once', 'here',
      'there', 'when', 'where', 'why', 'how', 'all', 'any', 'both', 'each',
      'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not',
      'only', 'own', 'same', 'so', 'than', 'too', 'very', 'can', 'will',
      'just', 'should', 'now', 'it', 'its', 'he', 'his', 'him', 'she',
      'her', 'hers', 'they', 'them', 'their', 'theirs', 'i', 'me', 'my',
      'mine', 'you', 'your', 'yours', 'we', 'our', 'ours',
      'what', 'who', 'whom', 'which', 'whose', 'that', 'this', 'these', 'those',
      'could', 'would', 'should', 'am', 'may', 'might', 'must', 'shall'
    ]);

    if (Array.isArray(dictionaryData.translations)) {
      for (const t of dictionaryData.translations) {
        if (typeof t === 'string' && t.trim()) {
          const clean = t.trim().toLowerCase();
          if (!stopWords.has(clean) && clean.length > 1) {
            freq.set(clean, 0);
          }
        }
      }
    }

    for (const ex of dictionaryData.examples) {
      if (!ex.target) continue;
      const emMatches = ex.target.match(/<em>(.*?)<\/em>/gi) || [];
      const sentenceSeen = new Set();
      for (const m of emMatches) {
        const rawText = m.replace(/<\/?em>/gi, '').trim();
        const words = rawText.match(/[a-zA-Z]+/g) || [];
        for (const w of words) {
          const wLow = w.toLowerCase();
          if (wLow.length > 1 && !stopWords.has(wLow)) {
            if (!sentenceSeen.has(wLow)) {
              sentenceSeen.add(wLow);
              freq.set(wLow, (freq.get(wLow) || 0) + 1);
            }
          }
        }
      }
    }

    const sorted = Array.from(freq.entries())
      .filter(([_, count]) => count > 0)
      .sort((a, b) => b[1] - a[1]);

    const topTranslation = sorted.length > 0 ? sorted[0][0] : (dictionaryData.definition || '');
    return {
      mostFrequent: topTranslation,
      list: sorted.slice(0, 8)
    };
  }, [dictionaryData]);

  const handleInflectionFilterClick = async (inf) => {
    setActiveInflectionFilter(inf);
    setActiveTranslationFilter('All');
    if (!dictionaryData || !dictionaryData.word) return;

    setIsDictLoading(true);
    try {
      const fromL = bookLanguageRef.current || 'de';
      const toL = targetLanguageRef.current || 'en';
      let url = `https://ebook-store-api.jeremyhbullard.workers.dev/api/dictionary?word=${encodeURIComponent(dictionaryData.word)}&from=${fromL}&to=${toL}&_t=${Date.now()}`;
      if (inf !== 'All') {
        url += `&inflection=${encodeURIComponent(inf)}`;
      }
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setDictionaryData(prev => ({
          ...prev,
          examples: data.examples || prev.examples
        }));
      }
    } catch (e) {
      console.error("Inflection filter fetch error:", e);
    } finally {
      setIsDictLoading(false);
    }
  };

  const handleTranslationFilterClick = async (trWord) => {
    setActiveTranslationFilter(trWord);
    setActiveInflectionFilter('All');
    if (!dictionaryData || !dictionaryData.word) return;

    setIsDictLoading(true);
    try {
      const fromL = bookLanguageRef.current || 'de';
      const toL = targetLanguageRef.current || 'en';
      let url = `https://ebook-store-api.jeremyhbullard.workers.dev/api/dictionary?word=${encodeURIComponent(dictionaryData.word)}&from=${fromL}&to=${toL}&_t=${Date.now()}`;
      if (trWord !== 'All') {
        url += `&translation=${encodeURIComponent(trWord)}`;
      }
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setDictionaryData(prev => ({
          ...prev,
          examples: data.examples || prev.examples
        }));
      }
    } catch (e) {
      console.error("Translation filter fetch error:", e);
    } finally {
      setIsDictLoading(false);
    }
  };

  const handleSwapTopRightClick = async () => {
    const targetWord = translationStats.mostFrequent || dictionaryData?.definition;
    if (!targetWord || targetWord === dictionaryData?.word) return;

    setIsDictLoading(true);
    setActiveInflectionFilter('All');
    setActiveTranslationFilter('All');
    try {
      const currentFrom = (dictionaryData?.from || bookLanguageRef.current || 'de').toLowerCase();
      const currentTo = (dictionaryData?.to || targetLanguageRef.current || 'en').toLowerCase();
      const newFrom = currentTo;
      const newTo = currentFrom;

      const url = `https://ebook-store-api.jeremyhbullard.workers.dev/api/dictionary?word=${encodeURIComponent(targetWord)}&from=${newFrom}&to=${newTo}&_t=${Date.now()}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setDictionaryData(data);
      }
    } catch (e) {
      console.error("Reverse lookup error:", e);
    } finally {
      setIsDictLoading(false);
    }
  };

  const displayedExamples = useMemo(() => {
    if (!dictionaryData || !Array.isArray(dictionaryData.examples)) return [];
    return dictionaryData.examples;
  }, [dictionaryData]);
  
  const bookWordsCacheRef = useRef(null);
  const bookWordsCachePromiseRef = useRef(null);
  const [concordanceCacheVersion, setConcordanceCacheVersion] = useState(0);
  const selectedWordIdRef = useRef('');
  
  useEffect(() => {
    selectedWordIdRef.current = selectedWordId;
  }, [selectedWordId]);
  
  useEffect(() => {
    const index = new Map();
    if (domainAnchors) {
      Object.entries(domainAnchors).forEach(([domain, words]) => {
        words.forEach(word => {
          index.set(word.toLowerCase(), domain);
        });
      });
    }
    domainIndexRef.current = index;
    console.log("[Systems Engine] Inverted index compiled:", index.size, "anchors mapped.");
  }, [bookId]);

  useEffect(() => {
    const cleanConcToken = (s) => String(s || '').replace(/[.,\/#!$%\^&\*;:{}=\-_`~()"'«»“”‘’?؟،؛\[\]]/g, '').trim();

    let lemma = '';
    let displayLemma = '';
    let isSource = true;

    if (concordanceOverride && concordanceOverride.lemma) {
      lemma = cleanConcToken(concordanceOverride.lemma);
      displayLemma = concordanceOverride.displayWord || lemma;
      isSource = Boolean(concordanceOverride.isSource);
    } else if (selectedWordId && activeContents) {
      const doc = activeContents.document;
      const targetEl = doc ? doc.getElementById(selectedWordId) : null;
      if (targetEl) {
        lemma = cleanConcToken(targetEl.getAttribute('data-l') || targetEl.textContent || '');
        displayLemma = lemma;
        isSource = selectedWordId.startsWith('s_');
      }
    }

    if (!lemma) {
      setMappedTargetWords([]);
      setConcordanceRows([]);
      setConcordanceIsReversed(false);
      return;
    }

    setActiveLemma(displayLemma || lemma);
    setConcordanceIsReversed(!isSource);

    const normQuery = lemma.toLowerCase();
    const rows = [];
    const freqMap = {};
    const casingMap = {};
    const cache = bookWordsCacheRef.current;

    if (!cache && bookRef.current) {
      // Lazy-build full-book concordance index on first word lookup instead of blocking book open
      buildBookWordsCache(bookRef.current);
    }

    if (cache && cache.length > 0) {
      // Group matching indices by chapter index to optimize database opening in Split mode
      const matchesByChapter = {};
      cache.forEach((chapter, chIdx) => {
        const chapterWords = chapter.words;
        chapterWords.forEach((w, idx) => {
          if (isSource && !w.id.startsWith('s_')) return;
          if (!isSource && !w.id.startsWith('t_')) return;

          const wLem = cleanConcToken(w.lemma).toLowerCase();
          const wTxt = cleanConcToken(w.text).toLowerCase();
          if (wLem === normQuery || wTxt === normQuery) {
            if (!matchesByChapter[chIdx]) {
              matchesByChapter[chIdx] = [];
            }
            matchesByChapter[chIdx].push({ w, idx });
          }
        });
      });

      // Process matches chapter by chapter
      Object.entries(matchesByChapter).forEach(([chIdxStr, matches]) => {
        const chIdx = parseInt(chIdxStr, 10);
        const chapter = cache[chIdx];
        const chapterWords = chapter.words;

        let dbToUse = null;
        let tempDb = null;

        if (splitDbRef.current) {
          const match = matches[0].w.id.match(/^[st]_(c\d+)/);
          if (match) {
            const chKey = match[1];
            const chBuffer = splitDbRef.current.chapters[chKey];
            if (chBuffer) {
              const SQL = initSqlJsRef.current;
              if (SQL) {
                try {
                  tempDb = new SQL.Database(new Uint8Array(chBuffer));
                  dbToUse = tempDb;
                } catch (e) {
                  console.error(`Failed to load temp DB for ${chKey}`, e);
                }
              }
            }
          }
        } else {
          dbToUse = sqlDbRef.current;
        }

        matches.forEach(({ w, idx }) => {
          const wSentId = w.id.split('w')[0];
          const sameLangBefore = chapterWords.slice(Math.max(0, idx - 20), idx)
            .filter(x => (isSource ? x.id.startsWith('s_') : x.id.startsWith('t_')) && x.id.split('w')[0] === wSentId);
          const beforeWords = sameLangBefore.slice(-10).map(x => x.text).join(' ');

          const sameLangAfter = chapterWords.slice(idx + 1, Math.min(chapterWords.length, idx + 21))
            .filter(x => (isSource ? x.id.startsWith('s_') : x.id.startsWith('t_')) && x.id.split('w')[0] === wSentId);
          const afterWords = sameLangAfter.slice(0, 10).map(x => x.text).join(' ');

          let targetWord = "";
          let targetBefore = "";
          let targetAfter = "";
          let jumpId = isSource ? w.id : '';

          if (dbToUse) {
            try {
              const dbQuery = isSource
                ? 'SELECT target_id as mapped_id FROM word_mappings WHERE source_id = ?'
                : 'SELECT source_id as mapped_id FROM word_mappings WHERE target_id = ?';
              const stmt = dbToUse.prepare(dbQuery);
              stmt.bind([w.id]);
              const mappedMatches = [];
              while (stmt.step()) {
                const res = stmt.getAsObject();
                const mappedId = res.mapped_id;
                const mIdx = chapterWords.findIndex(x => x.id === mappedId);
                if (mIdx !== -1) {
                  mappedMatches.push({ mappedId, mIdx, oppWord: chapterWords[mIdx] });
                }
              }
              stmt.free();

              if (mappedMatches.length > 0) {
                mappedMatches.sort((a, b) => a.mIdx - b.mIdx);
                const firstM = mappedMatches[0];
                const lastM = mappedMatches[mappedMatches.length - 1];
                if (!isSource && !jumpId) jumpId = firstM.mappedId;

                targetWord = mappedMatches.map(m => m.oppWord.text).join(' ');
                const cleanPhrase = cleanConcToken(targetWord);
                if (cleanPhrase) {
                  const lower = cleanPhrase.toLowerCase();
                  freqMap[lower] = (freqMap[lower] || 0) + 1;
                  if (!casingMap[lower]) casingMap[lower] = cleanPhrase;
                }

                const oppSentId = firstM.mappedId.split('w')[0];
                const oppLangBefore = chapterWords.slice(Math.max(0, firstM.mIdx - 20), firstM.mIdx)
                  .filter(x => (isSource ? x.id.startsWith('t_') : x.id.startsWith('s_')) && x.id.split('w')[0] === oppSentId);
                targetBefore = oppLangBefore.slice(-10).map(x => x.text).join(' ');

                const oppLangAfter = chapterWords.slice(lastM.mIdx + 1, Math.min(chapterWords.length, lastM.mIdx + 21))
                  .filter(x => (isSource ? x.id.startsWith('t_') : x.id.startsWith('s_')) && x.id.split('w')[0] === oppSentId);
                targetAfter = oppLangAfter.slice(0, 10).map(x => x.text).join(' ');
              }
            } catch (err) {
              console.error("Concordance target mapping error:", err);
            }
          }

          rows.push({
            id: w.id,
            jumpId: jumpId || w.id,
            before: beforeWords,
            word: w.text,
            after: afterWords,
            targetWord,
            targetBefore,
            targetAfter,
            isActive: w.id === selectedWordId,
            chapterHref: chapter.href,
            chapterIndex: chIdx
          });
        });

        if (tempDb) {
          try { tempDb.close(); } catch (e) {}
        }
      });
    } else if (activeContents && activeContents.document) {
      // Fallback: search only the current chapter's DOM
      const doc = activeContents.document;
      const allWords = Array.from(doc.querySelectorAll('w'));
      allWords.forEach((w, idx) => {
        if (isSource && !w.id.startsWith('s_')) return;
        if (!isSource && !w.id.startsWith('t_')) return;

        const wLem = cleanConcToken(w.getAttribute('data-l') || w.textContent || '').toLowerCase();
        const wTxt = cleanConcToken(w.textContent || '').toLowerCase();
        if (wLem === normQuery || wTxt === normQuery) {
          const wSentId = w.id.split('w')[0];
          const sameLangBefore = allWords.slice(Math.max(0, idx - 20), idx)
            .filter(x => (isSource ? x.id.startsWith('s_') : x.id.startsWith('t_')) && x.id.split('w')[0] === wSentId);
          const beforeWords = sameLangBefore.slice(-10).map(x => x.textContent).join(' ');

          const sameLangAfter = allWords.slice(idx + 1, Math.min(allWords.length, idx + 21))
            .filter(x => (isSource ? x.id.startsWith('s_') : x.id.startsWith('t_')) && x.id.split('w')[0] === wSentId);
          const afterWords = sameLangAfter.slice(0, 10).map(x => x.textContent).join(' ');

          let targetWord = "";
          let targetBefore = "";
          let targetAfter = "";
          let jumpId = isSource ? w.id : '';

          if (sqlDbRef.current) {
            try {
              const dbQuery = isSource
                ? 'SELECT target_id as mapped_id FROM word_mappings WHERE source_id = ?'
                : 'SELECT source_id as mapped_id FROM word_mappings WHERE target_id = ?';
              const stmt = sqlDbRef.current.prepare(dbQuery);
              stmt.bind([w.id]);
              const mappedMatches = [];
              while (stmt.step()) {
                const res = stmt.getAsObject();
                const mappedId = res.mapped_id;
                const mappedEl = doc.getElementById(mappedId);
                if (mappedEl) {
                  const mIdx = allWords.findIndex(x => x.id === mappedId);
                  mappedMatches.push({ mappedId, mIdx, mappedEl });
                }
              }
              stmt.free();

              if (mappedMatches.length > 0) {
                mappedMatches.sort((a, b) => a.mIdx - b.mIdx);
                const firstM = mappedMatches[0];
                const lastM = mappedMatches[mappedMatches.length - 1];
                if (!isSource && !jumpId) jumpId = firstM.mappedId;

                targetWord = mappedMatches.map(m => m.mappedEl.textContent.trim()).join(' ');
                const cleanPhrase = cleanConcToken(targetWord);
                if (cleanPhrase) {
                  const lower = cleanPhrase.toLowerCase();
                  freqMap[lower] = (freqMap[lower] || 0) + 1;
                  if (!casingMap[lower]) casingMap[lower] = cleanPhrase;
                }

                if (firstM.mIdx !== -1) {
                  const oppSentId = firstM.mappedId.split('w')[0];
                  const oppLangBefore = allWords.slice(Math.max(0, firstM.mIdx - 20), firstM.mIdx)
                    .filter(x => (isSource ? x.id.startsWith('t_') : x.id.startsWith('s_')) && x.id.split('w')[0] === oppSentId);
                  targetBefore = oppLangBefore.slice(-10).map(x => x.textContent).join(' ');

                  const oppLangAfter = allWords.slice(lastM.mIdx + 1, Math.min(allWords.length, lastM.mIdx + 21))
                    .filter(x => (isSource ? x.id.startsWith('t_') : x.id.startsWith('s_')) && x.id.split('w')[0] === oppSentId);
                  targetAfter = oppLangAfter.slice(0, 10).map(x => x.textContent).join(' ');
                }
              }
            } catch (err) { console.error("SQLite concordance mapping error", err); }
          }

          rows.push({
            id: w.id,
            jumpId: jumpId || w.id,
            before: beforeWords,
            word: w.textContent,
            after: afterWords,
            targetWord,
            targetBefore,
            targetAfter,
            isActive: w.id === selectedWordId,
            chapterHref: lastActiveHrefRef.current || '',
            chapterIndex: activeContents ? activeContents.section?.index : 0
          });
        }
      });
    }

    const sortedMapped = Object.keys(freqMap)
      .sort((a, b) => freqMap[b] - freqMap[a])
      .map(lower => ({
        word: casingMap[lower],
        count: freqMap[lower]
      }));
    setMappedTargetWords(sortedMapped);
    setConcordanceRows(rows);
  }, [selectedWordId, activeContents, concordanceOverride, concordanceCacheVersion]);

  const applyPendingConcordanceHighlight = (contentsArg = null) => {
    const pending = pendingConcordanceHighlightRef.current;
    if (!pending || !Array.isArray(pending.targetIds) || pending.targetIds.length === 0) return false;
    const contents = contentsArg || activeContents;
    const doc = contents?.document;
    if (!doc) return false;

    const matchedEls = [];
    for (const id of pending.targetIds) {
      if (!id) continue;
      const el = doc.getElementById(id);
      if (el) matchedEls.push(el);
    }
    if (matchedEls.length === 0) return false;

    doc.querySelectorAll('.concordance-jump-highlight, .highlight-active').forEach((el) => {
      el.classList.remove('concordance-jump-highlight');
      el.classList.remove('highlight-active');
    });

    matchedEls.forEach((el) => {
      el.classList.add('concordance-jump-highlight');
      el.classList.add('highlight-active');
    });

    // Pick the first visible matched element (or its visible parent sentence/paragraph) to scroll/paginate into view
    let focusEl =
      matchedEls.find((el) => {
        try {
          const rect = el.getBoundingClientRect();
          return rect && rect.width > 0 && rect.height > 0;
        } catch (_) {
          return false;
        }
      }) || matchedEls[0];

    try {
      const rect = focusEl.getBoundingClientRect();
      if (!rect || rect.height === 0) {
        const visibleParent = focusEl.closest('span.src, p, div');
        if (visibleParent) focusEl = visibleParent;
      }
    } catch (_) {}

    const isScrolled = readerSettingsRef.current?.readingMode === 'scrolled';
    if (!isScrolled) {
      if (typeof scrollToElementPageRef.current !== 'function') {
        return false;
      }
      scrollToElementPageRef.current(focusEl);
    } else if (typeof focusEl.scrollIntoView === 'function') {
      focusEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    pendingConcordanceHighlightRef.current = null;
    return true;
  };

  const handleConcordanceClick = (rowId) => {
    // 1. Find the occurrence to check which chapter and visible source anchor it belongs to
    const row = concordanceRows.find((r) => r.id === rowId);
    const navTargetId = (row && row.jumpId) ? row.jumpId : rowId;
    const targetIds = Array.from(new Set([navTargetId, rowId].filter(Boolean)));

    // 2. Capture the user's original reading location on the first jump (preserved across multi-jumps)
    if (!concordanceReturnLoc) {
      const curDoc = activeContents?.document;
      const curWin = curDoc?.defaultView;
      let curCfi = null;
      try {
        curCfi = renditionRef.current?.currentLocation?.()?.start?.cfi || lastRelocatedCfiRef.current || null;
      } catch (_) {
        curCfi = lastRelocatedCfiRef.current || null;
      }
      const curHref = activeContents?.spineItem?.href || lastActiveHrefRef.current || null;
      const curScrollTop =
        curWin?.scrollY || curDoc?.documentElement?.scrollTop || curDoc?.body?.scrollTop || 0;
      setConcordanceReturnLoc({
        cfi: curCfi,
        href: curHref,
        pageIndex: typeof currentPageIndexRef.current === 'number' ? currentPageIndexRef.current : 0,
        scrollTop: curScrollTop,
        readingMode: readerSettingsRef.current?.readingMode || 'paginated',
      });
    }

    // 3. Keep reverse view intact when jumping to a reversed occurrence, otherwise select clicked word
    if (!concordanceIsReversed) {
      setSelectedWordId(rowId);
    }

    pendingConcordanceHighlightRef.current = {
      targetIds,
      wordText: row?.word || '',
    };

    // 4. If the target word is already in the currently rendered chapter DOM, highlight & jump immediately
    const curDoc = activeContents?.document;
    const existsInCurrentChapter = Boolean(curDoc && targetIds.some((id) => Boolean(curDoc.getElementById(id))));
    if (existsInCurrentChapter) {
      applyPendingConcordanceHighlight(activeContents);
      return;
    }

    // 5. Cross-chapter jump: navigate and let render/pagination hooks apply the highlight + exact page jump
    if (row && row.chapterHref && renditionRef.current) {
      const dispPromise = renditionRef.current.display(`${row.chapterHref}#${navTargetId}`);
      Promise.resolve(dispPromise)
        .then(() => {
          setTimeout(() => {
            if (pendingConcordanceHighlightRef.current) {
              const latestContents = renditionRef.current?.getContents?.()?.[0] || activeContents;
              applyPendingConcordanceHighlight(latestContents);
            }
          }, 220);
        })
        .catch(() => {});
    }
  };

  const handleReturnToConcordanceOrigin = async () => {
    const origin = concordanceReturnLoc;
    if (!origin) return;
    setConcordanceReturnLoc(null);
    pendingConcordanceHighlightRef.current = null;

    const curDoc = activeContents?.document;
    if (curDoc) {
      curDoc.querySelectorAll('.concordance-jump-highlight').forEach((el) => {
        el.classList.remove('concordance-jump-highlight');
      });
    }

    const curHref = activeContents?.spineItem?.href || lastActiveHrefRef.current || '';
    const normHref = (h) => String(h || '').replace(/^(\.\/|\/)+/, '').split('#')[0];
    const isSameChapter = Boolean(origin.href && curHref && normHref(origin.href) === normHref(curHref));
    const isScrolled = readerSettingsRef.current?.readingMode === 'scrolled';

    if (isSameChapter) {
      if (!isScrolled && typeof goToDiscretePageRef.current === 'function' && typeof origin.pageIndex === 'number') {
        goToDiscretePageRef.current(origin.pageIndex);
        return;
      }
      if (isScrolled && curDoc) {
        const win = curDoc.defaultView;
        if (win && typeof win.scrollTo === 'function') {
          win.scrollTo({ top: origin.scrollTop || 0, behavior: 'smooth' });
        } else {
          if (curDoc.documentElement) curDoc.documentElement.scrollTop = origin.scrollTop || 0;
          if (curDoc.body) curDoc.body.scrollTop = origin.scrollTop || 0;
        }
        return;
      }
    }

    if (!renditionRef.current) return;
    if (!isScrolled && typeof origin.pageIndex === 'number') {
      initialPageIndexRef.current = origin.pageIndex;
    }
    if (isScrolled && typeof origin.scrollTop === 'number') {
      pendingReturnScrollTopRef.current = origin.scrollTop;
    }

    const navDest = (!isScrolled && origin.href) ? origin.href : (origin.cfi || origin.href);
    if (!navDest) return;
    try {
      await renditionRef.current.display(navDest);
      if (isScrolled && pendingReturnScrollTopRef.current !== null) {
        const targetScroll = pendingReturnScrollTopRef.current;
        pendingReturnScrollTopRef.current = null;
        setTimeout(() => {
          const latestContents = renditionRef.current?.getContents?.()?.[0];
          const d = latestContents?.document;
          const w = d?.defaultView;
          if (w && typeof w.scrollTo === 'function') {
            w.scrollTo(0, targetScroll);
          } else if (d) {
            if (d.documentElement) d.documentElement.scrollTop = targetScroll;
            if (d.body) d.body.scrollTop = targetScroll;
          }
        }, 160);
      }
    } catch (err) {
      console.warn('Return to original location error:', err);
      if (origin.href && navDest !== origin.href) {
        renditionRef.current.display(origin.href).catch(() => {});
      }
    }
  };

  const scanMesoContextForDomain = (target) => {
    const t0 = performance.now();
    const parentSpan = target.closest('span.src') || target.closest('span.trans');
    if (!parentSpan) return { domain: 'general', sentenceText: target.textContent };

    const searchSentence = (span) => {
      if (!span) return null;
      const wElements = span.querySelectorAll('w');
      for (const el of wElements) {
        const word = el.textContent.toLowerCase().replace(/[.,\/#!$%\^&\*;:{}=\-_`~()]/g, "").trim();
        if (domainIndexRef.current.has(word)) {
          return domainIndexRef.current.get(word);
        }
      }
      return null;
    };

    // 1. Check current sentence
    let domain = searchSentence(parentSpan);
    
    // 2. Check previous sentence sibling
    if (!domain && parentSpan.previousElementSibling) {
      domain = searchSentence(parentSpan.previousElementSibling);
    }
    
    // 3. Check next sentence sibling
    if (!domain && parentSpan.nextElementSibling) {
      domain = searchSentence(parentSpan.nextElementSibling);
    }

    const t1 = performance.now();
    console.log(`[Systems Engine] scanMesoContextForDomain took ${(t1 - t0).toFixed(3)}ms. Domain:`, domain);
    
    return {
      domain: domain || 'general',
      sentenceText: parentSpan.textContent
    };
  };


  const fetchMachineTranslation = async (trans) => {
    if (!trans || !trans.sourceText) {
      setDebugMsg("Translation Error: No source text");
      return;
    }
    if (trans.machineHtml) return;

    const apiKey = (readerSettingsRef.current?.openrouterApiKey || readerSettings.openrouterApiKey || '').trim();
    if (!hasAiAccess(apiKey)) {
      setAiCreditModalMode('signin');
      setFloatingTranslation(prev => ({
        ...prev,
        machineHtml: "Please sign in to use AI Translation (includes $0.02 free AI Credit)."
      }));
      setDebugMsg("Sign in required for AI Translation");
      return;
    }

    const activeModel = readerSettingsRef.current?.translationModel || readerSettings.translationModel || 'google/gemini-2.5-flash-lite';
    const modelObj = TRANSLATION_MODELS.find(m => m.id === activeModel) || TRANSLATION_MODELS[0];

    try {
      let srcLang = (trans.sourceLang || bookLanguageRef.current || 'de').toLowerCase();
      let tgtLang = (trans.targetLang || targetLanguageRef.current || 'en').toLowerCase();
      
      const srcLangName = languageNames[srcLang] || srcLang;
      const tgtLangName = languageNames[tgtLang] || tgtLang;

      console.log(`[Machine Translation Request] Model: ${activeModel}, Text: "${trans.sourceText}", ${srcLang} -> ${tgtLang}`);
      setDebugMsg(`Translating with ${modelObj.short}...`);

      const hasHighlightTag = /<hl>[\s\S]*?<\/hl>/i.test(trans.sourceText);
      const prompt = hasHighlightTag
        ? `Translate the following ${srcLangName} sentence into natural ${tgtLangName}. The source contains a target word wrapped in <hl>...</hl>. Wrap ONLY the corresponding translated word or short equivalent phrase in <hl>...</hl> tags in your ${tgtLangName} translation (e.g., "I saw the <hl>dog</hl>." -> "J'ai vu le <hl>chien</hl>."). Output ONLY the translated sentence with <hl>...</hl>. Do NOT include quotes, markdown, or any other tags or explanations:\n\n${trans.sourceText}`
        : `Translate the following ${srcLangName} text into ${tgtLangName}. Output ONLY the direct translation text. Do NOT include markdown code blocks, quotes, tags, or extra explanations:\n\n${trans.sourceText}`;

      const response = await sendAiChatCompletion(
        buildAiChatBody([{ role: "user", content: prompt }]),
        apiKey
      );

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP error ${response.status}`);
      }

      const data = await response.json();
      let resultText = data.choices?.[0]?.message?.content || "";
      
      // Clean potential markdown blocks or think tags
      resultText = resultText.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/i, '').trim();
      if (resultText.startsWith('"') && resultText.endsWith('"')) {
        resultText = resultText.slice(1, -1);
      }

      if (resultText) {
        const escapeHtml = (str) =>
          String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        const hlTokens = [];
        const withPlaceholders = resultText.replace(/<hl>([\s\S]*?)<\/hl>/gi, (_, inner) => {
          const idx = hlTokens.length;
          hlTokens.push(inner);
          return `@@BE_HL_${idx}@@`;
        });
        let safeHtml = escapeHtml(withPlaceholders);
        hlTokens.forEach((inner, idx) => {
          safeHtml = safeHtml.replace(
            `@@BE_HL_${idx}@@`,
            `<span class="highlight-active">${escapeHtml(inner)}</span>`
          );
        });
        setFloatingTranslation(prev => ({ ...prev, machineHtml: safeHtml, machineModelName: modelObj.short }));
        setDebugMsg(`Translation Success (${modelObj.short})`);
      } else {
        setDebugMsg("Translation Error: Empty response from model");
      }
    } catch (e) {
      handleAiAccessError(e);
      console.error("[Machine Translation Error]", e);
      const isFetchErr = e.message?.includes('Failed to fetch') || e.message?.includes('NetworkError');
      const msg = isFetchErr
        ? "Network Error: Could not reach OpenRouter. Check Wi-Fi & Device Date/Time."
        : `Translation Error: ${e.message}`;
      setFloatingTranslation(prev => ({ ...prev, machineHtml: msg }));
      setDebugMsg(msg);
    }
  };

  const languageNames = {
    de: 'German',
    fr: 'French',
    ar: 'Arabic',
    en: 'English'
  };

  const getCacheKey = (word, sourceLang, type) => {
    return `bli_cache_${sourceLang.toLowerCase()}_${word.toLowerCase().trim()}_${type}`;
  };

  const getCachedItem = (word, sourceLang, type) => {
    try {
      return localStorage.getItem(getCacheKey(word, sourceLang, type));
    } catch (e) {
      return null;
    }
  };

  const setCachedItem = (word, sourceLang, type, value) => {
    try {
      localStorage.setItem(getCacheKey(word, sourceLang, type), value);
    } catch (e) {
      // Silent catch for localStorage quota limits
    }
  };

  const makeExplanationPrompt = (word, context, sourceLang) => {
    const srcLangCode = (sourceLang || bookLanguageRef.current || 'de').toLowerCase();
    const langName = languageNames[srcLangCode] || (srcLangCode === 'ar' ? 'Arabic' : srcLangCode === 'fr' ? 'French' : srcLangCode === 'es' ? 'Spanish' : srcLangCode === 'de' ? 'German' : 'German');
    return `Explain the meaning of the word "${word}" in the following context: "${context}".
The explanation must be:
1. Written STRICTLY and ENTIRELY in ${langName} (${srcLangCode}). Do NOT write in English unless the source language itself is English.
2. Extremely brief, simple, and direct (under 15 words total max). Keep it punchy!
3. Focus solely on the meaning in context.
4. Do NOT include any grammatical analysis, parts of speech, declensions, tips, or introductory text. Output ONLY the simple ${langName} explanation.`;
  };

  const fetchL2Explanation = async (word, context, targetLang, domain) => {
    const apiKey = (readerSettingsRef.current?.openrouterApiKey || readerSettings.openrouterApiKey || '').trim();
    if (!hasAiAccess(apiKey)) {
      setAiCreditModalMode('signin');
      return "Please sign in to use AI tools (includes $0.02 free AI Credit).";
    }
    
    const srcLang = bookLanguageRef.current || 'de';
    // Check Persistent Cache
    const cached = getCachedItem(word, srcLang, 'l2');
    if (cached) {
      console.log(`[Systems Engine] L2 Explanation Cache Hit for "${word}":`, cached);
      return cached;
    }

    const prompt = makeExplanationPrompt(word, context, srcLang);
    console.log(`[Gemini Monolingual Explanation Request] Word: "${word}", SourceLang: "${srcLang}", Prompt:`, prompt);
    
    try {
      const response = await sendAiChatCompletion(buildAiChatBody([{ role: "user", content: prompt }]), apiKey);
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      const result = data.choices?.[0]?.message?.content || "No explanation generated.";
      console.log(`[Gemini Explanation Response] Word: "${word}", Result: "${result}"`);
      
      // Store in Cache if valid
      if (result && !result.startsWith("Failed to fetch") && !result.startsWith("Network Error")) {
        setCachedItem(word, targetLang, 'l2', result);
      }
      return result;
    } catch (err) {
      console.error("[Systems Engine] OpenRouter fetchL2Explanation error:", err);
      const isFetchErr = err.message?.includes('Failed to fetch') || err.message?.includes('NetworkError');
      return isFetchErr
        ? "Network Error: Could not reach OpenRouter. Check Wi-Fi & Device Date/Time."
        : `Failed to fetch explanation: ${err.message}`;
    }
  };

  const makeDictFullExplanationPrompt = (word, context, sourceLang, targetLang) => {
    const srcCode = (sourceLang || 'en').toLowerCase();
    const trgCode = (targetLang || 'en').toLowerCase();
    const srcLangName = languageNames[srcCode] || 'English';
    const trgLangName = languageNames[trgCode] || 'English';
    if (srcCode === trgCode) {
      return `Generate a clear, concise ${srcLangName} dictionary definition for the word "${word}" as used in this context sentence: "${context}".
Structure the output in clean, readable HTML:
1. Give a crisp, direct definition in context (part of speech + plain-language meaning).
2. Briefly explain any nuance, connotation, or archaic/literary usage if relevant.
3. Include one brief, practical example sentence in ${srcLangName}.
Write everything in ${srcLangName}. Do NOT use markdown code blocks or wrapper backticks. Output pure HTML with minimal styling and no introductory fluff.`;
    }
    return `Generate a detailed bilingual dictionary explanation for the ${srcLangName} word "${word}" in the translation language (${trgLangName}).
Context sentence: "${context}".
Structure the output in clean, readable HTML:
1. Define the word in context clearly, providing direct ${trgLangName} translations.
2. Explain any figurative meaning, nuances, or idiomatic usage in this context. Keep descriptions brief and dense.
3. Include a very brief, practical example sentence with its translation.
All descriptions, definitions, and explanations must be written entirely in ${trgLangName}.
Do NOT use markdown code blocks or wrapper backticks. Just output pure HTML. Keep styling minimal. Avoid introductory/explanatory fluff to speed up response generation.`;
  };

  const fetchDictFullExplanation = async (dict) => {
    const apiKey = (readerSettingsRef.current?.openrouterApiKey || readerSettings.openrouterApiKey || '').trim();
    if (!hasAiAccess(apiKey)) {
      setAiCreditModalMode('signin');
      return "Please sign in to use AI Dictionary (includes $0.02 free AI Credit).";
    }
    
    // Check Persistent Cache
    const cacheLangKey = dict.isMonolingual ? `${dict.from}_mono` : dict.from;
    const cached = getCachedItem(dict.word, cacheLangKey, 'full');
    if (cached) {
      console.log(`[Systems Engine] Full Explanation Cache Hit for "${dict.word}"`);
      return cached;
    }

    const prompt = makeDictFullExplanationPrompt(dict.word, dict.sentenceText || '', dict.from, dict.to);
    try {
      const response = await sendAiChatCompletion(buildAiChatBody([{ role: "user", content: prompt }]), apiKey);
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      const result = data.choices?.[0]?.message?.content || "No explanation generated.";
      
      // Store in Cache if valid
      if (result && !result.startsWith("Failed to fetch") && !result.startsWith("Network Error")) {
        setCachedItem(dict.word, cacheLangKey, 'full', result);
      }
      return result;
    } catch (err) {
      handleAiAccessError(err);
      console.error("[Systems Engine] OpenRouter fetchDictFullExplanation error:", err);
      const isFetchErr = err.message?.includes('Failed to fetch') || err.message?.includes('NetworkError');
      return isFetchErr
        ? "Network Error: Could not connect to OpenRouter. Please check Wi-Fi & verify your device Date & Time."
        : `Failed to fetch explanation: ${err.message}`;
    }
  };

  const makeDictInflectionsPrompt = (word, sourceLang) => {
    const srcLangName = languageNames[sourceLang.toLowerCase()] || 'German';
    return `Compile a comprehensive grammar inflection or conjugation table for the ${srcLangName} word "${word}".
If it is a Verb: compile present, past (Präteritum/Imparfait), and perfect (Perfekt/Passé Composé) conjugation tables.
If it is a Noun or Adjective: compile the declension table (cases: Nominative, Accusative, Dative, Genitive; Singular and Plural).
Output the result as a complete, beautifully styled HTML table structure:
- Use a clean CSS table structure with headers (\`<th>\`) and rows (\`<td>\`).
- Keep tables compact and highly readable. Compile ONLY common relevant forms.
- Do NOT include markdown code block wrapper backticks. Just output pure HTML.`;
  };

  const fetchDictInflections = async (dict) => {
    const apiKey = (readerSettingsRef.current?.openrouterApiKey || readerSettings.openrouterApiKey || '').trim();
    if (!hasAiAccess(apiKey)) return null;
    
    // Check Persistent Cache
    const cached = getCachedItem(dict.word, dict.from, 'inflection');
    if (cached) {
      console.log(`[Systems Engine] Inflections Cache Hit for "${dict.word}"`);
      return cached;
    }

    const prompt = makeDictInflectionsPrompt(dict.word, dict.from);
    try {
      const response = await sendAiChatCompletion(buildAiChatBody([{ role: "user", content: prompt }]), apiKey);
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      const result = data.choices?.[0]?.message?.content || "No inflection table compiled.";
      
      // Store in Cache if valid
      if (result && !result.startsWith("Failed to compile") && !result.startsWith("Failed to fetch") && !result.startsWith("Network Error")) {
        setCachedItem(dict.word, dict.from, 'inflection', result);
      }
      return result;
    } catch (err) {
      handleAiAccessError(err);
      console.error("[Systems Engine] OpenRouter fetchDictInflections error:", err);
      return null;
    }
  };


  const handleExplainFetch = async (trans) => {
    if (!trans || trans.explainHtml || trans.isExplainLoading) return;
    setFloatingTranslation(prev => prev ? { ...prev, isExplainLoading: true } : null);
    const explanation = await fetchL2Explanation(trans.word, trans.sourceText, trans.targetLang || targetLanguageRef.current, trans.domain);
    setFloatingTranslation(prev => prev ? { ...prev, explainHtml: explanation, isExplainLoading: false } : null);
  };

  const handleCardSwipe = (diffX) => {
    if (!floatingTranslation || floatingTranslation.mode === 'footnote') return;
    const currentMode = floatingTranslation.mode;
    const isAlreadyAi = Boolean(isMachineTranslated || floatingTranslation.isAi);
    const order = getEffectiveTransOrder(readerSettingsRef.current?.transSlideOrder, isAlreadyAi);
    const currentIdx = order.indexOf(currentMode);
    if (currentIdx === -1) return;

    let nextIdx = currentIdx;
    if (diffX < -50 && currentIdx < order.length - 1) {
      // Swipe Left (drag left) -> advance right in configured order
      nextIdx = currentIdx + 1;
    } else if (diffX > 50 && currentIdx > 0) {
      // Swipe Right (drag right) -> move left in configured order
      nextIdx = currentIdx - 1;
    }

    const newMode = order[nextIdx];
    if (newMode !== currentMode) {
      if (newMode === 'explain') {
        handleExplainFetch(floatingTranslation);
      } else if (newMode === 'machine') {
        fetchMachineTranslation(floatingTranslation);
      }
      if (cardContentRef.current) {
        setLastCardHeight(cardContentRef.current.offsetHeight);
        setLastCardWidth(cardContentRef.current.offsetWidth);
      }
      setFloatingTranslation(prev => prev ? { ...prev, mode: newMode } : null);
    }
  };

  const isResizingRef = useRef(false);

  const startSidebarResize = (e) => {
    e.preventDefault();
    isResizingRef.current = true;
    setIsResizing(true);
    document.addEventListener('mousemove', handleSidebarResize);
    document.addEventListener('mouseup', stopSidebarResize);
    document.body.style.cursor = 'ew-resize';
    document.body.style.userSelect = 'none';
  };

  const handleSidebarResize = (e) => {
    if (!isResizingRef.current) return;
    const newWidth = window.innerWidth - e.clientX;
    const clampedWidth = Math.min(Math.max(280, newWidth), window.innerWidth * 0.45);
    setSidebarWidth(clampedWidth);
  };

  const stopSidebarResize = () => {
    isResizingRef.current = false;
    setIsResizing(false);
    document.removeEventListener('mousemove', handleSidebarResize);
    document.removeEventListener('mouseup', stopSidebarResize);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    
    if (renditionRef.current) {
      setTimeout(() => {
        renditionRef.current.resize();
      }, 50);
    }
  };


  const dictTouchStartX = useRef(0);
  const dictTouchStartTime = useRef(0);

  const [dictFollowUps, setDictFollowUps] = useState({ dict: [], concordance: [], localdict: [], explain: [], inflect: [] });
  const [dictFollowUpInput, setDictFollowUpInput] = useState('');
  const [isDictFollowUpLoading, setIsDictFollowUpLoading] = useState(false);
  const [isDictModelModalOpen, setIsDictModelModalOpen] = useState(false);
  const [isTtsModelModalOpen, setIsTtsModelModalOpen] = useState(false);
  const [showPersistentAudioNotice, setShowPersistentAudioNotice] = useState(false);
  const [isDictManagerOpen, setIsDictManagerOpen] = useState(false);
  const [dictManagerReason, setDictManagerReason] = useState(null); // null | 'first-open'
  const [hasDetectedBookLang, setHasDetectedBookLang] = useState(false);
  const hasDetectedBookLangRef = useRef(false);
  const dictPromptCheckedBookRef = useRef(null);
  const [audioCacheStats, setAudioCacheStats] = useState({ bookClips: 0, bookBytes: 0, totalClips: 0, totalBytes: 0 });
  const [localAudioFolder, setLocalAudioFolder] = useState({ supported: false, isNative: false, connected: false, needsReconnect: false, folderName: '' });
  const [isConnectingFolder, setIsConnectingFolder] = useState(false);
  const [localFolderError, setLocalFolderError] = useState('');
  const [beAuthState, setBeAuthState] = useState(() => getAuthState());

  const refreshLocalFolderStatus = async () => {
    try {
      const st = await getLocalAudioFolderStatus();
      setLocalAudioFolder(st);
      return st;
    } catch (_) {
      return { supported: false, isNative: false, connected: false, needsReconnect: false, folderName: '' };
    }
  };

  useEffect(() => {
    refreshLocalFolderStatus();
    const onFolderUpdated = () => refreshLocalFolderStatus();
    window.addEventListener('beAudioFolderUpdated', onFolderUpdated);
    return () => window.removeEventListener('beAudioFolderUpdated', onFolderUpdated);
  }, []);

  const refreshAudioCacheStats = async () => {
    try {
      const [bookStats, totalStats] = await Promise.all([
        getBookAudioStats(bookId),
        getTotalAudioCacheStats(),
      ]);
      setAudioCacheStats({
        bookClips: bookStats.clipCount,
        bookBytes: bookStats.totalBytes,
        totalClips: totalStats.clipCount,
        totalBytes: totalStats.totalBytes,
      });
    } catch (_) {}
  };

  useEffect(() => {
    const onCacheUpdated = () => {
      if (isSettingsOpen || isTtsModelModalOpen) {
        refreshAudioCacheStats();
      }
    };
    window.addEventListener('beAudioCacheUpdated', onCacheUpdated);
    return () => window.removeEventListener('beAudioCacheUpdated', onCacheUpdated);
  }, [bookId, isSettingsOpen, isTtsModelModalOpen]);

  useEffect(() => {
    if (isSettingsOpen || isTtsModelModalOpen) {
      refreshAudioCacheStats();
    }
  }, [isSettingsOpen, isTtsModelModalOpen]);

  // Task 2: Prompt user at most once per book to download a preferred bilingual offline dictionary
  useEffect(() => {
    if (!hasDetectedBookLang || !bookLanguage || !targetLanguage) return;
    // Task 5: Sample book preloads en-fr Wiktionary silently — never prompt the user
    if (isCurrentBookSample || bookMetaRef.current?.isSample) return;
    const normSrc = normalizeLangCode(bookLanguage);
    const normTgt = normalizeLangCode(targetLanguage);
    // Bilingual reader: never prompt for monolingual (e.g. fr->fr) dictionaries
    if (!normSrc || !normTgt || normSrc === normTgt) return;
    // Only check/prompt once per opened book
    if (dictPromptCheckedBookRef.current === bookId) return;
    dictPromptCheckedBookRef.current = bookId;

    let cancelled = false;
    (async () => {
      try {
        const installed = await getInstalledDictionaryForPair(normSrc, normTgt);
        if (cancelled) return;
        if (!installed && !hasPromptedForPair(normSrc, normTgt)) {
          setDictManagerReason('first-open');
          setIsDictManagerOpen(true);
        }
      } catch (_) {}
    })();
    return () => { cancelled = true; };
  }, [bookId, hasDetectedBookLang, bookLanguage, targetLanguage]);
  const [aiCreditInfo, setAiCreditInfo] = useState(() => getCachedAiCreditBalance());
  const [isSyncingAiCredit, setIsSyncingAiCredit] = useState(false);
  const [aiCreditModalMode, setAiCreditModalMode] = useState(null); // null | 'signin' | 'exhausted' | 'manage'
  const [aiCreditByokInput, setAiCreditByokInput] = useState('');
  const [aiCreditCheckoutState, setAiCreditCheckoutState] = useState({ loading: false, waiting: false, sessionId: null, url: null, error: '' });
  const aiCreditPollRef = useRef(null);

  const activeByokKey = (readerSettings?.openrouterApiKey || '').trim();

  const syncAiCreditBalance = async () => {
    const auth = getAuthState();
    if (!auth || !auth.isAuthenticated || !auth.token) {
      setAiCreditInfo(null);
      return null;
    }
    setIsSyncingAiCredit(true);
    try {
      const info = await fetchAiCreditBalance();
      if (info) setAiCreditInfo(info);
      return info;
    } catch (err) {
      console.warn('[AI Credit] Sync failed:', err);
      return null;
    } finally {
      setIsSyncingAiCredit(false);
    }
  };

  const handleAiAccessError = (err) => {
    if (!err) return false;
    if (err.code === 'AUTH_REQUIRED') {
      setAiCreditModalMode('signin');
      return true;
    }
    if (err.code === 'AI_CREDIT_EXHAUSTED') {
      setAiCreditInfo(prev => ({ ...(prev || {}), balance_usd: 0, exhausted: true }));
      setAiCreditModalMode('exhausted');
      return true;
    }
    return false;
  };

  useEffect(() => {
    const unsub = subscribeAuth((next) => {
      setBeAuthState(next);
      if (next && next.isAuthenticated) {
        syncAiCreditBalance();
      } else {
        setAiCreditInfo(null);
      }
    });
    const onCreditUpdated = (e) => {
      if (e?.detail && typeof e.detail.balance_usd === 'number') {
        setAiCreditInfo(e.detail);
      } else {
        syncAiCreditBalance();
      }
    };
    const onStorage = (e) => {
      if (e.key === 'be_ai_credit_paid_session' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed && parsed.sessionId) {
            verifyAiCreditCheckoutSession(parsed.sessionId).then((res) => {
              if (res && res.paid) {
                setAiCreditInfo(res);
                if (aiCreditPollRef.current) {
                  clearInterval(aiCreditPollRef.current);
                  aiCreditPollRef.current = null;
                }
                setAiCreditCheckoutState({ loading: false, waiting: false, sessionId: null, url: null, error: '' });
                setAiCreditModalMode(null);
              }
            }).catch(() => {});
          }
        } catch (_) {}
      }
    };
    window.addEventListener('beAiCreditUpdated', onCreditUpdated);
    window.addEventListener('storage', onStorage);
    if (getAuthState().isAuthenticated) {
      syncAiCreditBalance();
    }
    return () => {
      unsub();
      window.removeEventListener('beAiCreditUpdated', onCreditUpdated);
      window.removeEventListener('storage', onStorage);
      if (aiCreditPollRef.current) clearInterval(aiCreditPollRef.current);
    };
  }, []);

  const readClipboardTextSafe = async () => {
    try {
      if (typeof window !== 'undefined' && typeof window.AndroidNativeFileBridge?.getClipboardText === 'function') {
        const nativeText = String(window.AndroidNativeFileBridge.getClipboardText() || '').trim();
        if (nativeText) return nativeText;
      }
    } catch (_) {}
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        const webText = String((await navigator.clipboard.readText()) || '').trim();
        if (webText) return webText;
      }
    } catch (_) {}
    return '';
  };

  const handleStartAiCreditPurchase = async () => {
    setAiCreditCheckoutState(prev => ({ ...prev, loading: true, error: '' }));
    try {
      const data = await createAiCreditCheckoutSession();
      try { localStorage.setItem('be_ai_credit_active_session', data.sessionId); } catch (_) {}
      const popup = window.open(data.url, '_blank');
      if (!popup) {
        try { localStorage.removeItem('be_ai_credit_active_session'); } catch (_) {}
        window.location.href = data.url;
        return;
      }
      setAiCreditCheckoutState({ loading: false, waiting: true, sessionId: data.sessionId, url: data.url, error: '' });
      if (aiCreditPollRef.current) clearInterval(aiCreditPollRef.current);
      aiCreditPollRef.current = setInterval(async () => {
        try {
          const res = await verifyAiCreditCheckoutSession(data.sessionId);
          if (res && res.paid) {
            clearInterval(aiCreditPollRef.current);
            aiCreditPollRef.current = null;
            try { localStorage.removeItem('be_ai_credit_active_session'); } catch (_) {}
            setAiCreditInfo(res);
            setAiCreditCheckoutState({ loading: false, waiting: false, sessionId: null, url: null, error: '' });
            setAiCreditModalMode(null);
          }
        } catch (_) {}
      }, 2500);
    } catch (err) {
      setAiCreditCheckoutState(prev => ({ ...prev, loading: false, error: err?.message || 'Could not start Stripe Checkout.' }));
    }
  };

  const buildAiChatBody = (messages) => {
    const activeModelId = readerSettingsRef.current?.translationModel || readerSettings.translationModel || 'google/gemini-2.5-flash-lite';
    const reasoningOn = Boolean(readerSettingsRef.current?.aiReasoningEnabled);
    const modelMeta = TRANSLATION_MODELS.find(m => m.id === activeModelId);
    const payload = { model: activeModelId, messages };
    if (modelMeta?.supportsReasoning && !reasoningOn) {
      payload.reasoning = { enabled: false };
    }
    return payload;
  };
  const [animateDictSwipe, setAnimateDictSwipe] = useState(false);
  const dictSwipeAnimTimerRef = useRef(null);
  const dictFollowUpWordRef = useRef('');

  const triggerDictSwipeAnim = () => {
    if (dictSwipeAnimTimerRef.current) clearTimeout(dictSwipeAnimTimerRef.current);
    setAnimateDictSwipe(true);
    dictSwipeAnimTimerRef.current = setTimeout(() => setAnimateDictSwipe(false), 360);
  };

  useEffect(() => {
    const currentWord = dictionaryData?.word || '';
    if (currentWord !== dictFollowUpWordRef.current) {
      dictFollowUpWordRef.current = currentWord;
      setDictFollowUps({ dict: [], concordance: [], localdict: [], explain: [], inflect: [] });
      setDictFollowUpInput('');
      setIsDictFollowUpLoading(false);
    }
  }, [dictionaryData?.word]);

  const getLangName = (code = '') => {
    const key = String(code || '').toLowerCase().trim();
    return languageNames[key] || String(code || '').toUpperCase() || 'English';
  };

  const stripHtmlForContext = (html = '') => {
    return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2400);
  };

  const handleDictFollowUpSubmit = async (e, overrideDisplayQuestion = null, overrideBackendPrompt = null) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const question = (overrideDisplayQuestion !== null ? overrideDisplayQuestion : dictFollowUpInput).trim();
    const backendQuestion = (overrideBackendPrompt !== null ? overrideBackendPrompt : question).trim();
    if (!question || isDictFollowUpLoading || !dictionaryData) return;

    let apiKey = (readerSettingsRef.current?.openrouterApiKey || readerSettings.openrouterApiKey || '').trim();
    if (!hasAiAccess(apiKey)) {
      setAiCreditModalMode('signin');
      return;
    }

    const panelKey = showMobileConcordance ? 'concordance' : (dictPanelMode || 'dict');
    const prevThread = dictFollowUps[panelKey] || [];
    const entryId = Date.now();

    setDictFollowUpInput('');
    setIsDictFollowUpLoading(true);
    setDictFollowUps(prev => ({
      ...prev,
      [panelKey]: [...(prev[panelKey] || []), { id: entryId, question, answer: '', loading: true }]
    }));

    // Build context from the active panel's content
    let panelContext = '';
    if (panelKey === 'explain') {
      panelContext = `AI Context Explanation:\n${stripHtmlForContext(dictionaryData.fullExplanation)}`;
    } else if (panelKey === 'inflect') {
      panelContext = `Inflections & Conjugations Table:\n${stripHtmlForContext(dictionaryData.inflections)}`;
    } else if (panelKey === 'concordance') {
      const sampleOcc = (concordanceRows || []).slice(0, 6).map(r => `${r.before} [${r.word}] ${r.after}`).join(' | ');
      panelContext = `Book Concordance for lemma "${activeLemma}": ${sampleOcc}`;
    } else {
      const exText = (displayedExamples || []).slice(0, 4).map(ex => `${stripHtmlForContext(ex.source)} => ${stripHtmlForContext(ex.target)}`).join(' | ');
      panelContext = `Dictionary Definition: ${dictionaryData.word} -> ${translationStats.mostFrequent || dictionaryData.definition || ''}. Alternatives: ${(dictionaryData.alternatives || []).join(', ')}. Examples: ${exText}`;
    }

    const srcLangName = getLangName(dictionaryData.from || bookLanguage);
    const trgLangName = getLangName(dictionaryData.to || targetLanguage);
    const systemMsg = `You are a concise, helpful language tutor inside a bilingual ebook reader. The user is studying the ${srcLangName} word "${dictionaryData.word}" (translated into ${trgLangName}). Book sentence context: "${dictionaryData.sentenceText || ''}". Current panel content:\n${panelContext}\n\nAnswer the user's follow-up question clearly and concisely in ${trgLangName}. Output clean minimal HTML (use <p>, <b>, <ul>, <li> if helpful; do NOT wrap in markdown code fences).`;

    const messages = [{ role: 'system', content: systemMsg }];
    prevThread.forEach(item => {
      messages.push({ role: 'user', content: item.question });
      if (item.answer) messages.push({ role: 'assistant', content: stripHtmlForContext(item.answer) });
    });
    messages.push({ role: 'user', content: backendQuestion });

    try {
      const response = await sendAiChatCompletion(buildAiChatBody(messages), apiKey);
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP ${response.status}`);
      }
      const data = await response.json();
      let answer = (data.choices?.[0]?.message?.content || 'No response generated.').trim();
      answer = answer.replace(/^```html\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
      setDictFollowUps(prev => ({
        ...prev,
        [panelKey]: (prev[panelKey] || []).map(it => it.id === entryId ? { ...it, answer, loading: false } : it)
      }));
    } catch (err) {
      handleAiAccessError(err);
      const msg = err?.message || 'Could not reach AI service.';
      setDictFollowUps(prev => ({
        ...prev,
        [panelKey]: (prev[panelKey] || []).map(it => it.id === entryId ? { ...it, answer: `<p>Error: ${msg}</p>`, loading: false } : it)
      }));
    } finally {
      setIsDictFollowUpLoading(false);
      setTimeout(() => {
        const activeEl = document.querySelector(`.dict-slide-view.${panelKey}, .concordance-pane`);
        if (activeEl) activeEl.scrollTop = activeEl.scrollHeight;
      }, 60);
    }
  };

  const renderDictFollowUpThread = (panelKey) => {
    const thread = dictFollowUps[panelKey] || [];
    if (thread.length === 0) return null;
    return (
      <div className="dict-followup-thread">
        {thread.map((item) => (
          <div key={item.id} className="dict-followup-item">
            <div className="dict-followup-q">{item.question}</div>
            <div className="dict-followup-a">
              {item.loading ? (
                <span>Thinking...</span>
              ) : (
                <div dangerouslySetInnerHTML={{ __html: item.answer }} />
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const handleDictSwipeStart = (e) => {
    if (e.target && e.target.closest && e.target.closest('.dict-followup-bar, input, textarea, button')) return;
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    dictTouchStartX.current = clientX;
    dictTouchStartTime.current = Date.now();
  };

  const selectDictTab = (newMode) => {
    if (!newMode) return;
    setShowMobileConcordance(false);
    if (newMode !== dictPanelMode) {
      triggerDictSwipeAnim();
    }
    setDictPanelMode(newMode);
    if (newMode === 'dict') handleExamplesFetch();
    else if (newMode === 'explain') handleFullExplanationFetch();
    else if (newMode === 'inflect') handleInflectionsFetch();
  };

  const handleDictSwipeEnd = (e) => {
    if (e.target && e.target.closest && e.target.closest('.dict-followup-bar, input, textarea')) return;
    const clientX = e.changedTouches ? e.changedTouches[0].clientX : e.clientX;
    const diffX = clientX - dictTouchStartX.current;
    const diffTime = Date.now() - dictTouchStartTime.current;
    
    if (Math.abs(diffX) > 50 && diffTime < 400) {
      const order = normalizeSlideOrder(readerSettingsRef.current?.dictSlideOrder, DEFAULT_DICT_SLIDES);
      const currentIdx = order.indexOf(dictPanelMode);
      if (currentIdx === -1) return;

      let nextIdx = currentIdx;
      if (diffX < -50 && currentIdx < order.length - 1) {
        nextIdx = currentIdx + 1;
      } else if (diffX > 50 && currentIdx > 0) {
        nextIdx = currentIdx - 1;
      }

      const newMode = order[nextIdx];
      if (newMode !== dictPanelMode) {
        selectDictTab(newMode);
      }
    }
  };

  const handleFullExplanationFetch = async (overrideDict = null) => {
    let apiKey = (readerSettingsRef.current?.openrouterApiKey || '').trim();
    if (!hasAiAccess(apiKey)) {
      if (overrideDict) return;
      setAiCreditModalMode('signin');
      return;
    }
    setDictionaryData(prev => {
      const target = overrideDict || prev;
      if (target && !target.fullExplanation && !target.isFullExplanationLoading) {
        fetchDictFullExplanation(target).then(ex => {
          setDictionaryData(p => p ? { ...p, fullExplanation: ex, isFullExplanationLoading: false } : null);
        });
        return prev ? { ...prev, isFullExplanationLoading: true } : prev;
      }
      return prev;
    });
  };

  const handleInflectionsFetch = async (overrideDict = null) => {
    let apiKey = (readerSettingsRef.current?.openrouterApiKey || '').trim();
    if (!hasAiAccess(apiKey)) {
      if (overrideDict) return;
      setAiCreditModalMode('signin');
      return;
    }
    setDictionaryData(prev => {
      const target = overrideDict || prev;
      if (target && !target.inflections && !target.isInflectionsLoading) {
        fetchDictInflections(target).then(inf => {
          setDictionaryData(p => p ? { ...p, inflections: inf, isInflectionsLoading: false } : null);
        });
        return prev ? { ...prev, isInflectionsLoading: true } : prev;
      }
      return prev;
    });
  };




  const viewerRef = useRef(null);

  useEffect(() => {
    if (isMobile) return;
    const blockWheel = (e) => {
      // Allow wheel scrolling inside overlays, settings modal, TOC, dictionary, and sidebars
      if (e.target && e.target.closest('.settings-panel, .settings-content, .toc-panel, .toc-list, .dict-panel, .desktop-sidebar, .modal, .image-modal-content, [data-scrollable="true"]')) {
        return;
      }
      if (readerSettingsRef.current?.readingMode !== 'scrolled') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('wheel', blockWheel, { passive: false, capture: true });
    document.addEventListener('wheel', blockWheel, { passive: false, capture: true });
    return () => {
      window.removeEventListener('wheel', blockWheel, { capture: true });
      document.removeEventListener('wheel', blockWheel, { capture: true });
    };
  }, [isMobile]);
  const pinchStartDistRef = useRef(0);
  const baseFontSizeRef = useRef(100);
  const cardContentRef = useRef(null);
  const [lastCardHeight, setLastCardHeight] = useState(0);
  const [lastCardWidth, setLastCardWidth] = useState(0);
  const renditionRef = useRef(null);
  const bookRef = useRef(null);
  const sqlDbRef = useRef(null);
  const splitDbRef = useRef(null);
  const currentChapterDbRef = useRef(null);
  const initSqlJsRef = useRef(null);
  const bookDataRef = useRef(null);
  const currentFontSizeRef = useRef(100);
  const currentBilingualModeRef = useRef(false);
  const readerSettingsRef = useRef(readerSettings);
  const programmaticScrollRef = useRef(false);
  const handleWordRightClickRef = useRef(null);
  const lastLongPressTriggerTimeRef = useRef(0);

  // Sync refs with state for use in event listeners and hooks
  useEffect(() => {
    currentFontSizeRef.current = readerSettings.fontSize;
    currentBilingualModeRef.current = readerSettings.isBilingual;
    readerSettingsRef.current = readerSettings;
  }, [readerSettings]);

  // TTS State Variables
  const [chapterSentences, setChapterSentences] = useState([]);
  const [ttsState, setTtsState] = useState('idle'); // 'idle', 'playing', 'paused', 'buffering'
  const [ttsIndex, setTtsIndex] = useState(-1); // index of current spoken sentence
  const [ttsPlaybackRate, setTtsPlaybackRate] = useState(1.0); // speed dial setting
  const [isTtsSpeedOpen, setIsTtsSpeedOpen] = useState(false); // speed selector dropdown state
  const [hasAudiobook, setHasAudiobook] = useState(false);
  const [isAudiobookPlaying, setIsAudiobookPlaying] = useState(false);
  const [audiobookOffer, setAudiobookOffer] = useState(null); // DB lookup result: { found, has_audiobook, audiobook_link, audiobook_price }
  const [isAudiobookModalOpen, setIsAudiobookModalOpen] = useState(false);
  const [audiobookModalMode, setAudiobookModalMode] = useState('manual'); // 'available' | 'manual'
  const [bgAbAlign, setBgAbAlign] = useState({
    active: false,
    realPct: 0,
    displayPct: 0,
    text: '',
    error: '',
    doneNotice: false,
  });
  const bgAbAbortRef = useRef(null);
  const bgAbJobRef = useRef(null);
  const bgAbDoneTimerRef = useRef(null);

  const reloadAttachedAudiobook = async () => {
    stopTts();
    audiobookTrackUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    audiobookTrackUrlsRef.current.clear();
    audiobookActiveTrackRef.current = -1;
    const freshAb = await getBookAudiobook(bookId);
    if (freshAb) {
      audiobookRef.current = freshAb;
      setHasAudiobook(true);
    }
    try {
      const [bStats, tStats] = await Promise.all([
        getBookAudioStats(bookId),
        getTotalAudioCacheStats(),
      ]);
      setAudioCacheStats({
        bookClips: bStats.clipCount,
        bookBytes: bStats.totalBytes,
        totalClips: tStats.clipCount,
        totalBytes: tStats.totalBytes,
      });
    } catch (_) {}
  };

  // Gently advance displayPct between server updates so the percentage never looks stuck
  useEffect(() => {
    if (!bgAbAlign.active) return;
    const timer = setInterval(() => {
      setBgAbAlign((prev) => {
        if (!prev.active) return prev;
        const ceiling =
          prev.realPct < 30
            ? Math.min(29, prev.realPct + 4)
            : prev.realPct < 85
              ? 84
              : 99;
        if (prev.displayPct >= ceiling) return prev;
        return { ...prev, displayPct: prev.displayPct + 1 };
      });
    }, 3200);
    return () => clearInterval(timer);
  }, [bgAbAlign.active]);

  const cancelBackgroundAudiobookAlignment = () => {
    try {
      bgAbAbortRef.current?.abort();
    } catch (_) {}
    const job = bgAbJobRef.current || getActiveAudiobookJob(bookId);
    if (job?.jobId && job?.downloadToken) {
      cancelServerAudiobookJob(job.jobId, job.downloadToken).catch(() => {});
    }
    clearActiveAudiobookJob(bookId);
    bgAbAbortRef.current = null;
    bgAbJobRef.current = null;
    setBgAbAlign({ active: false, realPct: 0, displayPct: 0, text: '', error: '', doneNotice: false });
  };

  const handleBgProgress = (pct, text) => {
    const safePct = Math.max(1, Math.min(99, Math.round(Number(pct) || 0)));
    setBgAbAlign((prev) => ({
      ...prev,
      active: true,
      realPct: Math.max(prev.realPct, safePct),
      displayPct: Math.max(prev.displayPct, safePct),
      text: text || prev.text,
      error: '',
    }));
  };

  const handleBgSuccess = async () => {
    await reloadAttachedAudiobook();
    bgAbAbortRef.current = null;
    bgAbJobRef.current = null;
    setBgAbAlign({ active: false, realPct: 100, displayPct: 100, text: 'Audiobook ready!', error: '', doneNotice: true });
    if (bgAbDoneTimerRef.current) clearTimeout(bgAbDoneTimerRef.current);
    bgAbDoneTimerRef.current = setTimeout(() => {
      setBgAbAlign((prev) => (prev.doneNotice ? { ...prev, doneNotice: false } : prev));
    }, 4500);
  };

  const startBackgroundAudiobookAlignment = async ({ audioTracks, bookTitle }) => {
    if (bgAbAlign.active) return;
    const ctrl = new AbortController();
    bgAbAbortRef.current = ctrl;
    bgAbJobRef.current = null;
    setBgAbAlign({ active: true, realPct: 2, displayPct: 2, text: 'Starting audiobook alignment...', error: '', doneNotice: false });

    try {
      await alignAndInstallAudiobook({
        bookId,
        bookTitle: bookTitle || bookMetaRef.current?.title || 'Audiobook',
        epubData: bookDataRef.current?.file || null,
        audioTracks,
        language: bookLanguageRef.current || bookLanguage,
        signal: ctrl.signal,
        onJobStarted: (jobObj) => {
          bgAbJobRef.current = jobObj;
        },
        onProgress: handleBgProgress,
        onBalanceUpdate: (newBal) => {
          if (typeof newBal === 'number') {
            setAiCreditInfo((prev) => ({ ...(prev || {}), balance_usd: newBal }));
          }
        },
      });
      await handleBgSuccess();
    } catch (err) {
      bgAbAbortRef.current = null;
      bgAbJobRef.current = null;
      if (err?.code === 'CANCELLED' || err?.name === 'AbortError') {
        setBgAbAlign({ active: false, realPct: 0, displayPct: 0, text: '', error: '', doneNotice: false });
      } else {
        setBgAbAlign({
          active: false,
          realPct: 0,
          displayPct: 0,
          text: '',
          error: err?.message || 'Audiobook alignment failed.',
          doneNotice: false,
        });
      }
    }
  };

  const resumeBackgroundAudiobookJob = async (jobObj) => {
    if (bgAbAlign.active || !jobObj?.jobId || !jobObj?.downloadToken) return;
    const ctrl = new AbortController();
    bgAbAbortRef.current = ctrl;
    bgAbJobRef.current = jobObj;
    setBgAbAlign({ active: true, realPct: 32, displayPct: 32, text: 'Syncing audiobook in cloud...', error: '', doneNotice: false });

    try {
      await resumeServerAudiobookJob({
        bookId,
        jobId: jobObj.jobId,
        downloadToken: jobObj.downloadToken,
        signal: ctrl.signal,
        onProgress: handleBgProgress,
        onBalanceUpdate: (newBal) => {
          if (typeof newBal === 'number') {
            setAiCreditInfo((prev) => ({ ...(prev || {}), balance_usd: newBal }));
          }
        },
      });
      await handleBgSuccess();
    } catch (err) {
      bgAbAbortRef.current = null;
      bgAbJobRef.current = null;
      if (err?.code === 'CANCELLED' || err?.name === 'AbortError') {
        setBgAbAlign({ active: false, realPct: 0, displayPct: 0, text: '', error: '', doneNotice: false });
      } else {
        setBgAbAlign({
          active: false,
          realPct: 0,
          displayPct: 0,
          text: '',
          error: err?.message || 'Could not finish audiobook sync.',
          doneNotice: false,
        });
      }
    }
  };

  // Auto-resume any in-progress cloud audiobook alignment for this book right in the header pill
  useEffect(() => {
    if (!bookId) return;
    const pending = getActiveAudiobookJob(bookId);
    if (pending && !bgAbAbortRef.current) {
      resumeBackgroundAudiobookJob(pending);
    }
    return () => {
      if (bgAbDoneTimerRef.current) clearTimeout(bgAbDoneTimerRef.current);
    };
  }, [bookId]);

  // Standard HTML5 Audio Player + Synced Audiobook Engine
  const audioRef = useRef(null);
  const audioCacheRef = useRef(new Map()); // maps sentence ID -> Object URL string
  const audiobookRef = useRef(null); // loaded audiobook sync manifest for current book
  const audiobookTrackUrlsRef = useRef(new Map()); // maps trackId -> Object URL string
  const audiobookActiveTrackRef = useRef(-1);
  const audiobookModeActiveRef = useRef(false);
  const audiobookTimerRef = useRef(null);
  const audiobookAutoContinueRef = useRef(false);
  const activeTtsIndexRef = useRef(-1); // keeps active ref synced for the buffer loop
  const chapterSentencesRef = useRef([]); // synced ref for sentences
  const ttsStateRef = useRef('idle'); // synced ref for player state
  const fetchQueueRef = useRef(new Set()); // keeps track of sentences currently being requested
  const lastScrollTopRef = useRef(0);
  const lastScrollLeftRef = useRef(0);
  const sectionSentencesCacheRef = useRef(new Map()); // maps section href -> sentences array
  const lastActiveHrefRef = useRef(""); // stores the last relocated active section href
  const lastRelocatedCfiRef = useRef(""); // stores the last relocated CFI
  const [chapterPageInfo, setChapterPageInfo] = useState({ current: 1, total: 1 });
  const [chapterScrollPercent, setChapterScrollPercent] = useState(0);
  const initialPageIndexRef = useRef(null);
  const updateDiscretePageRef = useRef(null);

  // Sync references to preserve scope in hooks
  useEffect(() => {
    activeTtsIndexRef.current = ttsIndex;
  }, [ttsIndex]);

  useEffect(() => {
    chapterSentencesRef.current = chapterSentences;
  }, [chapterSentences]);

  useEffect(() => {
    ttsStateRef.current = ttsState;
  }, [ttsState]);

  // Load embedded synced audiobook manifest (if bundled in .be) whenever bookId changes
  useEffect(() => {
    let cancelled = false;
    audiobookRef.current = null;
    audiobookActiveTrackRef.current = -1;
    audiobookModeActiveRef.current = false;
    setHasAudiobook(false);
    setIsAudiobookPlaying(false);
    if (!bookId) return;
    getBookAudiobook(bookId).then((ab) => {
      if (!cancelled && ab) {
        audiobookRef.current = ab;
        setHasAudiobook(true);
        console.log(`[Audiobook] Loaded synced audiobook for book ${bookId}: ${ab.tracks?.length || 0} tracks, ${ab.sentenceCount} sentences.`);
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [bookId]);

  // Clean up audio sources on unmount
  useEffect(() => {
    return () => {
      if (audiobookTimerRef.current) {
        clearInterval(audiobookTimerRef.current);
        audiobookTimerRef.current = null;
      }
      stopTts();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
        audioRef.current = null;
      }
      audioCacheRef.current.forEach(url => URL.revokeObjectURL(url));
      audioCacheRef.current.clear();
      audiobookTrackUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
      audiobookTrackUrlsRef.current.clear();
    };
  }, []);

  // Update speed of currently playing audio source dynamically
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = ttsPlaybackRate;
      if ('preservesPitch' in audioRef.current) {
        audioRef.current.preservesPitch = true;
      } else if ('webkitPreservesPitch' in audioRef.current) {
        audioRef.current.webkitPreservesPitch = true;
      }
    }
  }, [ttsPlaybackRate]);

  // Trigger buffering window on active sentence update (TTS mode only — audiobook streams offline from local MP3 tracks)
  useEffect(() => {
    if (audiobookModeActiveRef.current) return;
    if (ttsState === 'idle' || ttsIndex === -1) return;
    bufferSentences(ttsIndex);
  }, [ttsIndex, ttsState, chapterSentences]);

  // Auto-continue synced audiobook seamlessly across EPUB chapter turns
  useEffect(() => {
    if (!audiobookAutoContinueRef.current || chapterSentences.length === 0) return;
    audiobookAutoContinueRef.current = false;
    const chHref = lastActiveHrefRef.current || currentChapterDbRef.current || '';
    const firstTiming = getAudiobookTimingForSentence(chapterSentences[0], chHref);
    if (firstTiming) {
      audiobookModeActiveRef.current = true;
      setIsAudiobookPlaying(true);
      setTtsState('playing');
      ttsStateRef.current = 'playing';
      playAudiobookAtIndex(0, true);
    } else {
      stopTts();
      setDebugMsg('Synced audiobook ended at this chapter.');
    }
  }, [chapterSentences]);

  // Converts 16-bit signed PCM (Int16) to a browser-playable WAV Blob
  const createWavBlob = (pcmArrayBuffer) => {
    const buffer = new ArrayBuffer(44 + pcmArrayBuffer.byteLength);
    const view = new DataView(buffer);
    
    // "RIFF" chunk descriptor
    view.setUint32(0, 0x52494646, false); // "RIFF" in ASCII
    view.setUint32(4, 36 + pcmArrayBuffer.byteLength, true); // chunk size
    view.setUint32(8, 0x57415645, false); // "WAVE" in ASCII
    
    // "fmt " sub-chunk
    view.setUint32(12, 0x666d7420, false); // "fmt " in ASCII
    view.setUint32(16, 16, true); // subchunk1size (16 for PCM fmt header)
    view.setUint16(20, 1, true); // Format (1 for PCM)
    view.setUint16(22, 1, true); // Channels (1 for Mono)
    view.setUint32(24, 24000, true); // Sample rate (24kHz)
    view.setUint32(28, 24000 * 1 * 2, true); // Byte rate (48000)
    view.setUint16(32, 1 * 2, true); // Block align (2)
    view.setUint16(34, 16, true); // Bits per sample (16)
    
    // "data" sub-chunk
    view.setUint32(36, 0x64617461, false); // "data" in ASCII
    view.setUint32(40, pcmArrayBuffer.byteLength, true); // chunk size
    
    // Copy PCM data
    const pcmView = new Uint8Array(pcmArrayBuffer);
    const wavView = new Uint8Array(buffer, 44);
    wavView.set(pcmView);
    
    return new Blob([buffer], { type: 'audio/wav' });
  };

  // --- Synced Audiobook Engine Helpers ---
  const getAudiobookTimingForSentence = (sentence, chapterHref = '') => {
    const ab = audiobookRef.current;
    if (!ab || !sentence || !sentence.id) return null;
    const key = buildAudioClipKey(chapterHref, sentence.id);
    return ab.sentences?.[key] || ab.bySentenceId?.[sentence.id] || null;
  };

  const stopAudiobookSyncLoop = () => {
    if (audiobookTimerRef.current) {
      clearInterval(audiobookTimerRef.current);
      audiobookTimerRef.current = null;
    }
  };

  const startAudiobookSyncLoop = () => {
    stopAudiobookSyncLoop();
    audiobookTimerRef.current = setInterval(() => {
      if (!audiobookModeActiveRef.current || ttsStateRef.current !== 'playing') return;
      const audio = audioRef.current;
      const sentences = chapterSentencesRef.current;
      if (!audio || audio.paused || !sentences || sentences.length === 0) return;

      const curTime = audio.currentTime || 0;
      const curTrack = audiobookActiveTrackRef.current;
      const curIdx = activeTtsIndexRef.current;
      const chHref = lastActiveHrefRef.current || currentChapterDbRef.current || '';
      const curSent = sentences[curIdx];
      const curTiming = curSent ? getAudiobookTimingForSentence(curSent, chHref) : null;

      // 1. Check if narration has naturally progressed into a subsequent sentence on the same track
      let bestIdx = curIdx;
      for (let j = Math.max(0, curIdx + 1); j < sentences.length; j++) {
        const tj = getAudiobookTimingForSentence(sentences[j], chHref);
        if (!tj) continue;
        if (tj.t !== curTrack) break;
        if (curTime >= tj.s - 0.08) {
          bestIdx = j;
        } else {
          break;
        }
      }

      if (bestIdx !== curIdx && bestIdx >= 0 && bestIdx < sentences.length) {
        activeTtsIndexRef.current = bestIdx;
        setTtsIndex(bestIdx);
        highlightActiveSentenceElement(sentences[bestIdx].id);
        return;
      }

      // 2. Check if we finished the current sentence and the NEXT sentence is on a different track
      if (curTiming && curTime >= curTiming.e + 0.05) {
        if (curIdx + 1 < sentences.length) {
          const nextTiming = getAudiobookTimingForSentence(sentences[curIdx + 1], chHref);
          if (nextTiming && nextTiming.t !== curTrack) {
            playAudiobookAtIndex(curIdx + 1, true);
            return;
          }
        } else if (curTime >= curTiming.e + 0.25) {
          // 3. Reached the end of the current EPUB chapter — advance seamlessly to the next chapter!
          stopAudiobookSyncLoop();
          if (renditionRef.current) {
            audiobookAutoContinueRef.current = true;
            audio.pause();
            renditionRef.current.next().catch(() => {
              audiobookAutoContinueRef.current = false;
              stopTts();
            });
          } else {
            stopTts();
          }
        }
      }
    }, 120);
  };

  const playAudiobookAtIndex = async (index, forceSeek = true) => {
    try {
      const sentences = chapterSentencesRef.current;
      if (!sentences || index < 0 || index >= sentences.length) return false;

      const chHref = lastActiveHrefRef.current || currentChapterDbRef.current || '';
      // If exact starting sentence isn't aligned (e.g. a silent separator), find next aligned sentence in chapter
      let targetIdx = index;
      let timing = getAudiobookTimingForSentence(sentences[targetIdx], chHref);
      if (!timing) {
        for (let k = targetIdx + 1; k < sentences.length; k++) {
          const cand = getAudiobookTimingForSentence(sentences[k], chHref);
          if (cand) {
            targetIdx = k;
            timing = cand;
            break;
          }
        }
      }
      if (!timing) return false;

      const sentence = sentences[targetIdx];
      audiobookModeActiveRef.current = true;
      setIsAudiobookPlaying(true);
      activeTtsIndexRef.current = targetIdx;
      setTtsIndex(targetIdx);
      highlightActiveSentenceElement(sentence.id);

      let trackUrl = audiobookTrackUrlsRef.current.get(timing.t);
      if (!trackUrl) {
        setTtsState('buffering');
        ttsStateRef.current = 'buffering';
        const blob = await getBookAudiobookTrackBlob(bookId, timing.t);
        if (!blob) {
          setDebugMsg('Audiobook track audio not found on device.');
          setTtsState('paused');
          ttsStateRef.current = 'paused';
          return false;
        }
        trackUrl = URL.createObjectURL(blob);
        audiobookTrackUrlsRef.current.set(timing.t, trackUrl);
      }

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      audio.onended = () => {
        if (!audiobookModeActiveRef.current || ttsStateRef.current !== 'playing') return;
        const curIdx = activeTtsIndexRef.current;
        const list = chapterSentencesRef.current;
        if (curIdx + 1 < list.length) {
          playAudiobookAtIndex(curIdx + 1, true);
        } else if (renditionRef.current) {
          audiobookAutoContinueRef.current = true;
          renditionRef.current.next().catch(() => {
            audiobookAutoContinueRef.current = false;
            stopTts();
          });
        } else {
          stopTts();
        }
      };

      const needsTrackSwap = audiobookActiveTrackRef.current !== timing.t || audio.src !== trackUrl;
      if (needsTrackSwap) {
        audio.src = trackUrl;
        audiobookActiveTrackRef.current = timing.t;
        await new Promise((resolve) => {
          if (audio.readyState >= 1) {
            resolve();
            return;
          }
          const done = () => {
            audio.removeEventListener('loadedmetadata', done);
            audio.removeEventListener('error', done);
            resolve();
          };
          audio.addEventListener('loadedmetadata', done);
          audio.addEventListener('error', done);
        });
      }

      const targetSec = Math.max(0, Number(timing.s) || 0);
      if (needsTrackSwap || forceSeek || Math.abs((audio.currentTime || 0) - targetSec) > 0.8) {
        try {
          audio.currentTime = targetSec;
        } catch (_) {}
      }

      audio.playbackRate = ttsPlaybackRate;
      if ('preservesPitch' in audio) audio.preservesPitch = true;
      else if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = true;

      await audio.play();
      setTtsState('playing');
      ttsStateRef.current = 'playing';
      startAudiobookSyncLoop();
      return true;
    } catch (err) {
      console.error('[Audiobook] Playback error:', err);
      setTtsState('paused');
      ttsStateRef.current = 'paused';
      setDebugMsg(err?.name === 'NotAllowedError' ? 'Click Play to enable browser audio.' : `Audiobook Error: ${err?.message || 'Playback failed'}`);
      return false;
    }
  };

  // Plays the active sentence index
  const playActiveSentenceAudio = () => {
    try {
      const currentIndex = activeTtsIndexRef.current;
      if (currentIndex === -1 || currentIndex >= chapterSentencesRef.current.length) return;

      const sentence = chapterSentencesRef.current[currentIndex];
      if (!sentence) return;

      highlightActiveSentenceElement(sentence.id);

      const cachedUrl = audioCacheRef.current.get(sentence.id);
      if (cachedUrl) {
        if (!audioRef.current) {
          audioRef.current = new Audio();
          audioRef.current.onended = () => {
            if (ttsStateRef.current === 'playing') {
              playNextSentence();
            }
          };
        }
        
        const audio = audioRef.current;
        
        if (audio.src !== cachedUrl) {
          audio.src = cachedUrl;
        }
        
        audio.playbackRate = ttsPlaybackRate;
        if ('preservesPitch' in audio) {
          audio.preservesPitch = true;
        } else if ('webkitPreservesPitch' in audio) {
          audio.webkitPreservesPitch = true;
        }
        
        if (ttsStateRef.current === 'playing' || ttsStateRef.current === 'buffering') {
          audio.play().then(() => {
            setTtsState('playing');
            ttsStateRef.current = 'playing';
          }).catch(err => {
            console.error("HTML5 Audio play failed:", err);
            if (err.name === 'NotAllowedError') {
              setTtsState('paused');
              ttsStateRef.current = 'paused';
              setDebugMsg("Click Play to enable browser audio.");
            }
          });
        }
      } else {
        setTtsState('buffering');
        ttsStateRef.current = 'buffering';
        console.log("Waiting/buffering sentence audio for index:", currentIndex);
      }
    } catch (e) {
      console.error("Failed to play active sentence audio:", e);
      setTtsState('paused');
      ttsStateRef.current = 'paused';
      setDebugMsg(`Playback Error: ${e.message}`);
    }
  };

  const updateTtsIndex = (newIndex) => {
    activeTtsIndexRef.current = newIndex;
    setTtsIndex(newIndex);
  };

  useEffect(() => {
    if (audiobookModeActiveRef.current) return;
    if (ttsIndex !== -1 && ttsState !== 'idle') {
      playActiveSentenceAudio();
    }
  }, [ttsIndex]);

  // Moves queue to the next sentence
  const playNextSentence = () => {
    const nextIndex = activeTtsIndexRef.current + 1;
    if (nextIndex < chapterSentencesRef.current.length) {
      updateTtsIndex(nextIndex);
    } else {
      stopTts();
      setDebugMsg("Chapter reading finished.");
    }
  };

  // Halts playback and clears highlights
  const stopTts = () => {
    stopAudiobookSyncLoop();
    audiobookAutoContinueRef.current = false;
    audiobookModeActiveRef.current = false;
    audiobookActiveTrackRef.current = -1;
    setIsAudiobookPlaying(false);
    setTtsState('idle');
    ttsStateRef.current = 'idle';
    updateTtsIndex(-1);
    
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = "";
      } catch (e) {}
    }

    try {
      const contentsList = renditionRef.current?.getContents() || [];
      contentsList.forEach(contents => {
        contents.document.querySelectorAll('.tts-sentence-active').forEach(el => {
          el.classList.remove('tts-sentence-active');
        });
      });
    } catch (e) {
      console.warn("Failed to clear tts highlights", e);
    }
  };

  // Background buffer worker
  const bufferSentences = async (currentIndex) => {
    if (chapterSentences.length === 0) return;
    const windowSize = 5;
    const maxIndex = Math.min(currentIndex + windowSize, chapterSentences.length - 1);

    for (let i = currentIndex; i <= maxIndex; i++) {
      const sentence = chapterSentences[i];
      if (!sentence) continue;

      if (audioCacheRef.current.has(sentence.id) || fetchQueueRef.current.has(sentence.id)) {
        continue;
      }
      fetchSentenceAudio(i);
    }
  };

  // Fetches a single sentence's TTS audio (persistent compressed MP3 cache first, then OpenRouter stream)
  const fetchSentenceAudio = async (index) => {
    const sentence = chapterSentencesRef.current[index];
    if (!sentence) return;

    const chapterHref = lastActiveHrefRef.current || currentChapterDbRef.current || '';
    const clipKey = buildAudioClipKey(chapterHref, sentence.id);

    fetchQueueRef.current.add(sentence.id);
    console.log("Background buffering sentence:", index, sentence.text);

    try {
      // 1. Check persistent IndexedDB MP3 cache first (instant, offline, $0 AI Credits)
      const cachedMp3Blob = await getCachedSentenceAudio(bookId, clipKey, sentence.id);
      if (cachedMp3Blob) {
        const cachedUrl = URL.createObjectURL(cachedMp3Blob);
        audioCacheRef.current.set(sentence.id, cachedUrl);
        console.log("Loaded cached MP3 audio for sentence:", index, clipKey);
        if (activeTtsIndexRef.current === index && (ttsStateRef.current === 'buffering' || ttsStateRef.current === 'playing')) {
          playActiveSentenceAudio();
        }
        return;
      }

      const apiKey = (readerSettingsRef.current?.openrouterApiKey || readerSettings.openrouterApiKey || '').trim();
      if (!hasAiAccess(apiKey)) {
        setAiCreditModalMode('signin');
        throw Object.assign(new Error("Please sign in to use AI Audio."), { code: 'AUTH_REQUIRED' });
      }

      const voiceMap = {
        en: 'alloy',
        de: 'alloy',
        fr: 'echo',
        es: 'fable',
        it: 'onyx',
        ar: 'nova'
      };
      const activeVoice = voiceMap[bookLanguage] || 'alloy';
      const activeTtsModel = readerSettingsRef.current?.ttsModel || readerSettings.ttsModel || 'openai/gpt-audio-mini';

      const response = await sendAiChatCompletion({
        model: activeTtsModel,
        modalities: ['text', 'audio'],
        audio: { voice: activeVoice, format: 'pcm16' },
        stream: true,
        messages: [
          {
            role: 'system',
            content: 'You are a strict, literal Text-To-Speech (TTS) synthesizer. Your ONLY job is to pronounce the input text out loud in its original language. Never ask for clarification. Never ask questions. Never respond in English unless the input text itself is in English. Even if the input is a single word, letter, or fragment, pronounce that word out loud immediately without any commentary, conversation, or explanation.'
          },
          { 
            role: 'user', 
            content: `Read this text aloud verbatim: "${sentence.text.replace(/"/g, "'")}"` 
          }
        ]
      }, apiKey);

      if (!response.ok) {
        const errJson = await response.json().catch(() => null);
        const errMsg = errJson?.error?.message || response.statusText || `HTTP ${response.status}`;
        throw new Error(`OpenRouter TTS failed (${response.status}): ${errMsg}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const audioChunks = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith('data: ') && !trimmed.includes('[DONE]')) {
            try {
              const json = JSON.parse(trimmed.slice(6));
              const audioData = json.choices?.[0]?.delta?.audio?.data;
              if (audioData) {
                const rawBinary = atob(audioData);
                const bytes = new Uint8Array(rawBinary.length);
                for (let i = 0; i < rawBinary.length; i++) {
                  bytes[i] = rawBinary.charCodeAt(i);
                }
                audioChunks.push(bytes);
              }
            } catch (e) {}
          }
        }
      }

      const totalLen = audioChunks.reduce((acc, chunk) => acc + chunk.length, 0);
      const combinedPcm = new Uint8Array(totalLen);
      let offset = 0;
      for (const chunk of audioChunks) {
        combinedPcm.set(chunk, offset);
        offset += chunk.length;
      }

      // Convert 16-bit PCM (Int16) to standard browser-playable WAV Blob URL for immediate playback
      const wavBlob = createWavBlob(combinedPcm.buffer);
      const wavUrl = URL.createObjectURL(wavBlob);

      audioCacheRef.current.set(sentence.id, wavUrl);
      console.log("Successfully buffered sentence:", index);

      if (activeTtsIndexRef.current === index && (ttsStateRef.current === 'buffering' || ttsStateRef.current === 'playing')) {
        playActiveSentenceAudio();
      }

      // 2. Compress PCM16 -> 48 kbps MP3 asynchronously in background and persist to IndexedDB
      if (combinedPcm.byteLength >= 64) {
        const pcmCopy = combinedPcm.buffer.slice(0);
        const persistBookId = bookId;
        const persistSentenceId = sentence.id;
        encodePcm16ToMp3Blob(pcmCopy, 24000, 48)
          .then((mp3Blob) => {
            if (mp3Blob && mp3Blob.size > 0) {
              return saveCachedSentenceAudio({
                bookId: persistBookId,
                clipKey,
                sentenceId: persistSentenceId,
                chapterHref,
                blob: mp3Blob,
                model: activeTtsModel,
                voice: activeVoice,
              });
            }
          })
          .catch((encErr) => {
            console.warn('[AudioCache] Background MP3 encode/save warning:', encErr);
          });
      }
    } catch (err) {
      console.error(`Error buffering sentence ${index}:`, err);
      if (err?.code === 'AI_CREDIT_EXHAUSTED') {
        setTtsState('paused');
        ttsStateRef.current = 'paused';
        setAiCreditInfo(prev => ({ ...(prev || {}), balance_usd: 0, exhausted: true }));
        setAiCreditModalMode('exhausted');
        setDebugMsg("AI Credit exhausted. Purchase more AI Credit or add your own OpenRouter key.");
      } else if (err?.code === 'AUTH_REQUIRED') {
        setTtsState('paused');
        ttsStateRef.current = 'paused';
        setAiCreditModalMode('signin');
        setDebugMsg("Please sign in to use AI Audio.");
      } else if (activeTtsIndexRef.current === index) {
        setTtsState('paused');
        ttsStateRef.current = 'paused';
        const isFetchError = err.message?.includes('Failed to fetch') || err.message?.includes('NetworkError');
        const displayErr = isFetchError 
          ? "TTS Network Error: Cannot reach AI audio service. Check Wi-Fi & Device Date/Time."
          : `TTS Error: ${err.message}`;
        setDebugMsg(displayErr);
      }
    } finally {
      fetchQueueRef.current.delete(sentence.id);
    }
  };

  // Centers active sentence and applies highlighted styling without causing parent window scroll / slider shifts
  const highlightActiveSentenceElement = (sentenceId) => {
    try {
      if (!sentenceId) return;

      const applyHighlightAndScroll = () => {
        const contentsList = renditionRef.current?.getContents() || [];
        contentsList.forEach(contents => {
          const doc = contents.document;
          const win = contents.window || doc.defaultView;

          doc.querySelectorAll('.tts-sentence-active, .sentence-active').forEach(el => {
            el.classList.remove('tts-sentence-active');
            el.classList.remove('sentence-active');
          });

          const activeEl = doc.getElementById(sentenceId);
          if (activeEl) {
            activeEl.classList.add('tts-sentence-active');
            activeEl.classList.add('sentence-active');

            const isScrolledNow = readerSettingsRef.current?.readingMode === 'scrolled';
            if (isScrolledNow) {
              try {
                const container = renditionRef.current?.manager?.container || viewerRef.current?.querySelector('.epub-container');
                const iframe = win?.frameElement;
                const iframeRect = iframe ? iframe.getBoundingClientRect() : { top: 0 };
                const elRect = activeEl.getBoundingClientRect();
                const viewerRect = viewerRef.current?.getBoundingClientRect?.();
                const audioBarEl = document.querySelector('.tts-control-bar');
                const visibleTop = (viewerRect ? viewerRect.top : 42) + 12;
                const visibleBottom = (audioBarEl ? audioBarEl.getBoundingClientRect().top : window.innerHeight - 64) - 24;
                const elScreenTop = elRect.top + iframeRect.top;
                const elScreenBottom = elRect.bottom + iframeRect.top;

                if (elScreenBottom > visibleBottom || elScreenTop < visibleTop) {
                  const desiredScreenTop = visibleTop + Math.max(24, Math.round((visibleBottom - visibleTop) * 0.22));
                  const deltaY = elScreenTop - desiredScreenTop;
                  if (container && container.scrollHeight > container.clientHeight + 5) {
                    const nextTop = Math.max(0, container.scrollTop + deltaY);
                    if (typeof container.scrollTo === 'function') {
                      container.scrollTo({ top: nextTop, behavior: 'smooth' });
                    } else {
                      container.scrollTop = nextTop;
                    }
                  } else if (win && typeof win.scrollTo === 'function') {
                    const currentScroll = win.pageYOffset || doc.documentElement.scrollTop || 0;
                    win.scrollTo({ top: Math.max(0, currentScroll + elRect.top - (win.innerHeight * 0.28)), behavior: 'smooth' });
                  }
                }
              } catch (err) {}
            } else if (typeof scrollToElementPageRef.current === 'function') {
              // Mobile / E-Ink discrete page-turn mode: flip directly to the page containing the spoken sentence
              try {
                scrollToElementPageRef.current(activeEl);
              } catch (err) {}
            }
          }
        });

        // Lock parent window scroll at 0 to prevent mobile address bar & bottom panel shifts
        if (window.scrollY !== 0) {
          window.scrollTo(0, 0);
        }
      };

      // Desktop EPUB.js paginated spread mode: only advance spread when activeEl has moved off-screen
      if (readerSettingsRef.current?.readingMode === 'paginated' && !scrollToElementPageRef.current && renditionRef.current) {
        let needsDisplayJump = false;
        try {
          const contentsList = renditionRef.current.getContents() || [];
          const viewerW = viewerRef.current?.clientWidth || window.innerWidth || 900;
          for (const c of contentsList) {
            const el = c?.document?.getElementById(sentenceId);
            if (el) {
              const r = el.getBoundingClientRect();
              if (r.right > viewerW - 8 || r.left < -4 || r.bottom > (viewerRef.current?.clientHeight || window.innerHeight) + 20) {
                needsDisplayJump = true;
              }
              break;
            }
          }
        } catch (_) {
          needsDisplayJump = true;
        }

        if (needsDisplayJump) {
          const currentHref = lastActiveHrefRef.current || '';
          const displayTarget = currentHref ? `${currentHref}#${sentenceId}` : `#${sentenceId}`;
          renditionRef.current.display(displayTarget).then(() => {
            applyHighlightAndScroll();
          }).catch(() => {
            applyHighlightAndScroll();
          });
        } else {
          applyHighlightAndScroll();
        }
      } else {
        applyHighlightAndScroll();
      }
    } catch (e) {
      console.warn("Failed to apply TTS highlights & scroll", e);
    }
  };

  // Playback Control Handlers
  const unlockMobileAudio = () => {
    if (!audioRef.current) {
      console.log("Unlocking mobile HTML5 Audio element...");
      const audio = new Audio();
      audioRef.current = audio;
      audio.onended = () => {
        if (ttsStateRef.current === 'playing') {
          playNextSentence();
        }
      };
      // Extremely short silent WAV data URL to initialize & unlock
      audio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAAA';
      audio.play().then(() => {
        audio.pause();
        console.log("Mobile HTML5 Audio successfully unlocked!");
      }).catch(err => {
        console.log("Mobile HTML5 Audio unlock bypass/fail:", err);
      });
    }
  };

  const findSentenceIndex = (targetId) => {
    if (!targetId || !chapterSentencesRef.current || chapterSentencesRef.current.length === 0) return -1;
    const cleanTarget = targetId.replace(/^(src_|trg_|s_|t_)/, '').split('w')[0];
    return chapterSentencesRef.current.findIndex(s => {
      if (s.id === targetId) return true;
      const cleanSentenceId = (s.id || '').replace(/^(src_|trg_|s_|t_)/, '').split('w')[0];
      return cleanSentenceId === cleanTarget || (s.id && s.id.includes(cleanTarget));
    });
  };

  const handleTtsPlayPause = async (skipPersistentNotice = false) => {
    if (ttsState === 'idle' || !chapterSentencesRef.current || chapterSentencesRef.current.length === 0) {
      try {
        const contentsList = renditionRef.current?.getContents() || [];
        for (const contents of contentsList) {
          const doc = contents?.document;
          if (!doc) continue;
          const spans = Array.from(doc.querySelectorAll('span.src'));
          const extracted = spans.map(s => ({
            id: s.id,
            text: s.textContent ? s.textContent.trim() : "",
            element: s
          })).filter(s => s.text.length > 0);
          if (extracted.length > 0) {
            setChapterSentences(extracted);
            chapterSentencesRef.current = extracted;
            break;
          }
        }
      } catch (e) {}
    }
    let sentencesList = chapterSentencesRef.current;

    if (!sentencesList || sentencesList.length === 0) {
      setDebugMsg("No text found to read in this chapter.");
      return;
    }

    const chHref = lastActiveHrefRef.current || currentChapterDbRef.current || '';
    const chapterHasAudiobook = Boolean(
      audiobookRef.current && sentencesList.some((s) => Boolean(getAudiobookTimingForSentence(s, chHref)))
    );

    // Only require AI account / persistent-audio folder prompt if we are NOT playing an offline embedded audiobook
    if (!chapterHasAudiobook && !audiobookModeActiveRef.current) {
      if (ttsState !== 'playing' && !hasAiAccess(readerSettingsRef.current?.openrouterApiKey || readerSettings.openrouterApiKey)) {
        setAiCreditModalMode('signin');
        return;
      }
      if (ttsState === 'idle' && !skipPersistentNotice) {
        if (supportsLocalAudioFolder()) {
          const fStatus = await refreshLocalFolderStatus();
          if (fStatus.needsReconnect) {
            setLocalFolderError('');
            setShowPersistentAudioNotice(true);
            return;
          }
          try {
            if (!fStatus.connected && localStorage.getItem('be_seen_local_folder_prompt') !== '1') {
              setLocalFolderError('');
              setShowPersistentAudioNotice(true);
              return;
            }
          } catch (_) {}
        } else {
          try {
            if (localStorage.getItem('be_seen_persistent_audio_notice') !== '1') {
              setShowPersistentAudioNotice(true);
              return;
            }
          } catch (_) {}
        }
      }
    }

    if (ttsState === 'playing') {
      stopAudiobookSyncLoop();
      setTtsState('paused');
      ttsStateRef.current = 'paused';
      if (audioRef.current) {
        audioRef.current.pause();
      }
    } else if (ttsState === 'paused') {
      unlockMobileAudio();
      setTtsState('playing');
      ttsStateRef.current = 'playing';
      if (audiobookModeActiveRef.current) {
        if (audioRef.current && audioRef.current.src) {
          audioRef.current.playbackRate = ttsPlaybackRate;
          audioRef.current.play().then(() => {
            startAudiobookSyncLoop();
          }).catch(() => {
            playAudiobookAtIndex(Math.max(0, activeTtsIndexRef.current), true);
          });
        } else {
          playAudiobookAtIndex(Math.max(0, activeTtsIndexRef.current), true);
        }
      } else if (audioRef.current) {
        audioRef.current.playbackRate = ttsPlaybackRate;
        audioRef.current.play().catch(e => {
          console.error("HTML5 Audio play failed:", e);
          playActiveSentenceAudio();
        });
      } else {
        playActiveSentenceAudio();
      }
    } else {
      unlockMobileAudio();
      let startIndex = 0;
      try {
        const contentsList = renditionRef.current?.getContents() || [];
        for (const contents of contentsList) {
          const doc = contents?.document;
          if (!doc) continue;
          const activeHighlight = doc.querySelector('.highlight-active, .sentence-active, .tts-sentence-active') || (selectedWordIdRef.current ? doc.getElementById(selectedWordIdRef.current) : null);
          if (activeHighlight) {
            const wordEl = activeHighlight.tagName === 'W' ? activeHighlight : activeHighlight.querySelector('w') || activeHighlight;
            const targetId = wordEl?.id || activeHighlight.id || selectedWordIdRef.current;
            const matchedIdx = findSentenceIndex(targetId);
            if (matchedIdx !== -1) {
              startIndex = matchedIdx;
              break;
            }
          }
        }
      } catch (e) {
        console.warn("Could not detect active highlight selection, defaulting to start", e);
      }

      if (chapterHasAudiobook) {
        console.log("[Audiobook] Starting synced narration from sentence index:", startIndex);
        const started = await playAudiobookAtIndex(startIndex, true);
        if (started) return;
      }

      audiobookModeActiveRef.current = false;
      setIsAudiobookPlaying(false);
      console.log("Starting TTS playback from index:", startIndex);
      setTtsState('playing');
      ttsStateRef.current = 'playing';
      updateTtsIndex(startIndex);
      playActiveSentenceAudio();
    }
  };

  const handleTtsPrev = () => {
    if (ttsIndex > 0) {
      const nextIdx = ttsIndex - 1;
      if (audiobookModeActiveRef.current) {
        playAudiobookAtIndex(nextIdx, true);
      } else {
        setTtsIndex(nextIdx);
      }
    }
  };

  const handleTtsNext = () => {
    if (ttsIndex < chapterSentences.length - 1) {
      const nextIdx = ttsIndex + 1;
      if (audiobookModeActiveRef.current) {
        playAudiobookAtIndex(nextIdx, true);
      } else {
        setTtsIndex(nextIdx);
      }
    }
  };

  // Handle Window Resize (ignore soft-keyboard height-only resizes so dialogs/inputs never close or flash)
  useEffect(() => {
    let resizeTimeout = null;
    let lastWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
    const handleResize = () => {
      const currentWidth = window.innerWidth;
      const widthChanged = Math.abs(currentWidth - lastWidth) > 20;
      const activeTag = document.activeElement?.tagName;
      const isInputFocused = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.activeElement?.isContentEditable;

      // Mobile/Android soft keyboard & address-bar transitions only change height; never dismiss dialogs or reflow the book
      if (!widthChanged || isInputFocused) {
        return;
      }
      lastWidth = currentWidth;
      setFloatingTranslation(null);

      if (resizeTimeout) clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        if (renditionRef.current) {
          const isMobile = window.innerWidth < 600;
          console.log(`[Systems Engine] Viewport resized. Width: ${window.innerWidth}. Mobile: ${isMobile}. Updating spread & reflowing...`);
          try {
            renditionRef.current.spread(isMobile ? 'none' : 'always');
            renditionRef.current.resize();
          } catch (e) {
            console.warn("[Systems Engine] Rendition update failed:", e);
          }
        }
      }, 150); // Debounce allows the browser layout bounds to fully settle
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (resizeTimeout) clearTimeout(resizeTimeout);
    };
  }, []);

  // Re-initialize if reading mode changes
  useEffect(() => {
    const rendition = renditionRef.current;
    if (bookRef.current && viewerRef.current && rendition) {
      // 1. Capture CFI for broad positioning
      const currentLocation = rendition.currentLocation();
      const loc = currentLocation?.start?.cfi;
      
      // 2. Capture specific element index for surgical precision
      let topIndex = null;
      try {
        const allContents = rendition.getContents() || [];
        const viewerRect = viewerRef.current?.getBoundingClientRect();
        if (!viewerRect) throw new Error("Viewer not ready");
        
        for (const contents of allContents) {
          if (!contents || !contents.document) continue;
          
          // Get the iframe element safely
          const iframe = contents.renderer?.iframe || contents.document?.defaultView?.frameElement;
          if (!iframe) continue;
          
          const rect = iframe.getBoundingClientRect();
          
          // Check if this section is visible in the viewer
          if (rect.bottom > viewerRect.top && rect.top < viewerRect.bottom) {
            const doc = contents.document;
            const win = contents.window;
            if (!doc || !win) continue;
            
            // Calculate where the viewer's top intersects the iframe's content
            const visibleY = Math.max(0, viewerRect.top - rect.top);
            
            // Scan down from the visible top
            for (let offset = 20; offset < 400; offset += 40) {
              const el = doc.elementFromPoint(win.innerWidth / 2, visibleY + offset);
              const idx = el?.closest('[data-elem-index]')?.getAttribute('data-elem-index');
              if (idx) {
                topIndex = idx;
                break;
              }
            }
          }
          if (topIndex) break;
        }
      } catch (e) { console.warn("Capture failed:", e.message); }
      
      // 3. Capture high-precision CFI for the target element
      let preciseCfi = loc;
      if (topIndex) {
        try {
          const allContents = rendition.getContents() || [];
          const targetContents = allContents.find(c => {
            try { return c && c.document && c.document.querySelector(`[data-elem-index="${topIndex}"]`); }
            catch(e) { return false; }
          });
          
          if (targetContents) {
            const targetEl = targetContents.document.querySelector(`[data-elem-index="${topIndex}"]`);
            preciseCfi = targetContents.cfiFromElement(targetEl);
          }
        } catch (e) { console.warn("Could not capture precise CFI", e); }
      }
      
      console.log("Switching mode. TopIndex:", topIndex, "PreciseCFI:", preciseCfi);
      setLoading(true);
      setDebugMsg(`Switching to ${readerSettings.readingMode}...`);
      
      // 4. Auto-Heal for Paginated Alignment
      if (readerSettings.readingMode === 'paginated' && topIndex) {
        if (!readerSettings.healedParagraphs.includes(topIndex)) {
          updateSetting('healedParagraphs', [...readerSettings.healedParagraphs, topIndex]);
        }
      }
      
      rendition.destroy();
      
      if (viewerRef.current) {
        viewerRef.current.innerHTML = '';
      }
      
      // v2.5: Re-init with captured CFI and reuse decrypted book
      setTimeout(() => {
        initEpub(null, true, preciseCfi, topIndex).catch(err => {
          console.error("Async init error:", err);
          setLoading(false);
          setError("Failed to re-initialize reader.");
        });
      }, 250);
    }
  }, [readerSettings.readingMode]);

  useEffect(() => {
    let isMounted = true;

    const loadBookDataAsync = async () => {
      try {
        hasDetectedBookLangRef.current = false;
        setHasDetectedBookLang(false);
        dictPromptCheckedBookRef.current = null;
        setLoading(true);
        const data = await getBookData(bookId);
        if (!isMounted) return;

        try {
          const bookMeta = await db.books.get(bookId);
          if (isMounted) {
            const hasMappings = !!data.mappingsDb;
            const isMachine = bookMeta ? (bookMeta.translationType === 'machine' && !hasMappings) : !hasMappings;
            setIsMachineTranslated(isMachine);
          }
        } catch (dbErr) {
          console.warn("Failed to load book metadata translationType:", dbErr);
        }

        if (!data || !data.file) {
          throw new Error("Book not found in storage.");
        }
        bookDataRef.current = data;
        setAudiobookOffer(null);

        if (data.mappingsDb) {
          let SQL = null;
          try {
            SQL = await initSqlJsAsm();
            console.log("✓ Successfully initialized SQLite engine with pure JS sql-asm!");
          } catch (asmErr) {
            console.warn("Pure JS sql-asm init failed, attempting WASM fallback...", asmErr);
            try {
              SQL = await initSqlJs({ locateFile: () => sqlWasmUrl });
            } catch (wasmErr) {
              console.error("Both SQLite engines failed:", wasmErr);
            }
          }

          if (SQL && isMounted) {
            initSqlJsRef.current = SQL;
            try {
              if (data.mappingsDb.isSplit) {
                splitDbRef.current = data.mappingsDb;
                console.log("Chapter-specific word mapping databases loaded (Split Mode)");
              } else {
                sqlDbRef.current = new SQL.Database(new Uint8Array(data.mappingsDb));
                console.log("Single word mapping database loaded");
              }
            } catch (dbLoadErr) {
              console.warn("Failed to instantiate SQLite database from buffer:", dbLoadErr);
              sqlDbRef.current = null;
            }
          }
        }

        if (data.license) {
          const sessionKey = sessionStorage.getItem('lcp_user_key');
          if (!sessionKey) {
            if (isMounted) {
              setIsAuthOpen(true);
              setLoading(false);
            }
            return;
          }
          await initEpub(sessionKey, isMounted);
        } else {
          await initEpub(null, isMounted);
        }
      } catch (err) {
        console.error(err);
        if (isMounted) {
          setError(err.message);
          setLoading(false);
        }
      }
    };

    loadBookDataAsync();

    return () => {
      isMounted = false;
      if (renditionRef.current) {
        try { renditionRef.current.destroy(); } catch (e) { }
      }
      if (bookRef.current) {
        try { bookRef.current.destroy(); } catch (e) { }
      }
      if (sqlDbRef.current) {
        try { sqlDbRef.current.close(); } catch (e) { }
      }
      splitDbRef.current = null;
      currentChapterDbRef.current = null;
      initSqlJsRef.current = null;
      bookWordsCacheRef.current = null;
      bookWordsCachePromiseRef.current = null;

      // Clean up viewer DOM manually just in case
      if (viewerRef.current) {
        viewerRef.current.innerHTML = '';
      }
    };
  }, [bookId]);

  const handleUnlock = async (userKeyHex) => {
    setIsAuthOpen(false);
    setLoading(true);
    try {
      await initEpub(userKeyHex, true);
    } catch (err) {
      console.error(err);
      setError("Decryption failed. Incorrect passphrase.");
      setLoading(false);
      setTimeout(() => setIsAuthOpen(true), 1500);
    }
  };

  const buildBookWordsCache = async (book) => {
    if (!book || bookWordsCacheRef.current) return;
    if (bookWordsCachePromiseRef.current) return bookWordsCachePromiseRef.current;

    const runPromise = (async () => {
      console.log("[Concordance Cache] Starting lazy book-wide word indexing...");
      try {
        await book.opened;
        const spineItems = book.spine.spineItems || [];
        const cache = [];

        for (let i = 0; i < spineItems.length; i++) {
          if (bookRef.current !== book) return; // User switched/closed book
          const item = spineItems[i];
          if (!item.href || (!item.href.endsWith('.xhtml') && !item.href.endsWith('.html'))) {
            continue;
          }
          try {
            const doc = await item.load(book.load.bind(book));
            if (doc) {
              const wElements = Array.from(doc.querySelectorAll('w'));
              const chapterWords = wElements.map((el) => ({
                id: el.id,
                text: el.textContent,
                lemma: el.getAttribute('data-l') || el.textContent.trim().toLowerCase(),
                pos: el.getAttribute('data-p') || '',
                chapterHref: item.href,
                chapterIndex: i
              }));
              cache.push({
                href: item.href,
                words: chapterWords
              });
            }
          } catch (itemErr) {
            console.warn(`[Concordance Cache] Failed to load spine item index ${i} (${item.href}):`, itemErr);
          }
          // Yield to UI thread between chapters so E-Ink / mobile touch stays responsive
          await new Promise((r) => setTimeout(r, 12));
        }

        if (bookRef.current !== book) return;
        bookWordsCacheRef.current = cache;
        console.log(`[Concordance Cache] Indexing complete. Loaded ${cache.length} chapters.`);
        setConcordanceCacheVersion((v) => v + 1);
      } catch (err) {
        console.error("[Concordance Cache] Failed to compile word cache:", err);
      } finally {
        if (bookWordsCachePromiseRef.current === runPromise) {
          bookWordsCachePromiseRef.current = null;
        }
      }
    })();

    bookWordsCachePromiseRef.current = runPromise;
    return runPromise;
  };

  const handleBackClick = () => {
    flushPendingSync();
    setLoading(false);
    if (renditionRef.current) {
      try { renditionRef.current.destroy(); } catch (e) {}
      renditionRef.current = null;
    }
    if (typeof onBack === 'function') {
      onBack();
    }
  };

  const initEpub = async (userKeyHex, isMounted, initialLocation = null, targetIndex = null) => {
    try {
      let book = bookRef.current;
      if (!book) {
        const { file, license } = bookDataRef.current;
        const provider = new ReaderProvider(file, license, userKeyHex);
        book = await provider.loadBook();
        if (!isMounted) return;
        bookRef.current = book;
      }
      // Note: buildBookWordsCache(book) is now deferred lazily until Concordance is used
      // so initial page rendering & E-Ink page turns are never blocked by full-book indexing.

      const isEink = typeof window !== 'undefined' && (
        /OBOOK|EINK|BOYUE|MEEBOOK|ONYX|NOOK|KINDLE/i.test(navigator.userAgent || '') ||
        window.AndroidNativeFileBridge !== undefined ||
        (window.screen && window.screen.colorDepth <= 16)
      );
      const isScrolledMode = readerSettingsRef.current?.readingMode === 'scrolled';
      const forceSingleDoc = isMobile || isEink;
      const flow = (isScrolledMode || forceSingleDoc) ? 'scrolled-doc' : 'paginated';
      const manager = 'default';
      const spreadMode = (!isScrolledMode && !forceSingleDoc && window.innerWidth >= 600) ? 'always' : 'none';

      if (!book || typeof book.renderTo !== 'function') {
        console.warn("Book instance not ready for renderTo");
        return;
      }

      const rendition = book.renderTo(viewerRef.current, {
        width: '100%',
        height: '100%',
        flow: flow,
        manager: manager,
        gap: 0,
        spread: spreadMode,
        minSpreadWidth: 600,
        allowScriptedContent: true
      });
      if (typeof rendition.spread === 'function') {
        rendition.spread(spreadMode, 600);
      }
      renditionRef.current = rendition;
      
      const updateActiveSentences = (activeHref) => {
        if (!activeHref) return;
        const normalizedActiveHref = normalizeHref(activeHref);
        const activeSentences = sectionSentencesCacheRef.current.get(normalizedActiveHref) || [];
        
        const currentIds = chapterSentencesRef.current.map(s => s.id);
        const activeIds = activeSentences.map(s => s.id);
        const isPlayingTts = ttsStateRef.current === 'playing' || ttsStateRef.current === 'buffering';
        
        if (!isPlayingTts && activeSentences.length > 0 && JSON.stringify(activeIds) !== JSON.stringify(currentIds)) {
          console.log("Updating active sentences for section:", normalizedActiveHref, activeSentences.length);
          setChapterSentences(activeSentences);
          if (!audiobookAutoContinueRef.current) {
            stopTts();
          }
          audioCacheRef.current.forEach(url => URL.revokeObjectURL(url));
          audioCacheRef.current.clear();
          fetchQueueRef.current.clear();
        }
      };

      rendition.on("relocated", (location) => {
        const cfi = location.start.cfi;
        if (cfi === lastRelocatedCfiRef.current) return;
        lastRelocatedCfiRef.current = cfi;

        lastActiveHrefRef.current = location.start.href;
        saveBookLocation(bookId, {
          cfi,
          href: location.start.href,
          pageIndex: 0
        }, { immediate: true });

        desktopSpreadIndexRef.current = 0;
        const resetIframe = viewerRef.current?.querySelector('iframe');
        if (resetIframe?.contentDocument?.body) {
          resetIframe.contentDocument.body.style.transform = 'none';
        }
        if (resetIframe?.contentDocument?.documentElement) {
          resetIframe.contentDocument.documentElement.scrollLeft = 0;
        }
        updateActiveSentences(location.start.href);
        updateActiveChapterTitle(location.start.href);
        if (readerSettingsRef.current?.readingMode === 'paginated' && location?.start?.displayed) {
          const dispPage = Number(location.start.displayed.page) || 1;
          const dispTotal = Number(location.start.displayed.total) || 1;
          if (!isMobile || dispTotal > 1) {
            setChapterPageInfo({ current: dispPage, total: dispTotal });
          }
        }
      });

      rendition.hooks.content.register((contents) => {
        try {
          const doc = contents.document;
          const frame = contents.window?.frameElement;

          // Prevent background flashes by syncing background color immediately
          const activeTheme = readerSettingsRef.current?.theme || 'light';
          const themeBg = activeTheme === 'dark' ? '#1c2026' : activeTheme === 'obsidian' ? '#000000' : activeTheme === 'sepia' ? '#f4ecd8' : '#ffffff';
          if (frame) frame.style.backgroundColor = themeBg;
          if (viewerRef.current) viewerRef.current.style.backgroundColor = themeBg;

          // Hide raw document during style setup to eliminate unstyled content flash
          const deferRevealForRetreat = isRetreatingToPrevChapterRef.current && readerSettingsRef.current?.readingMode === 'scrolled';
          if (doc && doc.documentElement) {
            doc.documentElement.style.visibility = 'hidden';
          }

          try {
            applyReaderStyles(contents, readerSettingsRef.current);
            setupClickListeners(contents);
            setupTouchListeners(contents);
            applyChineseConversionToDoc(contents.document, readerSettingsRef.current?.chineseVariant);
          } catch (setupErr) {
            console.error("Error setting up reader content:", setupErr);
            setDebugMsg(`Content Setup Err: ${setupErr.message}`);
          } finally {
            if (doc && doc.documentElement) {
              if (!deferRevealForRetreat) {
                requestAnimationFrame(() => {
                  if (doc && doc.documentElement) doc.documentElement.style.visibility = 'visible';
                });
                setTimeout(() => {
                  if (doc && doc.documentElement) doc.documentElement.style.visibility = 'visible';
                }, 60);
              } else {
                // Safety net so retreating chapter can never stay hidden
                setTimeout(() => {
                  if (doc && doc.documentElement) doc.documentElement.style.visibility = 'visible';
                }, 500);
              }
            }
          }

          // Extract chapter sentences for TTS
          const heading = doc.querySelector('h1, h2, h3, .chapter-title, .title');
          if (heading && heading.textContent.trim()) {
            const hText = heading.textContent.replace(/[\n\r\t]+/g, ' ').trim();
            if (hText.length > 0 && hText.length < 80) {
              setCurrentChapterTitle(prev => (!prev || prev === 'Chapter' ? hText : prev));
            }
          }

          const spans = Array.from(doc.querySelectorAll('span.src'));
          const sentences = spans.map(span => ({
            id: span.id,
            text: span.textContent ? span.textContent.trim() : "",
            element: span
          })).filter(s => s.text.length > 0);
          
          // Dynamic source/target language detection from loaded chapter spans (prefer explicit lang="..." attrs)
          // Once the book's bilingual pair is locked in, do not let unaligned/front-matter chapters overwrite it.
          if (!hasDetectedBookLangRef.current && sentences.length > 0) {
            const srcLangAttr = spans.map(s => s.getAttribute('lang')).find(Boolean);
            const sampleText = sentences.slice(0, 10).map(s => s.text).join(' ');
            const detectedSourceLang = srcLangAttr
              ? normalizeLangCode(srcLangAttr)
              : detectTextLanguage(sampleText);

            const transSpans = Array.from(doc.querySelectorAll('span.trans'));
            const transLangAttr = transSpans.map(s => s.getAttribute('lang')).find(Boolean);
            const transSentences = transSpans.map(span => span.textContent ? span.textContent.trim() : "").filter(t => t.length > 0);

            let detectedTargetLang = null;
            if (transLangAttr) {
              detectedTargetLang = normalizeLangCode(transLangAttr);
            } else if (transSentences.length > 0) {
              const transSampleText = transSentences.slice(0, 10).join(' ');
              detectedTargetLang = detectTextLanguage(transSampleText);
            }

            if (detectedSourceLang && detectedTargetLang && detectedSourceLang !== detectedTargetLang) {
              hasDetectedBookLangRef.current = true;
              setBookLanguage(detectedSourceLang);
              setTargetLanguage(detectedTargetLang);
              setHasDetectedBookLang(true);
              console.log(`[Language Engine] Detected source: ${detectedSourceLang}, target: ${detectedTargetLang} (attr: ${srcLangAttr || 'heuristic'} -> ${transLangAttr || 'heuristic'})`);
            }
          }
          
          const currentSectionHref = contents.spineItem?.href || "";
          const normalizedCurrentHref = normalizeHref(currentSectionHref);
          sectionSentencesCacheRef.current.set(normalizedCurrentHref, sentences);

          const activeHref = lastActiveHrefRef.current;
          const normalizedActiveHref = activeHref ? normalizeHref(activeHref) : "";
          const isActive = normalizedActiveHref === normalizedCurrentHref || (!normalizedActiveHref && sentences.length > 0);

          const isPlaying = ttsStateRef.current === 'playing' || ttsStateRef.current === 'buffering';
          if (isActive && sentences.length > 0 && !isPlaying) {
            console.log(`Newly registered active chapter matches. Extracted ${sentences.length} sentences:`, currentSectionHref);
            setChapterSentences(sentences);
            
            // Reset TTS state & caching (preserve continuous audiobook chapter transition)
            if (!audiobookAutoContinueRef.current) {
              stopTts();
            }
            audioCacheRef.current.forEach(url => URL.revokeObjectURL(url));
            audioCacheRef.current.clear();
            fetchQueueRef.current.clear();
          }
          
          // v6.2: Auto-dismiss translation on scroll (defend against mobile sub-pixel micro-scrolls)
          const dismissTrans = () => {
            if (programmaticScrollRef.current) return;

            const container = rendition.manager?.container;
            const currentTop = container ? container.scrollTop : 0;
            const currentLeft = contents.window.pageYOffset || contents.window.scrollY || 0;

            const diffY = Math.abs(currentTop - lastScrollTopRef.current);
            const diffX = Math.abs(currentLeft - lastScrollLeftRef.current);

            // Only dismiss if the scroll is intentional (> 15px)
            if (diffY > 15 || diffX > 15) {
              setFloatingTranslation(null);
            }
          };
          if (rendition.manager && rendition.manager.container) {
            rendition.manager.container.addEventListener('scroll', dismissTrans, { passive: true });
          }
          contents.window.addEventListener('scroll', dismissTrans, { passive: true });

          // Attach Continuous Chapter Appending on Bottom Scroll
          if (readerSettingsRef.current?.readingMode === 'scrolled') {
            let sectionIndex = contents.spineItem?.index ?? contents.section?.index;
            if (typeof sectionIndex !== 'number' && bookRef.current?.spine?.spineItems) {
              const href = contents.section?.href || contents.spineItem?.href || contents.url;
              if (href) {
                const norm = normalizeHref(href);
                const foundIdx = bookRef.current.spine.spineItems.findIndex(s => s.href && normalizeHref(s.href) === norm);
                if (foundIdx !== -1) sectionIndex = foundIdx;
              }
            }
            if (typeof sectionIndex !== 'number') sectionIndex = 0;
            
            // Sync lastAppendedIndexRef to active section index when loading fresh chapter
            lastAppendedIndexRef.current = sectionIndex;
            appendedSectionsRef.current.clear();
            appendedSectionsRef.current.add(sectionIndex);

            // Set initial iframe height matching full doc scroll height (includes #be-chapter-end-spacer)
            if (contents.window && contents.window.frameElement) {
              const contentHeight = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight, 600);
              contents.window.frameElement.style.height = `${contentHeight}px`;
            }

            let reachedBottomAt = 0;
            let reachedTopAt = Date.now();

            const getContainerScrollMetrics = () => {
              const container = rendition.manager?.container || viewerRef.current?.querySelector('.epub-container');
              const win = contents.window;
              const d = contents.document;
              let scrollTop = 0;
              let clientHeight = 0;
              let scrollHeight = 0;

              if (container && container.scrollHeight > container.clientHeight + 5) {
                scrollTop = container.scrollTop;
                clientHeight = container.clientHeight;
                scrollHeight = container.scrollHeight;
              } else {
                scrollTop = win.pageYOffset || win.scrollY || d.documentElement.scrollTop || d.body.scrollTop || 0;
                clientHeight = win.innerHeight || d.documentElement.clientHeight || 700;
                scrollHeight = Math.max(d.body.scrollHeight, d.documentElement.scrollHeight, clientHeight);
              }

              const maxScroll = Math.max(0, scrollHeight - clientHeight);
              const atTop = scrollTop <= 16;
              const atBottom = maxScroll <= 0 || scrollTop >= maxScroll - 24;
              const percent = maxScroll <= 0 ? 100 : Math.min(100, Math.max(0, Math.round((scrollTop / maxScroll) * 100)));
              return { scrollTop, clientHeight, scrollHeight, maxScroll, atTop, atBottom, percent };
            };

            const handleContinuousScroll = () => {
              if (readerSettingsRef.current?.readingMode !== 'scrolled') return;
              const m = getContainerScrollMetrics();
              setChapterScrollPercent(m.percent);
              if (m.atBottom) {
                if (!reachedBottomAt) reachedBottomAt = Date.now();
              } else {
                reachedBottomAt = 0;
              }
              if (m.atTop) {
                if (!reachedTopAt) reachedTopAt = Date.now();
              } else {
                reachedTopAt = 0;
              }
            };

            const handleContinuousWheel = (e) => {
              if (readerSettingsRef.current?.readingMode !== 'scrolled') return;
              const now = Date.now();
              if (now - lastTurnTimeRef.current < 600) return;
              const m = getContainerScrollMetrics();
              if (e.deltaY > 25 && m.atBottom && reachedBottomAt && (now - reachedBottomAt > 350)) {
                lastTurnTimeRef.current = now;
                advanceToNextChapter();
              } else if (e.deltaY < -25 && m.atTop && reachedTopAt && (now - reachedTopAt > 350)) {
                lastTurnTimeRef.current = now;
                retreatToPrevChapter();
              }
            };

            setChapterScrollPercent(deferRevealForRetreat ? 100 : 0);
            setTimeout(handleContinuousScroll, deferRevealForRetreat ? 350 : 120);
            contents.window.addEventListener('scroll', handleContinuousScroll, { passive: true });
            contents.window.addEventListener('wheel', handleContinuousWheel, { passive: true });
            if (rendition.manager && rendition.manager.container) {
              rendition.manager.container.addEventListener('scroll', handleContinuousScroll, { passive: true });
              rendition.manager.container.addEventListener('wheel', handleContinuousWheel, { passive: true });
            }
          }
          
          // Paragraphs flow continuously across columns
          
          // Surgical Position Restoration (v4.3: Settle-First)
          if (targetIndex) {
            const targetEl = contents.document.querySelector(`[data-elem-index="${targetIndex}"]`);
            if (targetEl) {
              // Immediate Alignment for Paginated Mode (v4.1: Theme-based)
              if (readerSettingsRef.current.readingMode === 'paginated') {
                const healStyle = {
                  "break-before": "column !important",
                  "page-break-before": "always !important"
                };
                // Register a temporary theme for this specific shift
                rendition.themes.register("switch-align", {
                  [`[data-elem-index="${targetIndex}"]`]: healStyle
                });
                rendition.themes.select("switch-align");
                
                // Also apply directly for immediate visual confirmation
                targetEl.style.setProperty('break-before', 'column', 'important');
                targetEl.style.setProperty('page-break-before', 'always', 'important');
                rendition.resize();
              }
              
              const newCfi = contents.cfiFromElement(targetEl);
              console.log("Surgically restoring position to element:", targetIndex, "CFI:", newCfi);
              // Snap to it again after hooks settle
              setTimeout(() => {
                rendition.display(newCfi);
                setDebugMsg(`Restored to ${targetIndex}`);
              }, 100);
            } else {
              setDebugMsg(`Elem ${targetIndex} not in this section`);
            }
          }

          // Fix for missing images and swipe blocking
          const sectionHref = contents.spineItem?.href || "";

          const coverStyle = doc.createElement('style');
          // Check for frontmatter markers in the actual document content
          const hasCoverClass = doc.querySelector('[class*="cover"], .coverimage1, .coverimage2');
          const isTaggedFrontMatter = doc.querySelector('[epub\\:type*="frontmatter"], [epub\\:type*="titlepage"]');
          const isFrontMatter = hasCoverClass || isTaggedFrontMatter || sectionHref.includes('cover') || sectionHref.includes('experience') || sectionHref.includes('dedication');

          if (isFrontMatter) {
            coverStyle.innerHTML = `
              * { margin: 0 !important; padding: 0 !important; }
              html, body { height: 100% !important; width: 100% !important; overflow: hidden !important; }
              [class*="cover"] { display: block !important; opacity: 1 !important; visibility: visible !important; width: 100% !important; height: auto !important; }
              .coverimage1, .coverimage2 { width: 100% !important; height: auto !important; min-height: 400px !important; }
              figure { width: 100% !important; height: auto !important; display: block !important; }
              img { width: 100% !important; height: auto !important; display: block !important; max-width: none !important; }
            `;
          } else {
            coverStyle.innerHTML = `
              body { padding-top: 0px !important; }
              img { max-width: 100% !important; height: auto !important; }
              [id*="calibre_pb"], .full-page-container, .image-container, .copyright-page, .copyright-section, [id*="_idContainer"], div p, section p { page-break-before: auto !important; break-before: auto !important; page-break-after: auto !important; break-after: auto !important; page-break-inside: auto !important; break-inside: auto !important; -webkit-column-break-inside: auto !important; orphans: 1 !important; widows: 1 !important; }
            `;
          }
          doc.head.appendChild(coverStyle);

          const images = doc.querySelectorAll('img, image, [style*="background-image"]');
          images.forEach(img => {
            img.style.pointerEvents = 'none';

            const isSvgImage = img.tagName.toLowerCase() === 'image';
            const attr = isSvgImage ? 'xlink:href' : 'src';
            let path = img.getAttribute(attr);

            if (!path && img.style.backgroundImage) {
              const bgMatch = img.style.backgroundImage.match(/url\(['"]?([^'"]+)['"]?\)/);
              if (bgMatch) path = bgMatch[1];
            }

            if (path && !path.startsWith('http') && !path.startsWith('blob:') && !path.startsWith('data:')) {
              const absolutePath = bookRef.current.path.resolve(path, sectionHref);

              bookRef.current.archive.getBlob(absolutePath).then(blob => {
                if (blob) {
                  const url = URL.createObjectURL(blob);
                  if (img.style.backgroundImage) img.style.backgroundImage = `url(${url})`;
                  else {
                    img.setAttribute(attr, url);
                    if (!isSvgImage) img.src = url;
                  }
                }
              }).catch(err => {
                setDebugMsg(`Img fail: ${absolutePath}`);
              });
            }
          });
        } catch (e) {
          console.error("Error in epub content hook:", e);
          setDebugMsg(`Hook Error: ${e.message}`);
        }
      });

      // Ensure every rendered chapter section starts strictly at the top (Page 1)
      rendition.on("rendered", (section) => {
        const doc = section?.document;
        if (doc) {
          doc.documentElement.scrollTop = 0;
          doc.body.scrollTop = 0;
          if (doc.defaultView) doc.defaultView.scrollTo(0, 0);
        }
      });

      // Navigate to stored location or start
      try {
        const savedLoc = await getBookLocation(bookId);
        let targetLocation = initialLocation;
        let targetPageIndex = (targetIndex !== null && targetIndex !== undefined) ? targetIndex : null;
        let targetHref = null;

        if (!targetLocation && savedLoc) {
          try {
            if (typeof savedLoc === 'string' && savedLoc.startsWith('{')) {
              const parsed = JSON.parse(savedLoc);
              targetLocation = parsed.cfi || parsed.href;
              targetHref = parsed.href || null;
              if (parsed.pageIndex !== undefined && targetPageIndex === null) {
                targetPageIndex = parsed.pageIndex;
              }
            } else {
              targetLocation = savedLoc;
            }
          } catch (e) {
            targetLocation = savedLoc;
          }
        }

        // Task 3: Always open the Sample book directly on Chapter 1 ("Dr. Sheppard at The Breakfast Table")
        try {
          const metaForStart = bookMetaRef.current?.isSample
            ? bookMetaRef.current
            : await getBookMetadata(bookId).catch(() => null);
          if (isSampleBookRecord(metaForStart)) {
            const locStr = String(targetHref || targetLocation || '');
            const isFrontMatter =
              !locStr ||
              locStr.includes('titlepage') ||
              locStr.includes('index_split_000') ||
              locStr.includes('index_split_001');
            const tutorialNotSeen =
              typeof localStorage === 'undefined' || !localStorage.getItem(SAMPLE_TUTORIAL_SEEN_KEY);
            if (!savedLoc || (isFrontMatter && tutorialNotSeen)) {
              targetLocation = SAMPLE_START_HREF;
              targetHref = SAMPLE_START_HREF;
              targetPageIndex = 0;
            }
          }
        } catch (_) {}

        initialPageIndexRef.current = targetPageIndex;

        const finalLoc = targetLocation || targetHref;
        if (finalLoc) {
          setDebugMsg(`Navigating to ${typeof finalLoc === 'string' ? finalLoc.substring(0, 20) : 'saved loc'}...`);
          try {
            await rendition.display(finalLoc);
          } catch (dispLocErr) {
            console.warn("Display with finalLoc failed, trying targetHref fallback:", dispLocErr);
            if (targetHref && targetHref !== finalLoc) {
              await rendition.display(targetHref);
            } else {
              throw dispLocErr;
            }
          }
          await new Promise(resolve => setTimeout(resolve, 200));
        } else {
          await rendition.display();
        }

        // Cross-device cloud page sync: check Cloudflare D1 for a newer reading position (non-blocking)
        (async () => {
          try {
            const bookMeta = await getBookMetadata(bookId);
            if (!bookMeta) return;
            const cloudProg = await fetchCloudProgress(bookMeta);
            if (!cloudProg || (!cloudProg.cfi && !cloudProg.chapter_href)) return;

            let localUpdatedAt = 0;
            let localCfi = lastRelocatedCfiRef.current || '';
            let localHref = lastActiveHrefRef.current || '';
            let localPageIdx = 0;
            if (savedLoc) {
              try {
                const parsedLocal = typeof savedLoc === 'string' && savedLoc.startsWith('{') ? JSON.parse(savedLoc) : { cfi: savedLoc };
                localUpdatedAt = Number(parsedLocal.updatedAt || 0);
                if (parsedLocal.cfi) localCfi = parsedLocal.cfi;
                if (parsedLocal.href) localHref = parsedLocal.href;
                if (parsedLocal.pageIndex !== undefined) localPageIdx = parsedLocal.pageIndex;
              } catch (_) {}
            }

            const cloudUpdatedAt = Number(cloudProg.updated_at || 0);
            const cloudTarget = cloudProg.cfi || cloudProg.chapter_href;
            const isDifferentPos = cloudTarget && cloudTarget !== localCfi && cloudProg.chapter_href !== localHref;
            const isDifferentCfi = cloudTarget && cloudTarget !== localCfi;

            if (cloudUpdatedAt > localUpdatedAt + 2000 && (isDifferentPos || isDifferentCfi) && renditionRef.current) {
              const prevLoc = {
                cfi: localCfi,
                href: localHref,
                pageIndex: localPageIdx,
                updatedAt: localUpdatedAt || Date.now()
              };

              try {
                await renditionRef.current.display(cloudTarget);
              } catch (cloudDispErr) {
                if (cloudProg.chapter_href && cloudProg.chapter_href !== cloudTarget) {
                  await renditionRef.current.display(cloudProg.chapter_href);
                } else {
                  return;
                }
              }

              await saveBookLocation(
                bookId,
                {
                  cfi: cloudProg.cfi || cloudTarget,
                  href: cloudProg.chapter_href || '',
                  pageIndex: cloudProg.page_index || 0,
                  totalPages: cloudProg.total_pages || 0,
                  updatedAt: cloudUpdatedAt
                },
                { skipCloudPush: true }
              );

              setSyncToast({
                deviceName: cloudProg.device_name || 'another device',
                prevLocation: prevLoc,
                bookMeta
              });
              if (syncToastTimerRef.current) clearTimeout(syncToastTimerRef.current);
              syncToastTimerRef.current = setTimeout(() => setSyncToast(null), 8000);
            }
          } catch (syncCheckErr) {
            console.warn("[ReadingSync] Initial sync check warning:", syncCheckErr);
          }
        })();

        // Post-display layout trigger: ONLY for desktop 2-column mode
        if (!isMobile) {
          setTimeout(() => {
            if (renditionRef.current) {
              renditionRef.current.resize();
              if (readerSettingsRef.current.readingMode === 'paginated') {
                renditionRef.current.spread('always', 600);
              }
            }
          }, 150);
        }
      } catch (dispErr) {
        console.warn("Display with location failed, falling back to start", dispErr);
        await rendition.display();
      }

      // Keyboard navigation
      rendition.on('keyup', (e) => {
        if (e.key === 'ArrowRight') isRtl ? prev() : next();
        if (e.key === 'ArrowLeft') isRtl ? next() : prev();
      });

      const handleKeyDown = (e) => {
        if (e.key === 'ArrowRight') isRtl ? prev() : next();
        if (e.key === 'ArrowLeft') isRtl ? next() : prev();
      };
      window.addEventListener('keydown', handleKeyDown);

      rendition.on('destroy', () => {
        window.removeEventListener('keydown', handleKeyDown);
      });

      // Load Table of Contents and reveal reader immediately (never block UI on background metadata scans)
      if (book.navigation && book.navigation.toc) {
        setToc(book.navigation.toc);
      }

      setLoading(false);

      // Non-blocking background metadata tasks (after page is interactive):
      // 1) Language pair fallback ONLY if rendered chapter didn't already detect src+tgt
      // 2) Audiobook availability check using already-parsed epub.js metadata (zero extra JSZip unzip!)
      (async () => {
        try {
          const metadata = await book.loaded.metadata;
          if (!isMounted || bookRef.current !== book) return;
          const metaLang = metadata?.language ? normalizeLangCode(metadata.language) : null;

          if (!hasDetectedBookLangRef.current) {
            let detectedSrcFromSpine = null;
            let detectedTgtFromSpine = null;
            try {
              await book.opened;
              const spineItems = book.spine?.spineItems || [];
              for (let si = 0; si < Math.min(spineItems.length, 40); si++) {
                if (!isMounted || bookRef.current !== book || hasDetectedBookLangRef.current) break;
                const sItem = spineItems[si];
                if (!sItem?.href || !/\.(xhtml|html|htm|xml)$/i.test(sItem.href)) continue;
                const sDoc = await sItem.load(book.load.bind(book));
                if (!sDoc) continue;
                const srcEl = sDoc.querySelector('span.src[lang], span.src');
                const trgEl = sDoc.querySelector('span.trans[lang], span.trans');
                if (srcEl && trgEl) {
                  const sAttr = srcEl.getAttribute('lang');
                  const tAttr = trgEl.getAttribute('lang');
                  detectedSrcFromSpine = sAttr
                    ? normalizeLangCode(sAttr)
                    : detectTextLanguage(Array.from(sDoc.querySelectorAll('span.src')).slice(0, 8).map(e => e.textContent || '').join(' '));
                  detectedTgtFromSpine = tAttr
                    ? normalizeLangCode(tAttr)
                    : detectTextLanguage(Array.from(sDoc.querySelectorAll('span.trans')).slice(0, 8).map(e => e.textContent || '').join(' '));
                  if (detectedSrcFromSpine && detectedTgtFromSpine && detectedSrcFromSpine !== detectedTgtFromSpine) {
                    break;
                  }
                }
                await new Promise((r) => setTimeout(r, 10));
              }
            } catch (langScanErr) {
              console.warn('[Language Engine] Spine language scan warning:', langScanErr);
            }

            if (!isMounted || bookRef.current !== book) return;
            if (!hasDetectedBookLangRef.current && detectedSrcFromSpine && detectedTgtFromSpine && detectedSrcFromSpine !== detectedTgtFromSpine) {
              hasDetectedBookLangRef.current = true;
              setBookLanguage(detectedSrcFromSpine);
              setTargetLanguage(detectedTgtFromSpine);
              setHasDetectedBookLang(true);
              setDebugMsg(`Language pair detected: ${detectedSrcFromSpine} -> ${detectedTgtFromSpine}`);
            } else if (metaLang && !hasDetectedBookLangRef.current) {
              setBookLanguage(metaLang);
              setDebugMsg(`Source language from OPF: ${metaLang}`);
            }
          }

          // Deferred audiobook availability lookup reusing epub.js metadata (no double JSZip decompression)
          await new Promise((r) => setTimeout(r, 1200));
          if (!isMounted || bookRef.current !== book) return;
          const existingAb = await getBookAudiobook(bookId);
          if (existingAb || !isMounted || bookRef.current !== book) return;
          const rawId = String(metadata?.identifier || '').replace(/[^0-9Xx]/g, '').toUpperCase();
          const isbn = (/^(978|979)\d{10}$/.test(rawId) || /^\d{9}[0-9X]$/.test(rawId)) ? rawId : '';
          const fallbackTitle = bookMetaRef.current?.title || '';
          const res = await checkAudiobookAvailability({
            bookId,
            isbn,
            title: metadata?.title || fallbackTitle,
            lang: metaLang || bookLanguageRef.current || '',
          });
          if (isMounted && bookRef.current === book && res && res.has_audiobook && res.audiobook_link) {
            setAudiobookOffer(res);
          }
        } catch (bgMetaErr) {
          console.warn('[Reader] Non-fatal background metadata warning:', bgMetaErr);
        }
      })();
    } catch (err) {
      console.error("Failed to init epub:", err);
      setLoading(false);
      setError(`Failed to load book: ${err.message}`);
      throw err;
    }
  };

  const updateSetting = (key, value) => {
    setReaderSettings(prev => ({ ...prev, [key]: value }));
  };

  // Update styles when settings change
  useEffect(() => {
    if (renditionRef.current) {
      const contents = renditionRef.current.getContents();
      contents.forEach(content => {
        applyReaderStyles(content, readerSettings);
        applyChineseConversionToDoc(content.document, readerSettings.chineseVariant);
        
        // Paragraphs flow continuously across columns
      });

      // Update viewer wrapper background based on theme
      const themes = {
        light: { bg: '#ffffff' },
        sepia: { bg: '#f4ecd8' },
        dark: { bg: '#1c2026' },
        obsidian: { bg: '#000000' }
      };
      if (viewerRef.current) {
        viewerRef.current.style.backgroundColor = themes[readerSettings.theme].bg;
      }
      
      // Force engine to recalculate layout to respect new heals
      renditionRef.current.resize();
      if (updateDiscretePageRef.current) {
        setTimeout(() => {
          try { updateDiscretePageRef.current(); } catch (e) {}
        }, 100);
      }
    }
  }, [readerSettings]);

  const wrapBilingualPairs = (doc) => {
    if (doc.querySelector('.bilingual-pair')) return 0;
    let count = 0;
    doc.querySelectorAll('p, h1, h2, h3, h4, h5, h6, div.title, div.chapter, div.section').forEach(p => {
      const spans = Array.from(p.querySelectorAll('span'));
      for (let i = 0; i < spans.length - 1; i++) {
        const span = spans[i];
        const next = spans[i + 1];

        // If we have two spans next to each other, treat them as a pair
        if (span && next && span.parentNode === p && next.parentNode === p) {
          const wrapper = doc.createElement('span');
          wrapper.className = 'bilingual-pair';
          p.insertBefore(wrapper, span);
          wrapper.appendChild(span);
          wrapper.appendChild(next);
          count++;
          i++;
        }
      }
    });
    return count;
  };

  const applyReaderStyles = (contents, settings) => {
    const doc = contents.document;
    const { theme, fontFamily, fontSize, lineHeight, paragraphSpacing, margin, isBilingual } = settings;
    const sizeFactor = fontSize / 100;
    const paraGap = Number.isFinite(parseFloat(paragraphSpacing)) ? parseFloat(paragraphSpacing) : 0.7;

    const themes = {
      light: { bg: '#ffffff', text: '#1a1a1a', muted: '#666', border: '#ccc' },
      sepia: { bg: '#f4ecd8', text: '#5b4636', muted: '#8c7a6b', border: '#d3c1ad' },
      dark: { bg: '#1c2026', text: '#e2e8f0', muted: '#94a3b8', border: '#334155' },
      obsidian: { bg: '#000000', text: '#a0a0a0', muted: '#525252', border: '#262626' }
    };

    const currentTheme = themes[theme] || themes.light;

    if (contents.window && contents.window.frameElement) {
      contents.window.frameElement.style.backgroundColor = currentTheme.bg;
      contents.window.frameElement.style.transition = 'opacity 0.15s ease-in-out';
    }
    if (viewerRef.current) {
      viewerRef.current.style.backgroundColor = currentTheme.bg;
    }

    let styleEl = doc.getElementById('reader-preferences-style');
    if (!styleEl) {
      styleEl = doc.createElement('style');
      styleEl.id = 'reader-preferences-style';
      doc.head.appendChild(styleEl);
    }

    const pad = Math.max(margin || 12, 10);

    // Unified book-level RTL direction for all documents, cover pages, and chapters
    const isBookRtl = isRtl || ['ar', 'he', 'fa', 'ur'].includes(bookLanguageRef.current);
    if (isBookRtl) {
      doc.documentElement.setAttribute('dir', 'rtl');
      doc.body.setAttribute('dir', 'rtl');
      doc.documentElement.style.direction = 'rtl';
      doc.body.style.direction = 'rtl';
    }

    // Only pull remote Google Fonts stylesheet when the chosen font actually needs it
    // (avoids blocking/stalling iframe layout on offline or slow-Wi-Fi E-Ink devices)
    const needsGoogleFont = /Inter|Outfit|Literata|Scheherazade/i.test(String(fontFamily || '')) || isBookRtl;
    const googleFontImport = needsGoogleFont
      ? "@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;700&family=Outfit:wght@400;700&family=Literata:ital,wght@0,400;0,700;1,400&family=Scheherazade+New:wght@400;700&display=swap');"
      : '';

    styleEl.innerHTML = `
      ${googleFontImport}

      html, body, p, span, div, w, h1, h2, h3, h4, h5, h6, blockquote, a, em, strong, .src, .trans, .bilingual-pair, [class*="src"], [class*="trans"] {
        font-family: ${fontFamily} !important;
      }

      html, body {
        background-color: ${currentTheme.bg} !important;
        color: ${currentTheme.text} !important;
        line-height: ${lineHeight} !important;
        font-size: ${sizeFactor}rem !important;
        transition: background-color 0.3s, color 0.3s;
        margin: 0 !important;
        padding: ${settings.readingMode === 'scrolled' ? '0px' : (isMobile ? '0px 0 60px 0' : '12px 0 20px 0')} !important;
        overflow-y: ${settings.readingMode === 'scrolled' || isMobile ? 'auto' : 'hidden'} !important;
        ${isMobile ? `
        overflow-x: hidden !important;
        height: auto !important;
        min-height: 100% !important;
        column-width: auto !important;
        -webkit-column-width: auto !important;
        column-count: auto !important;
        -webkit-column-count: auto !important;
        columns: auto !important;
        -webkit-columns: auto !important;
        user-select: none !important;
        -webkit-user-select: none !important;
        ` : `
        width: ${settings.readingMode === 'scrolled' ? '100%' : 'auto'} !important;
        height: 100% !important;
        box-sizing: border-box !important;
        user-select: text !important;
        -webkit-user-select: text !important;
        scrollbar-width: none !important;
        -ms-overflow-style: none !important;
        `}
      }
      *::-webkit-scrollbar,
      html::-webkit-scrollbar,
      body::-webkit-scrollbar {
        display: none !important;
        width: 0 !important;
        height: 0 !important;
      }
      p, blockquote, img, table {
        max-width: 100% !important;
        padding-left: ${pad}px !important;
        padding-right: ${pad}px !important;
        box-sizing: border-box !important;
        overflow-wrap: break-word !important;
      }
      p, div, section, article, blockquote {
        page-break-before: auto !important;
        break-before: auto !important;
        page-break-after: auto !important;
        break-after: auto !important;
        page-break-inside: auto !important;
        break-inside: auto !important;
        -webkit-column-break-inside: auto !important;
        orphans: 1 !important;
        widows: 1 !important;
      }
      p {
        display: block !important;
        line-height: inherit !important;
        margin-top: 0 !important;
        margin-bottom: ${paraGap}em !important;
      }
      .bilingual-pair {
        display: inline !important;
      }
      .src {
        display: inline !important;
        color: ${currentTheme.text} !important;
      }
      .trans {
        display: ${isBilingual ? 'inline' : 'none'} !important;
        font-size: 0.9em !important;
        color: ${currentTheme.muted} !important;
        margin-left: 0.3em !important;
        margin-right: 0.3em !important;
      }
      span.src {
        color: inherit !important;
        cursor: pointer !important;
        transition: background-color 0.15s ease, border-radius 0.15s ease;
      }
      span.src:hover {
        background-color: rgba(180, 75, 42, 0.14) !important;
        border-radius: 3px;
      }
      span.src.reading-active {
        background-color: rgba(250, 204, 21, 0.35) !important;
        border-bottom: 2px solid #eab308;
        border-radius: 2px;
      }
      span.trans {
        display: ${isBilingual ? 'inline' : 'none'} !important;
        color: ${currentTheme.muted} !important;
        font-style: italic !important;
        font-size: 0.9em !important;
        margin-left: 0.4em !important;
        margin-right: 0.4em !important;
        cursor: pointer !important;
        opacity: 0.85;
      }
      span.trans:hover {
        color: ${currentTheme.text} !important;
        opacity: 1;
      }
      w {
        cursor: pointer !important;
        display: inline !important;
        border-radius: 2px;
        transition: background-color 0.15s;
      }
      w:hover {
        background-color: rgba(180, 75, 42, 0.22) !important;
      }
      w.active-lemma-match {
        background-color: rgba(234, 179, 8, 0.35) !important;
        border-bottom: 2px solid #eab308 !important;
      }
      .word-starred {
        background-color: rgba(251, 191, 36, 0.34) !important;
        border-bottom: 2px solid rgba(245, 158, 11, 0.85) !important;
        border-radius: 3px !important;
      }
      .sentence-active {
        border-bottom: 2px solid ${isEinkActive() ? '#111111' : '#B44B2A'} !important;
        background-color: transparent !important;
      }
      body .highlight-active, w.highlight-active, .highlight-active {
        background-color: ${isEinkActive() ? '#111111' : 'rgba(250, 204, 21, 0.78)'} !important;
        color: ${isEinkActive() ? '#ffffff' : '#09090b'} !important;
        font-weight: ${isEinkActive() ? '700' : '600'} !important;
        padding: ${isEinkActive() ? '1px 4px' : '0 3px'} !important;
        border-radius: 3px !important;
        ${isEinkActive() ? 'box-shadow: none !important;' : 'box-shadow: inset 0 -2px 0 #b45309 !important;'}
        box-decoration-break: clone !important;
        -webkit-box-decoration-break: clone !important;
      }
      .tts-sentence-active {
        background-color: ${theme === 'dark' || theme === 'obsidian' ? 'rgba(180, 75, 42, 0.22)' : 'rgba(180, 75, 42, 0.14)'} !important;
        border-bottom: none !important;
        border-radius: 2px !important;
        transition: background-color 0.3s ease !important;
      }
      a[data-footnote], a.footnote-ref, a._idFootnoteLink {
        cursor: pointer !important;
        text-decoration: none !important;
        color: ${theme === 'dark' || theme === 'obsidian' ? '#fbbf24' : '#d97706'} !important;
        font-weight: 700 !important;
        padding: 0 4px !important;
        margin: 0 1px !important;
        border-radius: 4px !important;
        background-color: ${theme === 'dark' || theme === 'obsidian' ? 'rgba(251, 191, 36, 0.18)' : 'rgba(217, 119, 6, 0.12)'} !important;
        border-bottom: 1px dotted ${theme === 'dark' || theme === 'obsidian' ? '#fbbf24' : '#d97706'} !important;
        transition: background-color 0.15s, color 0.15s !important;
        display: inline-block !important;
        line-height: 1.1 !important;
      }
      a[data-footnote]:hover, a.footnote-ref:hover, a._idFootnoteLink:hover {
        background-color: ${theme === 'dark' || theme === 'obsidian' ? 'rgba(251, 191, 36, 0.32)' : 'rgba(217, 119, 6, 0.25)'} !important;
      }
      #be-chapter-end-spacer {
        display: block !important;
        width: 100% !important;
        height: auto !important;
        min-height: 1px !important;
        box-sizing: content-box !important;
        line-height: 1px !important;
        font-size: 1px !important;
        margin: 0 !important;
        padding: 0 !important;
        border: 0 !important;
        pointer-events: none !important;
        user-select: none !important;
        -webkit-user-select: none !important;
        color: transparent !important;
      }
    `;

    // Ensure ~30% viewport height blank breathing room at end of chapter in Continuous Scroll mode.
    // Using a real trailing DOM element with a zero-width space at the bottom ensures epub.js's
    // Range-based contents.textHeight() AND doc.body.scrollHeight both include the exact same space,
    // matching backward-retreat bottom framing when scrolling forward down to the end of a chapter.
    if (doc.body) {
      let endSpacer = doc.getElementById('be-chapter-end-spacer');
      if (settings.readingMode === 'scrolled') {
        const viewportH = viewerRef.current?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 700) || 700;
        const spacerPx = Math.round(Math.max(180, Math.min(340, viewportH * 0.30)));
        if (!endSpacer) {
          endSpacer = doc.createElement('div');
          endSpacer.id = 'be-chapter-end-spacer';
          endSpacer.setAttribute('aria-hidden', 'true');
          endSpacer.textContent = '\u200B';
        }
        endSpacer.style.setProperty('padding-top', `${spacerPx}px`, 'important');
        doc.body.appendChild(endSpacer);
        if (contents.window && contents.window.frameElement) {
          const fullH = Math.max(doc.body.scrollHeight || 0, doc.documentElement?.scrollHeight || 0);
          if (fullH > 0) {
            contents.window.frameElement.style.height = `${fullH}px`;
            if (contents.window.frameElement.parentElement && contents.window.frameElement.parentElement.classList?.contains('epub-view')) {
              contents.window.frameElement.parentElement.style.height = `${fullH}px`;
            }
          }
        }
      } else if (endSpacer) {
        endSpacer.remove();
      }
    }
    if (doc && doc.documentElement) {
      doc.documentElement.dataset.beLayoutVer = String(Date.now());
    }
  };

  // Sync styles on language, reading settings, or E-Ink mode change
  useEffect(() => {
    if (renditionRef.current) {
      try {
        const contents = renditionRef.current.getContents();
        if (Array.isArray(contents)) {
          contents.forEach(c => {
            if (c && c.document) {
              applyReaderStyles(c, readerSettingsRef.current);
            }
          });
        }
      } catch (e) {}
    }
  }, [bookLanguage, isRtl, readerSettings, einkModePref]);

  const setupClickListeners = (contents) => {
    setActiveContents(contents);
    const doc = contents.document;

    // Inject highlight styles if not present
    let hlStyle = doc.getElementById('bilingual-highlight-style');
    if (!hlStyle) {
      const einkNow = isEinkActive();
      hlStyle = doc.createElement('style');
      hlStyle.id = 'bilingual-highlight-style';
      hlStyle.innerHTML = `
        w { cursor: pointer; transition: ${einkNow ? 'none' : 'background-color 0.2s'}; border-radius: 3px; }
        w:hover { background-color: rgba(180, 75, 42, 0.10); }
        @keyframes concordanceJumpPulse {
          0% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.85); }
          50% { box-shadow: 0 0 0 6px rgba(245, 158, 11, 0.28); }
          100% { box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.92); }
        }
        .highlight-active {
          background-color: ${einkNow ? '#111111' : 'rgba(250, 204, 21, 0.78)'} !important;
          color: ${einkNow ? '#ffffff' : '#09090b'} !important;
          font-weight: ${einkNow ? '700' : '600'} !important;
          padding: ${einkNow ? '1px 4px' : '0 3px'} !important;
          border-radius: 3px !important;
        }
        .concordance-jump-highlight {
          background-color: ${einkNow ? '#111111' : 'rgba(250, 204, 21, 0.82)'} !important;
          color: ${einkNow ? '#ffffff' : '#0b0f17'} !important;
          border-radius: 4px !important;
          box-shadow: ${einkNow ? 'none' : '0 0 0 2px rgba(245, 158, 11, 0.95)'} !important;
          padding: 0 3px !important;
          font-weight: 700 !important;
          animation: none !important;
        }
        .word-starred { background-color: rgba(251, 191, 36, 0.34) !important; border-bottom: 2px solid rgba(245, 158, 11, 0.85) !important; border-radius: 3px !important; }
        .sentence-active { border-bottom: 2px solid ${einkNow ? '#111111' : '#B44B2A'} !important; background-color: transparent !important; }
        .tts-sentence-active { 
          background-color: rgba(180, 75, 42, 0.14) !important; 
          border-bottom: none !important; 
          border-radius: 2px !important;
          transition: background-color 0.3s ease !important;
        }
      `;
      doc.head.appendChild(hlStyle);
    }

    if (pendingConcordanceHighlightRef.current) {
      setTimeout(() => {
        applyPendingConcordanceHighlight(contents);
      }, 160);
    }

    // Dynamic Database Switching on chapter load based on current chapter key or selectedWordId
    if (splitDbRef.current) {
      let chKey = null;
      if (selectedWordIdRef.current) {
        const match = selectedWordIdRef.current.match(/^[st]_(c\d+)/);
        if (match) {
          chKey = match[1];
        }
      }
      
      // Fallback: use the section index of the loaded contents
      if (!chKey && contents.section) {
        chKey = `c${contents.section.index.toString().padStart(2, '0')}`;
      }
      
      if (chKey && currentChapterDbRef.current !== chKey) {
        // Close old DB
        if (sqlDbRef.current) {
          try { sqlDbRef.current.close(); } catch (e) {}
          sqlDbRef.current = null;
        }
        // Load new DB
        const chBuffer = splitDbRef.current.chapters[chKey];
        if (chBuffer) {
          console.log(`Switching word mapping database to chapter: ${chKey} (On Load)`);
          const SQL = initSqlJsRef.current;
          if (SQL) {
            sqlDbRef.current = new SQL.Database(new Uint8Array(chBuffer));
            currentChapterDbRef.current = chKey;
          }
        }
      }
    }

    // Re-apply permanent starred word highlights in this chapter
    if (starredWordIdsRef.current && starredWordIdsRef.current.size > 0) {
      starredWordIdsRef.current.forEach((wid) => {
        const sEl = doc.getElementById(wid);
        if (sEl) sEl.classList.add('word-starred');
      });
    }

    // Automatically highlight the selected word if it exists in this chapter
    if (selectedWordIdRef.current) {
      const activeId = selectedWordIdRef.current;
      const el = doc.getElementById(activeId);
      if (el) {
        el.classList.add('highlight-active');
        const parentSpan = el.closest('span.src, span.trans');
        if (parentSpan) parentSpan.classList.add('sentence-active');
        
        // Highlight the mapped translation word
        try {
          let query = '';
          let params = [];
          if (activeId.startsWith('s_')) {
            query = 'SELECT target_id as mapped_id FROM word_mappings WHERE source_id = ?';
            params = [activeId];
          } else if (activeId.startsWith('t_')) {
            query = 'SELECT source_id as mapped_id FROM word_mappings WHERE target_id = ?';
            params = [activeId];
          }
          if (query && sqlDbRef.current) {
            const stmt = sqlDbRef.current.prepare(query);
            stmt.bind(params);
            while (stmt.step()) {
              const row = stmt.getAsObject();
              const mappedEl = doc.getElementById(row.mapped_id);
              if (mappedEl) mappedEl.classList.add('highlight-active');
            }
            stmt.free();
          }
        } catch (err) { console.error("Auto highlight mapping error", err); }
      }
    }

    const handleWordClick = (target, doc) => {
      doc.querySelectorAll('.highlight-active, .concordance-jump-highlight').forEach(el => {
        el.classList.remove('highlight-active');
        el.classList.remove('concordance-jump-highlight');
      });
      doc.querySelectorAll('.sentence-active').forEach(el => el.classList.remove('sentence-active'));
      setFloatingTranslation(null);
      if (!target || !target.id) return;
      const clickedId = target.id;
      setConcordanceOverride(null);
      setSelectedWordId(clickedId);

      // Dynamic Database Switching for Split Chapter-specific DBs
      if (splitDbRef.current) {
        const match = clickedId.match(/^[st]_(c\d+)/);
        if (match) {
          const chKey = match[1]; // e.g. "c00", "c01"
          if (currentChapterDbRef.current !== chKey) {
            // Close old DB
            if (sqlDbRef.current) {
              try { sqlDbRef.current.close(); } catch (e) {}
              sqlDbRef.current = null;
            }
            // Load new DB
            const chBuffer = splitDbRef.current.chapters[chKey];
            if (chBuffer) {
              console.log(`Switching word mapping database to chapter: ${chKey}`);
              const SQL = initSqlJsRef.current;
              if (SQL) {
                sqlDbRef.current = new SQL.Database(new Uint8Array(chBuffer));
                currentChapterDbRef.current = chKey;
              }
            } else {
              console.warn(`No split database buffer found for chapter: ${chKey}`);
            }
          }
        }
      }

      target.classList.add('highlight-active');
      const parentSpan = target.closest('span.src, span.trans');
      if (parentSpan) parentSpan.classList.add('sentence-active');
      try {
        let query = '';
        let params = [];
        if (clickedId.startsWith('s_')) {
          query = 'SELECT target_id as mapped_id FROM word_mappings WHERE source_id = ?';
          params = [clickedId];
        } else if (clickedId.startsWith('t_')) {
          query = 'SELECT source_id as mapped_id FROM word_mappings WHERE target_id = ?';
          params = [clickedId];
        }
        if (query && sqlDbRef.current) {
          const stmt = sqlDbRef.current.prepare(query);
          stmt.bind(params);
          while (stmt.step()) {
            const row = stmt.getAsObject();
            const mappedEl = doc.getElementById(row.mapped_id);
            if (mappedEl) mappedEl.classList.add('highlight-active');
          }
          stmt.free();
        }
      } catch (err) { console.error("SQLite error", err); }
      if (parentSpan) {
        let siblingId = '';
        if (parentSpan.id.startsWith('src_')) siblingId = parentSpan.id.replace('src_', 'trg_');
        else if (parentSpan.id.startsWith('trg_')) siblingId = parentSpan.id.replace('trg_', 'src_');
        if (siblingId) {
          const siblingSpan = doc.getElementById(siblingId);
          if (siblingSpan) {
            const rect = parentSpan.getBoundingClientRect();
            const iframe = doc.defaultView?.frameElement;
            const iframeRect = iframe ? iframe.getBoundingClientRect() : { left: 0, top: 0 };
            let cardWidth = Math.min(500, window.innerWidth * 0.9);
            const sentenceTarget = target.closest('.bilingual-pair') || parentSpan;
            const sentenceRect = sentenceTarget ? sentenceTarget.getBoundingClientRect() : parentSpan.getBoundingClientRect();
            const wordRect = target.getBoundingClientRect();
            
            const srcSpan = target.closest('.src');
            let markedSentence = "";
            if (srcSpan) {
              // v7.12: Strip all HTML except the specific <hl> tag around the target word
              markedSentence = Array.from(srcSpan.childNodes).map(node => {
                if (node.id === target.id) return `<hl>${node.textContent}</hl>`;
                return node.textContent;
              }).join('');
            }

            // Get visible viewer container boundaries
            const viewerEl = document.querySelector('.epub-viewer') || container;
            const viewerRect = viewerEl.getBoundingClientRect();

            const isDoubleSpread = window.innerWidth >= 800;
            const midpoint = viewerRect.left + viewerRect.width / 2;
            const clickX = wordRect.left + iframeRect.left + wordRect.width / 2;
            
            // Get page margin from reader settings dynamically
            const margin = readerSettingsRef.current.margin || 15;
            const columnGap = 30; // visual column gap
            
            let colLeft = viewerRect.left + margin;
            let colRight = viewerRect.right - margin;

            if (isDoubleSpread) {
              if (clickX < midpoint) {
                // Left Column
                colLeft = viewerRect.left + margin;
                colRight = midpoint - columnGap / 2;
              } else {
                // Right Column
                colLeft = midpoint + columnGap / 2;
                colRight = viewerRect.right - margin;
              }
            }

            // Let the card match the column width exactly
            cardWidth = colRight - colLeft;
            
            // Align the card exactly to the column boundaries
            let x = colLeft;

            // Calculate sentence top (first line) and bottom (last line) boundaries
            let sentenceColTop = sentenceRect.top;
            let sentenceColBottom = sentenceRect.bottom;
            if (sentenceTarget && sentenceTarget.getClientRects) {
              const clientRects = sentenceTarget.getClientRects();
              if (clientRects.length > 0) {
                let minTop = clientRects[0].top;
                let maxBottom = clientRects[0].bottom;
                for (let i = 0; i < clientRects.length; i++) {
                  const r = clientRects[i];
                  const isSameCol = !isDoubleSpread || 
                    (clickX < midpoint && (r.left + iframeRect.left + r.width / 2) < midpoint) ||
                    (clickX >= midpoint && (r.left + iframeRect.left + r.width / 2) >= midpoint);
                  
                  if (isSameCol) {
                    if (r.top < minTop) minTop = r.top;
                    if (r.bottom > maxBottom) maxBottom = r.bottom;
                  }
                }
                sentenceColTop = minTop;
                sentenceColBottom = maxBottom;
              }
            }

            let y = 0;
            let isAbove = false;
            
            const sentenceHeight = sentenceColBottom - sentenceColTop;
            const viewportH = window.innerHeight;
            const audioBarH = 58;
            const audioBarTop = viewportH - audioBarH;

            // Detect edge scenario: very long sentence occupying a large portion of screen
            // or when standard outside placement would collide with bottom audio bar and top header
            const wouldOverlapAudioBar = (sentenceColBottom + iframeRect.top + 160) > audioBarTop;
            const wouldOverflowTop = (sentenceColTop + iframeRect.top - 160) < 60;
            const isLongSentence = (sentenceHeight > viewportH * 0.40) || (wouldOverlapAudioBar && wouldOverflowTop);

            if (isLongSentence) {
              // EDGE SCENARIO: Long sentence covers most/all of screen.
              // Position relative to clicked word in 1/3 screen window covering the sentence:
              // - Top half of screen -> window appears BELOW the word
              // - Bottom half of screen -> window appears ABOVE the word
              const wordMidY = wordRect.top + iframeRect.top + (wordRect.height / 2);
              const screenMidY = viewportH / 2;
              const cardMaxH = Math.round(viewportH / 3);

              if (wordMidY <= screenMidY) {
                // Word in top half: open below word
                isAbove = false;
                y = wordRect.bottom + iframeRect.top + 8;
                // Safety clamp: ensure window never collides with audio buttons
                if (y + cardMaxH > audioBarTop - 6) {
                  y = audioBarTop - cardMaxH - 6;
                }
              } else {
                // Word in bottom half: open above word
                isAbove = true;
                y = wordRect.top + iframeRect.top - 8;
                // Safety clamp: ensure window never collides with top header
                if (y - cardMaxH < 56) {
                  y = 56 + cardMaxH;
                }
              }
            } else {
              // NORMAL SENTENCE LENGTH (Most common behavior):
              // Position outside sentence bounding box: above first line if close to bottom, else below last line
              if (sentenceColBottom + iframeRect.top > viewportH - 220) {
                y = sentenceColTop + iframeRect.top - 5;
                isAbove = true;
              } else {
                y = sentenceColBottom + iframeRect.top + 5;
                isAbove = false;
                // Audio bar protection: if bottom placement touches audio bar, flip above
                if (y + 150 > audioBarTop) {
                  y = sentenceColTop + iframeRect.top - 5;
                  isAbove = true;
                }
              }
            }
            
            console.log("Setting Floating Translation. SourceText:", markedSentence);
            
            // Record scroll position to defend against micro-scroll dismissals on mobile
            const container = renditionRef.current?.manager?.container;
            lastScrollTopRef.current = container ? container.scrollTop : 0;
            lastScrollLeftRef.current = contents.window ? (contents.window.pageYOffset || contents.window.scrollY || 0) : 0;

            const scanResults = scanMesoContextForDomain(target);
            const finalSourceText = markedSentence || scanResults.sentenceText || target.innerText;

            const transSpan = parentSpan.id.startsWith('trg_') ? parentSpan : siblingSpan;
            const isAiTranslation = transSpan?.getAttribute('data-translation-type') === 'ai' || transSpan?.classList.contains('ai-trans');
            const isAlreadyAi = Boolean(isMachineTranslated || isAiTranslation);
            const effectiveOrder = getEffectiveTransOrder(readerSettingsRef.current?.transSlideOrder, isAlreadyAi);
            const preferredDefault = readerSettingsRef.current?.transDefaultSlide || 'human';
            const initialMode = effectiveOrder.includes(preferredDefault)
              ? preferredDefault
              : (effectiveOrder.includes('human') ? 'human' : effectiveOrder[0]);

            const mappedGlossParts = Array.from(siblingSpan.querySelectorAll('w.highlight-active'))
              .map(el => (el.textContent || '').trim())
              .filter(Boolean);
            const mappedGloss = mappedGlossParts.join(' ').trim();
            const cleanSourceSentence = (srcSpan?.innerText || scanResults.sentenceText || '').replace(/\s+/g, ' ').trim();
            const cleanTransSentence = (siblingSpan?.innerText || '').replace(/\s+/g, ' ').trim();
            const chapterHrefNow = contents.spineItem?.href || contents.section?.href || lastActiveHrefRef.current || '';
            const chapterIdxNow = typeof contents.spineItem?.index === 'number' ? contents.spineItem.index : (typeof contents.section?.index === 'number' ? contents.section.index : 0);

            const nextTransObj = { 
              html: siblingSpan.innerHTML, 
              x: x, 
              y: y, 
              isAbove: isAbove,
              cardWidth: cardWidth,
              isLongSentence: isLongSentence,
              mode: initialMode,
              isAi: isAiTranslation,
              machineHtml: null,
              explainHtml: null,
              isExplainLoading: false,
              word: target.innerText,
              wordId: clickedId,
              mappedGloss,
              cleanSourceSentence,
              cleanTransSentence,
              chapterKey: chapterHrefNow || currentChapterDbRef.current || `ch_${chapterIdxNow}`,
              chapterTitle: currentChapterTitleRef.current || `Chapter ${chapterIdxNow + 1}`,
              chapterIndex: chapterIdxNow,
              isStarred: Boolean(clickedId && starredWordIdsRef.current.has(clickedId)),
              domain: scanResults.domain,
              sourceLang: bookLanguageRef.current,
              sourceText: finalSourceText,
              targetLang: targetLanguageRef.current.toUpperCase()
            };

            setFloatingTranslation(nextTransObj);
            if (initialMode === 'explain') {
              handleExplainFetch(nextTransObj);
            } else if (initialMode === 'machine') {
              fetchMachineTranslation(nextTransObj);
            }

          }
        }
      }
    };

    doc.querySelectorAll('img').forEach(img => {
      img.style.cursor = 'zoom-in';
    });

    doc.addEventListener('click', (e) => {
      const target = e.target;
      const clickedDownloadFull = target?.closest?.('[data-be-action="download-full-book"]');
      if (clickedDownloadFull) {
        e.stopPropagation();
        e.preventDefault();
        if (typeof handleUpgradeSampleBookRef.current === 'function') {
          handleUpgradeSampleBookRef.current();
        }
        return;
      }
      const clickedImg = target.tagName === 'IMG' ? target : target.closest('img');
      if (clickedImg && clickedImg.src) {
        e.stopPropagation();
        e.preventDefault();
        setEnlargedImageSrc(clickedImg.src);
        return;
      }

      // Footnote Link Interception: popup note at click location instead of jumping
      const clickedFootnote = target.closest('a[data-footnote], a.footnote-ref, a._idFootnoteLink');
      if (clickedFootnote) {
        e.stopPropagation();
        e.preventDefault();
        let fnText = clickedFootnote.getAttribute('data-footnote');
        if (!fnText) {
          const href = clickedFootnote.getAttribute('href') || '';
          const frag = href.includes('#') ? href.split('#')[1] : '';
          if (frag) {
            const targetEl = doc.getElementById(frag) || doc.querySelector(`[name="${frag}"]`);
            if (targetEl) {
              const clone = targetEl.cloneNode(true);
              clone.querySelectorAll('a, ._idFootnoteAnchor').forEach(a => a.remove());
              fnText = clone.textContent?.trim().replace(/^\d+[\.\-:]?\s*/, '') || '';
            }
          }
        }
        if (fnText) {
          const rect = clickedFootnote.getBoundingClientRect();
          const iframe = doc.defaultView?.frameElement;
          const iframeRect = iframe ? iframe.getBoundingClientRect() : { left: 0, top: 0 };
          const cardWidth = Math.min(500, window.innerWidth * 0.9);

          let x = rect.left + iframeRect.left + (rect.width / 2) - (cardWidth / 2);
          if (x < 10) x = 10;
          if (x + cardWidth > window.innerWidth - 10) x = window.innerWidth - cardWidth - 10;

          let y = 0;
          let isAbove = false;
          if (rect.bottom + iframeRect.top > window.innerHeight - 200) {
            y = rect.top + iframeRect.top - 5;
            isAbove = true;
          } else {
            y = rect.bottom + iframeRect.top + 5;
            isAbove = false;
          }

          setFloatingTranslation({
            html: fnText,
            x: x,
            y: y,
            isAbove: isAbove,
            cardWidth: cardWidth,
            mode: 'footnote',
            isAi: false,
            machineHtml: null,
            explainHtml: null,
            isExplainLoading: false,
            word: '',
            domain: '',
            sourceLang: bookLanguageRef.current,
            sourceText: '',
            targetLang: ''
          });
        }
        return;
      }

      const win = doc.defaultView;
      const viewHeight = win.innerHeight;
      const clickY = e.clientY;
      
      // v7.16: Dismiss floating translation on any click unless it's a word lookup
      const isWord = target.tagName === 'W' || target.closest('w');
      if (!isWord) {
        setFloatingTranslation(null);
      }
      
      // Tap-to-Scroll logic for 'Scroll Page' and 'Continuous' modes
      if (readerSettingsRef.current.readingMode === 'scroll-page' || readerSettingsRef.current.readingMode === 'scrolled') {
        const isWord = target.tagName === 'W' || target.closest('w');
        const iframeRect = win.frameElement.getBoundingClientRect();
        const clickYInWindow = e.clientY + iframeRect.top;
        const windowHeight = window.innerHeight;
        const zoneHeight = windowHeight * 0.125; // v6.8: Reduced sensitivity
        const container = renditionRef.current?.manager?.container;
        
        // CASE A: Word in Bottom Zone -> Scroll then Translate
        if (isWord && clickYInWindow > windowHeight - zoneHeight) {
          console.log("Word-Scroll-Combo triggered (Fixed Scroll)");
          const wordEl = target.tagName === 'W' ? target : target.closest('w');
          
          if (container) {
            programmaticScrollRef.current = true;
            container.scrollBy({ top: windowHeight * 0.8, behavior: 'smooth' });
          }
          
          setTimeout(() => {
            handleWordClick(wordEl, doc);
            // Allow manual dismiss again after scroll settles
            setTimeout(() => { programmaticScrollRef.current = false; }, 200);
          }, 600);
          return;
        }
        
        // CASE B: Pure Navigation (Not a word, or Top Zone)
        if (!isWord) {
          if (clickYInWindow > windowHeight - zoneHeight) {
            // Bottom tap: Scroll Down
            if (container) container.scrollBy({ top: windowHeight * 0.8, behavior: 'smooth' });
            else window.scrollBy({ top: windowHeight * 0.8, behavior: 'smooth' });
            return;
          } else if (clickYInWindow < zoneHeight) {
            // Top tap: Scroll Up
            if (container) container.scrollBy({ top: -windowHeight * 0.8, behavior: 'smooth' });
            else window.scrollBy({ top: -windowHeight * 0.8, behavior: 'smooth' });
            return;
          }
        }
      }
      
      // Smart-Heal: Resolve sentence splits in Paginated Mode
      if (readerSettings.readingMode === 'paginated') {
        const pair = target.closest('.bilingual-pair');
        if (pair) {
          const visibleSpan = target.closest('span.src, span.trans') || target;
          const rects = Array.from(visibleSpan.getClientRects()).filter(r => r.width > 2);
          
          if (rects.length > 0) {
            const pageWidth = viewerRef.current?.clientWidth || 800;
            const pageIndices = rects.map(r => Math.floor((r.left + 10) / pageWidth));
            const isSplit = [...new Set(pageIndices)].length > 1;
            
            /* allow paragraphs and sentences to flow naturally across columns */
            
            if (readerSettings.isBilingual) {
              pair.classList.toggle('active');
            }
          }
        }
      }

      const wordEl = target.tagName === 'W' ? target : target.closest('w');
      if (wordEl) {
        handleWordClick(wordEl, doc);
      } else {
        // Clear highlights if clicking background
        doc.querySelectorAll('.highlight-active').forEach(el => el.classList.remove('highlight-active'));
        doc.querySelectorAll('.sentence-active').forEach(el => el.classList.remove('sentence-active'));
        setFloatingTranslation(null);
      }
    });

    const clearHighlights = (doc) => {
      doc.querySelectorAll('.highlight-active').forEach(el => el.classList.remove('highlight-active'));
      doc.querySelectorAll('.sentence-active').forEach(el => el.classList.remove('sentence-active'));
      doc.querySelectorAll('.temp-highlight').forEach(el => {
        const parent = el.parentNode;
        if (parent) {
          const txtNode = doc.createTextNode(el.textContent);
          parent.replaceChild(txtNode, el);
          parent.normalize();
        }
      });
      setFloatingTranslation(null);
    };

    const handleWordRightClick = (target, doc, e) => {
      if (e) e.preventDefault();
      clearHighlights(doc);
      if (!target) return;
      const clickedId = target.id || '';

      // Dynamic Database Switching for Split Chapter-specific DBs
      if (splitDbRef.current && clickedId) {
        const match = clickedId.match(/^[st]_(c\d+)/);
        if (match) {
          const chKey = match[1]; // e.g. "c00", "c01"
          if (currentChapterDbRef.current !== chKey) {
            // Close old DB
            if (sqlDbRef.current) {
              try { sqlDbRef.current.close(); } catch (err) {}
              sqlDbRef.current = null;
            }
            // Load new DB
            const chBuffer = splitDbRef.current.chapters[chKey];
            if (chBuffer) {
              console.log(`Switching word mapping database to chapter: ${chKey} (Right Click)`);
              const SQL = initSqlJsRef.current;
              if (SQL) {
                sqlDbRef.current = new SQL.Database(new Uint8Array(chBuffer));
                currentChapterDbRef.current = chKey;
              }
            } else {
              console.warn(`No split database buffer found for chapter: ${chKey} (Right Click)`);
            }
          }
        }
      }

      target.classList.add('highlight-active');
      const parentSpan = target.closest('span.src, span.trans');
      if (parentSpan) parentSpan.classList.add('sentence-active');
      try {
        let query = '';
        let params = [];
        if (clickedId.startsWith('s_')) {
          query = 'SELECT target_id as mapped_id FROM word_mappings WHERE source_id = ?';
          params = [clickedId];
        } else if (clickedId.startsWith('t_')) {
          query = 'SELECT source_id as mapped_id FROM word_mappings WHERE target_id = ?';
          params = [clickedId];
        }
        if (query && sqlDbRef.current) {
          const stmt = sqlDbRef.current.prepare(query);
          stmt.bind(params);
          while (stmt.step()) {
            const row = stmt.getAsObject();
            const mappedEl = doc.getElementById(row.mapped_id);
            if (mappedEl) mappedEl.classList.add('highlight-active');
          }
          stmt.free();
        }
      } catch (err) { console.error("SQLite error", err); }

      const embeddedLemma = target.getAttribute('data-l') || target.getAttribute('lemma') || target.getAttribute('l') || '';
      setDesktopTopTab('localdict');
      const parentP = target.closest('p, h1, h2, h3, h4, h5, h6, span.src, span.trans');
      const contextText = parentP ? parentP.innerText : "";
      setConcordanceOverride(null);
      setSelectedWordId(clickedId);

      // Trigger OpenRouter Dictionary & Features
      const wordText = target.innerText.trim();
      const scanResults = typeof scanMesoContextForDomain === 'function' ? scanMesoContextForDomain(target) : { domain: 'general', sentenceText: contextText };

      // Record word in Word History with aligned brief gloss, source sentence & translation sentence
      try {
        let histGloss = '';
        let histTransSentence = '';
        if (parentSpan && parentSpan.id) {
          const sibId = parentSpan.id.startsWith('src_')
            ? parentSpan.id.replace('src_', 'trg_')
            : (parentSpan.id.startsWith('trg_') ? parentSpan.id.replace('trg_', 'src_') : '');
          const sibEl = sibId ? doc.getElementById(sibId) : null;
          if (sibEl) {
            histTransSentence = (sibEl.innerText || '').replace(/\s+/g, ' ').trim();
            histGloss = Array.from(sibEl.querySelectorAll('w.highlight-active'))
              .map(el => (el.textContent || '').trim())
              .filter(Boolean)
              .join(' ')
              .trim();
          }
        }
        const chHref = contents.spineItem?.href || contents.section?.href || lastActiveHrefRef.current || '';
        const chIdx = typeof contents.spineItem?.index === 'number' ? contents.spineItem.index : (typeof contents.section?.index === 'number' ? contents.section.index : 0);
        const histSrcSentence = (parentSpan?.innerText || scanResults.sentenceText || contextText || '').replace(/\s+/g, ' ').trim();
        activeHistoryEntryIdRef.current = null;
        recordWordHistory({
          bookId,
          bookTitle: bookMetaRef.current?.title || 'Untitled Book',
          bookAuthor: bookMetaRef.current?.author || '',
          chapterKey: chHref || currentChapterDbRef.current || `ch_${chIdx}`,
          chapterTitle: currentChapterTitleRef.current || `Chapter ${chIdx + 1}`,
          chapterIndex: chIdx,
          word: wordText,
          wordId: clickedId,
          definition: histGloss,
          definitionSource: histGloss ? 'alignment' : 'none',
          sentence: histSrcSentence,
          translation: histTransSentence,
          sourceLang: bookLanguageRef.current,
          targetLang: targetLanguageRef.current,
          source: 'longpress',
        }).then((saved) => {
          if (saved && saved.id) {
            activeHistoryEntryIdRef.current = saved.id;
            // Task 3: Prefer installed offline dictionary definition, else concise AI POS/gloss summary
            resolveWordHistoryDefinition({
              word: wordText,
              embeddedLemma,
              sourceLang: bookLanguageRef.current,
              targetLang: targetLanguageRef.current,
              apiKey: (readerSettingsRef.current?.openrouterApiKey || readerSettings.openrouterApiKey || '').trim(),
              model: readerSettingsRef.current?.translationModel || 'google/gemini-2.5-flash-lite',
            }).then((resolved) => {
              if (resolved && resolved.definition) {
                updateWordHistoryDefinition(saved.id, resolved.definition, resolved.source);
              }
            }).catch(() => {});
          }
        }).catch(() => {});
      } catch (_) {}

      lookupDictionary(wordText, scanResults.sentenceText || contextText, scanResults.domain || 'general', embeddedLemma);

      if (clickedId) {
        const matchedIdx = findSentenceIndex(clickedId);
        if (matchedIdx !== -1) {
          updateTtsIndex(matchedIdx);
          if (ttsStateRef.current === 'playing') {
            playActiveSentenceAudio();
          }
        }
      }
    };

    handleWordRightClickRef.current = handleWordRightClick;

    doc.addEventListener('contextmenu', (e) => {
      if (Date.now() - lastLongPressTriggerTimeRef.current < 1000) {
        e.preventDefault();
        return;
      }
      const target = e.target;
      const wordEl = target.tagName === 'W' ? target : target.closest('w');
      if (wordEl) {
        handleWordRightClick(wordEl, doc, e);
      } else {
        // Handle right-click on non-aligned words/text
        clearHighlights(doc);
        
        let range;
        let textNode;
        let offset;
        const win = contents.window;
        if (doc.caretRangeFromPoint) {
          range = doc.caretRangeFromPoint(e.clientX, e.clientY);
          if (range) {
            textNode = range.startContainer;
            offset = range.startOffset;
          }
        } else if (doc.caretPositionFromPoint) {
          const position = doc.caretPositionFromPoint(e.clientX, e.clientY);
          if (position) {
            textNode = position.offsetNode;
            offset = position.offset;
          }
        }
        
        if (textNode && textNode.nodeType === Node.TEXT_NODE) {
          const data = textNode.data;
          if (data) {
            const isWordChar = (char) => {
              return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFFa-zA-Z\u00C0-\u00FF\u0100-\u017F\u0180-\u024F]/.test(char);
            };
            let start = offset;
            while (start > 0 && isWordChar(data[start - 1])) {
              start--;
            }
            let end = offset;
            while (end < data.length && isWordChar(data[end])) {
              end++;
            }
            const clickedWord = data.slice(start, end).trim();
            if (clickedWord) {
              e.preventDefault();
              
              // Wrap in temporary highlight span
              try {
                const rangeObj = win.document.createRange();
                rangeObj.setStart(textNode, start);
                rangeObj.setEnd(textNode, end);
                const highlightSpan = doc.createElement('span');
                highlightSpan.className = 'highlight-active temp-highlight';
                rangeObj.surroundContents(highlightSpan);
              } catch (err) {
                console.warn("Failed to apply temp highlight", err);
              }
              
              const parentP = textNode.parentNode ? textNode.parentNode.closest('p, h1, h2, h3, h4, h5, h6') : null;
              
              // Switch to offline dictionary tab and query
              setDesktopTopTab('localdict');
              const contextText = parentP ? parentP.innerText : "";
              lookupDictionary(clickedWord, contextText, 'general');
            }
          }
        }
      }
    });
  };

  const fetchAiDictionaryFallback = async (word, sentenceText, fromLang, toLang, apiKey) => {
    try {
      const srcName = languageNames[fromLang.toLowerCase()] || fromLang;
      const trgName = languageNames[toLang.toLowerCase()] || toLang;
      const prompt = `You are a concise, accurate bilingual dictionary.
Translate the ${srcName} word "${word}" into ${trgName}.
${sentenceText ? `Book context (for disambiguation only — do NOT copy this sentence as an example): "${sentenceText}"` : ''}
Provide 5 fresh, natural example sentences showing different everyday uses of "${word}".
Wrap "${word}" (or its inflected form) in <em>...</em> tags in each source sentence, and wrap its matching ${trgName} translation in <em>...</em> tags in each target sentence.

Respond ONLY with a JSON object in this exact structure (no markdown formatting, no backticks):
{
  "definition": "primary concise translation in ${trgName}",
  "alternatives": ["alt 1", "alt 2", "alt 3", "alt 4"],
  "examples": [
    {
      "source": "Fresh ${srcName} sentence with <em>${word}</em>.",
      "target": "Fresh ${trgName} translation with <em>matching translation</em>."
    }
  ]
}`;

      const res = await sendAiChatCompletion(buildAiChatBody([{ role: "user", content: prompt }]), apiKey);

      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        console.warn("AI dictionary OpenRouter error:", res.status, errJson);
        const detail = errJson?.error?.message || res.statusText || `HTTP ${res.status}`;
        return { error: `OpenRouter returned HTTP ${res.status}: ${detail}` };
      }

      const json = await res.json();
      const raw = json.choices?.[0]?.message?.content || "";
      const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(cleaned);
      if (parsed && parsed.definition) {
        return {
          translations: [parsed.definition, ...(parsed.alternatives || [])],
          examples: parsed.examples || []
        };
      }
    } catch (e) {
      handleAiAccessError(e);
      console.warn("AI dictionary fallback failed", e);
      const isFetchErr = e.message?.includes('Failed to fetch') || e.message?.includes('NetworkError');
      return { 
        error: isFetchErr 
          ? "Network Error: Cannot connect to OpenRouter. Check device Wi-Fi and Date & Time."
          : `AI Lookup failed: ${e.message}` 
      };
    }
    return null;
  };

  // Lazy-loads Example Sentences from Cloudflare Worker / Reverso ONLY when the user visits the Examples tab
  const handleExamplesFetch = async (overrideDict = null) => {
    const target = overrideDict || dictionaryData;
    if (!target || !target.word || target.isPlaceholder) return;
    if (target.examplesLoaded || target.isExamplesLoading) return;

    const cleanWord = target.word;
    const cleanLemma = target.embeddedLemma || '';
    const fromL = (target.from || bookLanguageRef.current || 'de').toLowerCase();
    const toL = (target.to || targetLanguageRef.current || 'en').toLowerCase();
    const contextText = target.sentenceText || '';
    const contextDomain = target.domain || 'general';
    const isMonolingual = Boolean(target.isMonolingual || fromL === toL);

    setIsDictLoading(true);
    setDictionaryData(prev => (prev && prev.word === cleanWord ? { ...prev, isExamplesLoading: true, error: null } : prev));

    try {
      const apiKey = (readerSettingsRef.current?.openrouterApiKey || readerSettings.openrouterApiKey || '').trim();

      if (isMonolingual) {
        if (hasAiAccess(apiKey)) {
          const aiData = await fetchAiDictionaryFallback(cleanWord, contextText, fromL, toL, apiKey);
          if (aiData?.translations && aiData.translations.length > 0) {
            setDictionaryData(prev => (prev && prev.word === cleanWord ? {
              ...prev,
              definition: aiData.translations[0],
              alternatives: aiData.translations.slice(1),
              examples: aiData.examples || [],
              error: null,
              examplesLoaded: true,
              isExamplesLoading: false,
            } : prev));
            return;
          }
        }
        setDictionaryData(prev => (prev && prev.word === cleanWord ? {
          ...prev,
          error: hasAiAccess(apiKey) ? 'No example sentences found.' : 'Sign in to unlock AI Example Sentences ($0.02 free AI Credit).',
          examplesLoaded: true,
          isExamplesLoading: false,
        } : prev));
        return;
      }

      const primaryUrl = `https://ebook-store-api.jeremyhbullard.workers.dev/api/dictionary?word=$$WORD$$&from=${fromL}&to=${toL}&_t=${Date.now()}`;
      const endpoints = [primaryUrl];
      if (window.location.protocol === 'http:') {
        const dictHost = window.location.hostname || '127.0.0.1';
        endpoints.push(`http://${dictHost}:8001/dictionary?word=$$WORD$$&from=${fromL}&to=${toL}&_t=${Date.now()}`);
      }

      const stripTashkeel = (s) => (s || '').replace(/[\u064B-\u0652\u0670\u0640]/g, '');
      const unvoweledWord = stripTashkeel(cleanWord);
      const unvoweledLemma = stripTashkeel(cleanLemma);

      const targetWords = Array.from(new Set([
        cleanWord,
        unvoweledWord,
        cleanLemma,
        unvoweledLemma,
        cleanWord.toLowerCase(),
        unvoweledWord.toLowerCase(),
        cleanLemma.toLowerCase(),
        unvoweledLemma.toLowerCase()
      ].filter(Boolean)));

      let data = null;
      for (const targetWord of targetWords) {
        for (const endpoint of endpoints) {
          try {
            const url = endpoint.replace('$$WORD$$', encodeURIComponent(targetWord));
            const response = await fetch(url);
            if (response.ok) {
              const resData = await response.json();
              if (resData && Array.isArray(resData.examples) && resData.examples.length > 0) {
                data = resData;
                break;
              } else if (!data && resData && Array.isArray(resData.translations) && resData.translations.length > 0 && resData.translations[0] !== targetWord) {
                data = resData;
              }
            }
          } catch (e) {}
        }
        if (data && ((data.examples && data.examples.length > 0) || (data.translations && data.translations.length > 0 && data.translations[0] !== cleanWord))) break;
      }

      const firstTrans = (data?.translations?.[0] || '').trim().toLowerCase();
      const hasRealTranslation = Boolean(
        firstTrans &&
        firstTrans !== cleanWord.toLowerCase() &&
        firstTrans !== unvoweledWord.toLowerCase() &&
        firstTrans !== (cleanLemma || '').toLowerCase()
      );
      const exampleCount = Array.isArray(data?.examples) ? data.examples.length : 0;
      const hasMeaningfulReverso = Boolean(data && (hasRealTranslation || exampleCount >= 3));

      let fallbackError = null;
      if (!hasMeaningfulReverso && hasAiAccess(apiKey)) {
        const aiData = await fetchAiDictionaryFallback(cleanWord, contextText, fromL, toL, apiKey);
        if (aiData?.translations) {
          data = aiData;
        } else if (aiData?.error) {
          fallbackError = aiData.error;
        }
      }

      if (data && data.translations && data.translations.length > 0 && (data.translations[0] !== cleanWord || (data.examples && data.examples.length > 0))) {
        setDictionaryData(prev => (prev && prev.word === cleanWord ? {
          ...prev,
          definition: data.translations[0],
          alternatives: data.translations.slice(1),
          examples: data.examples || [],
          error: null,
          from: data.from || fromL.toUpperCase(),
          to: data.to || toL.toUpperCase(),
          sentenceText: contextText,
          domain: contextDomain,
          examplesLoaded: true,
          isExamplesLoading: false,
        } : prev));
      } else {
        const defaultErr = (!hasAiAccess(apiKey))
          ? "Sign in to unlock AI Dictionary & Example Sentences ($0.02 free AI Credit)." 
          : (fallbackError || "No example sentences found.");
        setDictionaryData(prev => (prev && prev.word === cleanWord ? {
          ...prev,
          error: defaultErr,
          examplesLoaded: true,
          isExamplesLoading: false,
        } : prev));
      }
    } catch (err) {
      setDictionaryData(prev => (prev && prev.word === cleanWord ? {
        ...prev,
        error: "Example lookup temporarily unavailable. Please try again.",
        examplesLoaded: true,
        isExamplesLoading: false,
      } : prev));
    } finally {
      setIsDictLoading(false);
    }
  };

  const refreshOfflineDictLookup = async (word, fromL, toL, cleanLemma = '') => {
    try {
      const offline = await lookupOfflineWord(word, fromL, toL, cleanLemma);
      setDictionaryData(prev => {
        if (!prev || prev.word !== word) return prev;
        return {
          ...prev,
          offlineDict: offline,
          definition: prev.definition || offline?.conciseSummary || '',
        };
      });
      return offline;
    } catch (_) {
      return { installed: false, found: false, dict: null };
    }
  };

  const lookupDictionary = async (word, contextText = '', contextDomain = 'general', embeddedLemma = '', langOverride = null) => {
    if (!word) return;
    const cleanWord = word.replace(/[.,\/#!$%\^&\*;:{}=\-_`~()"'«»“”‘’?؟،؛]/g, "").trim();
    const cleanLemma = (embeddedLemma || '').replace(/[.,\/#!$%\^&\*;:{}=\-_`~()"'«»“”‘’?؟،؛]/g, "").trim();
    if (!cleanWord) return;

    const fromL = (langOverride?.fromLang || bookLanguageRef.current || 'de').toLowerCase();
    const toL = (langOverride?.toLang || targetLanguageRef.current || 'en').toLowerCase();
    const isMonolingual = Boolean(langOverride?.isMonolingual || fromL === toL);

    const dictOrder = normalizeSlideOrder(readerSettingsRef.current?.dictSlideOrder, DEFAULT_DICT_SLIDES);
    const preferredDictDefault = readerSettingsRef.current?.dictDefaultSlide || 'localdict';
    const initialDictMode = isMonolingual
      ? 'explain'
      : (dictOrder.includes(preferredDictDefault) ? preferredDictDefault : 'localdict');

    setAnimateDictSwipe(false);
    setShowMobileConcordance(false);
    setIsDictLoading(false);
    setDictPanelMode(initialDictMode);

    const initialDictObj = {
      word: cleanWord,
      embeddedLemma: cleanLemma,
      from: fromL.toUpperCase(),
      to: toL.toUpperCase(),
      isMonolingual,
      definition: '',
      alternatives: [],
      examples: [],
      examplesLoaded: false,
      isExamplesLoading: false,
      offlineDict: { loading: true },
      fullExplanation: null,
      isFullExplanationLoading: false,
      inflections: null,
      isInflectionsLoading: false,
      sentenceText: contextText,
      domain: contextDomain
    };
    setDictionaryData(initialDictObj);

    // 1. Always perform instant (<5ms) offline local dictionary lookup first (0 server / AI cost)
    refreshOfflineDictLookup(cleanWord, fromL, toL, cleanLemma);

    // 2. Lazily fetch ONLY the active default tab (avoiding unnecessary Cloudflare/AI requests)
    if (initialDictMode === 'explain') {
      handleFullExplanationFetch(initialDictObj);
    } else if (initialDictMode === 'inflect') {
      handleInflectionsFetch(initialDictObj);
    } else if (initialDictMode === 'dict') {
      handleExamplesFetch(initialDictObj);
    }
  };


  const swapLanguages = () => {
    const newBookLang = targetLanguage;
    const newTargetLang = bookLanguage;
    setBookLanguage(newBookLang);
    setTargetLanguage(newTargetLang);

    // If a word is already open, re-lookup
    if (dictionaryData && dictionaryData.word) {
      lookupDictionary(dictionaryData.word, dictionaryData.sentenceText, dictionaryData.domain);
    }
  };

  const speakWord = (text, lang) => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel(); // Stop any current speech
    const utterance = new SpeechSynthesisUtterance(text);
    
    const langLower = String(lang).toLowerCase();
    if (langLower === 'de') {
      utterance.lang = 'de-DE';
    } else if (langLower === 'ar') {
      utterance.lang = 'ar-SA';
    } else if (langLower === 'fr') {
      utterance.lang = 'fr-FR';
    } else {
      utterance.lang = 'en-US';
    }
    
    utterance.rate = 0.9; // Slightly slower for better clarity
    window.speechSynthesis.speak(utterance);
  };

  const resetDictionaryToPlaceholder = () => {
    setShowMobileConcordance(false);
    setDictionaryData({
      word: '',
      from: bookLanguage.toUpperCase(),
      to: targetLanguage.toUpperCase(),
      definition: '',
      alternatives: [],
      examples: [],
      isPlaceholder: true
    });
  };

  // Task 4: Wire Android Hardware Back Button to close Word Analysis & reader modals before leaving book
  const readerOverlayStateRef = useRef({});
  useEffect(() => {
    readerOverlayStateRef.current = {
      hasDictOpen: Boolean(dictionaryData && !dictionaryData.isPlaceholder),
      enlargedImageSrc: Boolean(enlargedImageSrc),
      isDictModelModalOpen: Boolean(isDictModelModalOpen),
      isTtsModelModalOpen: Boolean(isTtsModelModalOpen),
      isDictManagerOpen: Boolean(isDictManagerOpen),
      showPersistentAudioNotice: Boolean(showPersistentAudioNotice),
      aiCreditModalMode: Boolean(aiCreditModalMode),
      isSettingsOpen: Boolean(isSettingsOpen),
      isTocOpen: Boolean(isTocOpen),
      hasFloatingTrans: Boolean(floatingTranslation),
    };
  }, [
    dictionaryData,
    enlargedImageSrc,
    isDictModelModalOpen,
    isTtsModelModalOpen,
    isDictManagerOpen,
    showPersistentAudioNotice,
    aiCreditModalMode,
    isSettingsOpen,
    isTocOpen,
    floatingTranslation,
  ]);

  useEffect(() => {
    if (!backHandlerRef) return;
    backHandlerRef.current = () => {
      const ov = readerOverlayStateRef.current;
      if (ov.showPersistentAudioNotice) {
        setShowPersistentAudioNotice(false);
        return true;
      }
      if (ov.isDictManagerOpen) {
        setIsDictManagerOpen(false);
        return true;
      }
      if (ov.isDictModelModalOpen) {
        setIsDictModelModalOpen(false);
        return true;
      }
      if (ov.isTtsModelModalOpen) {
        setIsTtsModelModalOpen(false);
        return true;
      }
      if (ov.aiCreditModalMode) {
        setAiCreditModalMode(null);
        return true;
      }
      if (ov.enlargedImageSrc) {
        setEnlargedImageSrc(null);
        return true;
      }
      if (ov.hasDictOpen) {
        resetDictionaryToPlaceholder();
        return true;
      }
      if (ov.isSettingsOpen) {
        setIsSettingsOpen(false);
        return true;
      }
      if (ov.isTocOpen) {
        setIsTocOpen(false);
        return true;
      }
      if (ov.hasFloatingTrans) {
        setFloatingTranslation(null);
        return true;
      }
      return false;
    };
    return () => {
      if (backHandlerRef) backHandlerRef.current = null;
    };
  }, [backHandlerRef]);

  // Task 7: Star button toggle inside Floating Translation window (permanent highlight + Word History)
  const handleToggleStarWord = async (transObj) => {
    if (!transObj || !transObj.word) return;
    const res = await toggleStarredWord({
      bookId,
      bookTitle: bookMetaRef.current?.title || 'Untitled Book',
      bookAuthor: bookMetaRef.current?.author || '',
      chapterKey: transObj.chapterKey || currentChapterDbRef.current || 'ch_0',
      chapterTitle: transObj.chapterTitle || currentChapterTitleRef.current || 'Chapter',
      chapterIndex: typeof transObj.chapterIndex === 'number' ? transObj.chapterIndex : 0,
      word: transObj.word,
      wordId: transObj.wordId || '',
      definition: transObj.mappedGloss || '',
      definitionSource: transObj.mappedGloss ? 'alignment' : 'none',
      sentence: transObj.cleanSourceSentence || (transObj.sourceText || '').replace(/<\/?hl>/g, ''),
      translation: transObj.cleanTransSentence || '',
      sourceLang: transObj.sourceLang || bookLanguageRef.current,
      targetLang: transObj.targetLang || targetLanguageRef.current,
    });

    const isNowStarred = Boolean(res?.starred);
    if (isNowStarred && res?.record?.id) {
      resolveWordHistoryDefinition({
        word: transObj.word,
        sourceLang: transObj.sourceLang || bookLanguageRef.current,
        targetLang: transObj.targetLang || targetLanguageRef.current,
        apiKey: (readerSettingsRef.current?.openrouterApiKey || readerSettings.openrouterApiKey || '').trim(),
        model: readerSettingsRef.current?.translationModel || 'google/gemini-2.5-flash-lite',
      }).then((resolved) => {
        if (resolved && resolved.definition) {
          updateWordHistoryDefinition(res.record.id, resolved.definition, resolved.source);
        }
      }).catch(() => {});
    }
    if (transObj.wordId) {
      if (isNowStarred) starredWordIdsRef.current.add(transObj.wordId);
      else starredWordIdsRef.current.delete(transObj.wordId);
      try {
        const contentsList = renditionRef.current?.getContents?.() || [];
        contentsList.forEach((c) => {
          const el = c?.document?.getElementById(transObj.wordId);
          if (el) {
            if (isNowStarred) el.classList.add('word-starred');
            else el.classList.remove('word-starred');
          }
        });
      } catch (_) {}
    }

    setFloatingTranslation((prev) => (prev ? { ...prev, isStarred: isNowStarred } : null));
  };

  // Task 5: Extract exact tapped/long-pressed word (+ optional t_... element ID & lemma) inside the Floating Translation popup
  const extractWordFromTransCard = (clientX, clientY, targetEl) => {
    try {
      const wEl = targetEl && targetEl.closest ? targetEl.closest('w') : null;
      if (wEl && wEl.textContent && wEl.textContent.trim()) {
        return {
          word: wEl.textContent.trim(),
          id: wEl.id || '',
          lemma: wEl.getAttribute('data-l') || '',
        };
      }
      let textNode = null;
      let offset = 0;
      if (document.caretRangeFromPoint) {
        const range = document.caretRangeFromPoint(clientX, clientY);
        if (range) {
          textNode = range.startContainer;
          offset = range.startOffset;
        }
      } else if (document.caretPositionFromPoint) {
        const pos = document.caretPositionFromPoint(clientX, clientY);
        if (pos) {
          textNode = pos.offsetNode;
          offset = pos.offset;
        }
      }
      if (textNode) {
        const parentW = textNode.parentElement && textNode.parentElement.closest ? textNode.parentElement.closest('w') : null;
        if (parentW && parentW.textContent && parentW.textContent.trim()) {
          return {
            word: parentW.textContent.trim(),
            id: parentW.id || '',
            lemma: parentW.getAttribute('data-l') || '',
          };
        }
        if (textNode.nodeType === 3) {
          const txt = textNode.textContent || '';
          const isWordChar = (ch) => /[\p{L}\p{M}\p{N}'’-]/u.test(ch);
          let start = Math.min(offset, Math.max(0, txt.length - 1));
          if (start > 0 && !isWordChar(txt[start]) && isWordChar(txt[start - 1])) start--;
          if (!isWordChar(txt[start])) return null;
          let end = start;
          while (start > 0 && isWordChar(txt[start - 1])) start--;
          while (end < txt.length && isWordChar(txt[end])) end++;
          const word = txt.slice(start, end).trim();
          return word ? { word, id: '', lemma: '' } : null;
        }
      }
    } catch (_) {}
    return null;
  };

  const handleTranslationWordLookup = (tapped) => {
    const rawWord = typeof tapped === 'string' ? tapped : (tapped?.word || '');
    const tappedId = typeof tapped === 'object' && tapped ? (tapped.id || '') : '';
    const tappedLemma = typeof tapped === 'object' && tapped ? (tapped.lemma || '') : '';
    const clean = rawWord.replace(/[.,\/#!$%\^&\*;:{}=\-_`~()"'«»“”‘’?؟،؛]/g, '').trim();
    if (!clean) return;
    const cardSentence = (cardContentRef.current?.innerText || floatingTranslation?.cleanTransSentence || '').replace(/\s+/g, ' ').trim();
    const nativeLang = (targetLanguageRef.current || 'en').toLowerCase();
    const domain = floatingTranslation?.domain || 'general';
    setFloatingTranslation(null);

    // Trigger Reverse Concordance for this translation word across the entire book
    if (tappedId && tappedId.startsWith('t_')) {
      setSelectedWordId(tappedId);
    }
    setConcordanceOverride({
      lemma: (tappedLemma || clean).toLowerCase(),
      isSource: false,
      displayWord: clean,
    });

    lookupDictionary(clean, cardSentence, domain, '', {
      fromLang: nativeLang,
      toLang: nativeLang,
      isMonolingual: true,
    });
  };

  const turnScreenForwardRef = useRef(null);
  const turnScreenBackwardRef = useRef(null);
  const desktopSpreadIndexRef = useRef(0);
  const lastTurnTimeRef = useRef(0);

  const globalTouchStartX = useRef(0);
  const globalTouchStartY = useRef(0);
  const globalTouchStartTime = useRef(0);

  const handleSwipeStart = (pageX, pageY) => {
    globalTouchStartX.current = pageX;
    globalTouchStartY.current = pageY;
    globalTouchStartTime.current = Date.now();
  };

  const handleSwipeMove = (pageX, pageY) => {
    // Viewer stays firmly in place during swipe to prevent jumping
  };

  const handleSwipeEnd = (pageX, pageY) => {
    if (pinchStartDistRef.current > 0) return;
    const diffX = pageX - globalTouchStartX.current;
    const diffY = pageY - globalTouchStartY.current;
    const diffTime = Date.now() - globalTouchStartTime.current;

    if (diffTime >= 600) return;

    // Vertical swipe: Swipe Up -> Next Page, Swipe Down -> Prev Page
    if (Math.abs(diffY) > 30 && Math.abs(diffY) > Math.abs(diffX)) {
      if (diffY < 0) {
        next();
      } else {
        prev();
      }
      return;
    }

    if (Math.abs(diffX) > 25 && Math.abs(diffX) > Math.abs(diffY)) {
      if (isRtl) {
        // RTL: Swipe Right -> Next Page, Swipe Left -> Prev Page
        if (diffX > 0) {
          next();
        } else {
          prev();
        }
      } else {
        // LTR: Swipe Left -> Next Page, Swipe Right -> Prev Page
        if (diffX < 0) {
          next();
        } else {
          prev();
        }
      }
    }
  };

  const handlePanelResize = (e) => {
    const touch = e.touches[0];
    const newHeight = window.innerHeight - touch.clientY;
    // Limit height between 100px and 80% of screen
    const clampedHeight = Math.min(Math.max(newHeight, 100), window.innerHeight * 0.8);
    setPanelHeight(clampedHeight);
  };

  const loadAndAppendNextChapter = async (contents) => {
    const now = Date.now();
    if (now - lastScrollAppendTimeRef.current < 1500) return;
    if (isLoadingNextChapterRef.current) return;
    isLoadingNextChapterRef.current = true;
    lastScrollAppendTimeRef.current = now;

    try {
      const book = renditionRef.current?.book;
      if (!book || !book.spine || !book.spine.spineItems) return;

      const doc = contents.document;
      const spineItems = book.spine.spineItems;

      // 1. Determine active base index from current section safely
      let activeSectionIndex = contents.spineItem?.index ?? contents.section?.index;
      if (typeof activeSectionIndex !== 'number') {
        const href = contents.section?.href || contents.spineItem?.href || contents.url;
        if (href) {
          const norm = normalizeHref(href);
          const foundIdx = spineItems.findIndex(s => s.href && normalizeHref(s.href) === norm);
          if (foundIdx !== -1) activeSectionIndex = foundIdx;
        }
      }
      if (typeof activeSectionIndex !== 'number') activeSectionIndex = 0;
      
      // 2. Compute strict sequential next index from lastAppendedIndexRef
      let currentLastIdx = lastAppendedIndexRef.current;
      if (currentLastIdx === null || currentLastIdx < activeSectionIndex) {
        currentLastIdx = activeSectionIndex;
      }

      const nextSectionIndex = currentLastIdx + 1;
      if (nextSectionIndex >= spineItems.length) {
        console.log("Reached end of EPUB spine. No more chapters.");
        return;
      }

      // 3. Prevent duplicate appending of the exact same index
      if (appendedSectionsRef.current.has(nextSectionIndex)) {
        return;
      }

      const nextSection = spineItems[nextSectionIndex];
      if (!nextSection) return;

      appendedSectionsRef.current.add(nextSectionIndex);
      lastAppendedIndexRef.current = nextSectionIndex;

      const chapterLabel = nextSection.label || `Chapter ${nextSectionIndex + 1}`;
      setDebugMsg(`Loading ${chapterLabel}...`);

      let rawContent = await nextSection.load(book.load.bind(book));
      if (!rawContent) return;

      let nextBodyNode = null;
      if (typeof rawContent === 'string') {
        const parser = new DOMParser();
        const parsedDoc = parser.parseFromString(rawContent, 'text/html');
        nextBodyNode = parsedDoc.querySelector('body') || parsedDoc.documentElement;
      } else if (rawContent instanceof Document || (rawContent && rawContent.querySelector)) {
        nextBodyNode = rawContent.querySelector('body') || rawContent.documentElement;
      }

      if (!nextBodyNode) return;

      const chapterContainer = doc.createElement('div');
      chapterContainer.className = 'bilingual-appended-chapter';
      chapterContainer.setAttribute('data-section-index', nextSectionIndex);
      chapterContainer.style.marginTop = '60px';
      chapterContainer.style.paddingTop = '30px';
      chapterContainer.style.borderTop = '2px dashed rgba(59, 130, 246, 0.35)';

      const badge = doc.createElement('div');
      badge.className = 'bilingual-chapter-badge';
      badge.style.cssText = 'text-align: center; margin: 20px auto 35px auto; padding: 10px 24px; width: fit-content; background: rgba(59, 130, 246, 0.12); color: #3b82f6; border: 1px solid rgba(59, 130, 246, 0.3); border-radius: 24px; font-size: 1rem; font-weight: 600; letter-spacing: 0.5px;';
      badge.textContent = chapterLabel;
      chapterContainer.appendChild(badge);

      Array.from(nextBodyNode.childNodes).forEach(node => {
        try {
          chapterContainer.appendChild(doc.importNode(node, true));
        } catch (e) {
          console.warn("Node import warning:", e);
        }
      });

      doc.body.appendChild(chapterContainer);

      // Re-apply reader styles & click listeners to newly appended nodes
      applyReaderStyles(contents, readerSettingsRef.current);
      setupClickListeners(contents);
      applyChineseConversionToDoc(chapterContainer, readerSettingsRef.current?.chineseVariant);

      // Dynamically expand iframe height to fit newly appended chapter content
      if (contents.window && contents.window.frameElement) {
        const newHeight = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight, 2000);
        contents.window.frameElement.style.height = `${newHeight + 400}px`;
      }

      setDebugMsg(`Loaded ${chapterLabel} underneath!`);
    } catch (err) {
      console.error("Error appending next chapter:", err);
    } finally {
      setTimeout(() => {
        isLoadingNextChapterRef.current = false;
      }, 1000);
    }
  };

  const setupTouchListeners = (contents) => {
    const doc = contents.document;
    const win = contents.window || doc.defaultView;

    // Extract sentences from current chapter for audio playback
    try {
      const spans = Array.from(doc.querySelectorAll('span.src'));
      const extracted = spans.map(s => ({
        id: s.id,
        text: s.textContent ? s.textContent.trim() : "",
        element: s
      })).filter(s => s.text.length > 0);

      if (extracted.length > 0) {
        setChapterSentences(extracted);
        chapterSentencesRef.current = extracted;
        audioCacheRef.current.forEach(url => URL.revokeObjectURL(url));
        audioCacheRef.current.clear();
      }
    } catch (e) {}

    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartTime = 0;
    let touchStartedAtBottom = false;
    let touchStartedAtTop = false;
    let touchTriggeredBoundary = false;
    let lastTouchX = 0;
    let lastTouchY = 0;
    let longPressTimer = null;
    let lastLongPressTriggerTime = 0;

    const getTouchScrollBoundary = () => {
      const container = renditionRef.current?.manager?.container || viewerRef.current?.querySelector('.epub-container');
      let scrollTop = 0;
      let clientHeight = 0;
      let scrollHeight = 0;
      if (container && container.scrollHeight > container.clientHeight + 5) {
        scrollTop = container.scrollTop;
        clientHeight = container.clientHeight;
        scrollHeight = container.scrollHeight;
      } else {
        scrollTop = win.pageYOffset || win.scrollY || doc.documentElement.scrollTop || doc.body.scrollTop || 0;
        clientHeight = win.innerHeight || doc.documentElement.clientHeight || 700;
        scrollHeight = Math.max(doc.body?.scrollHeight || 0, doc.documentElement?.scrollHeight || 0, clientHeight);
      }
      const maxScroll = Math.max(0, scrollHeight - clientHeight);
      return {
        atTop: scrollTop <= 16,
        atBottom: maxScroll <= 0 || scrollTop >= maxScroll - 28
      };
    };

    const onTouchStart = (e) => {
      if (e.touches.length === 1) {
        touchStartX = e.touches[0].screenX;
        touchStartY = e.touches[0].screenY;
        lastTouchX = touchStartX;
        lastTouchY = touchStartY;
        touchStartTime = Date.now();
        touchTriggeredBoundary = false;
        if (readerSettingsRef.current?.readingMode === 'scrolled') {
          const b = getTouchScrollBoundary();
          touchStartedAtBottom = b.atBottom;
          touchStartedAtTop = b.atTop;
        } else {
          touchStartedAtBottom = false;
          touchStartedAtTop = false;
        }

        if (longPressTimer) clearTimeout(longPressTimer);
        const touchTarget = e.touches[0].target;
        longPressTimer = setTimeout(() => {
          const wordEl = touchTarget?.tagName === 'W' ? touchTarget : touchTarget?.closest('w');
          if (wordEl && typeof handleWordRightClickRef.current === 'function') {
            lastLongPressTriggerTimeRef.current = Date.now();
            handleWordRightClickRef.current(wordEl, doc, e);
          }
        }, 550);
      } else if (e.touches.length === 2) {
        if (longPressTimer) clearTimeout(longPressTimer);
        const dist = Math.hypot(
          e.touches[0].pageX - e.touches[1].pageX,
          e.touches[0].pageY - e.touches[1].pageY
        );
        pinchStartDistRef.current = dist;
        baseFontSizeRef.current = currentFontSizeRef.current;
      }
    };

    const resetScrollTop = () => {
      try {
        if (win) win.scrollTo(0, 0);
        if (doc.documentElement) doc.documentElement.scrollTop = 0;
        if (doc.body) doc.body.scrollTop = 0;
      } catch (e) {}
    };

    const onTouchMove = (e) => {
      if (e.touches.length === 1 && longPressTimer) {
        const moveDist = Math.hypot(e.touches[0].screenX - touchStartX, e.touches[0].screenY - touchStartY);
        if (moveDist > 12) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      }
      const isScrolledModeNow = readerSettingsRef.current.readingMode === 'scrolled';
      if (e.touches.length === 1) {
        lastTouchX = e.touches[0].screenX;
        lastTouchY = e.touches[0].screenY;
        if (isScrolledModeNow && !touchTriggeredBoundary) {
          const dy = lastTouchY - touchStartY;
          const dx = lastTouchX - touchStartX;
          // Prevent Android WebView overscroll compositor from firing touchcancel before drag reaches threshold
          const pullingPastBottom = touchStartedAtBottom && dy < -5 && Math.abs(dy) >= Math.abs(dx);
          const pullingPastTop = touchStartedAtTop && dy > 5 && Math.abs(dy) >= Math.abs(dx);
          if ((pullingPastBottom || pullingPastTop) && e.cancelable) {
            e.preventDefault();
          }
          const now = Date.now();
          if (Math.abs(dy) > 36 && Math.abs(dy) > Math.abs(dx) && (now - lastTurnTimeRef.current >= 500)) {
            if (touchStartedAtBottom && dy < -36) {
              touchTriggeredBoundary = true;
              lastTurnTimeRef.current = now;
              advanceToNextChapter();
              return;
            } else if (touchStartedAtTop && dy > 36) {
              touchTriggeredBoundary = true;
              lastTurnTimeRef.current = now;
              retreatToPrevChapter();
              return;
            }
          }
        }
      }
      if (isMobile && e.cancelable && !isScrolledModeNow) {
        e.preventDefault();
      }
      if (e.touches.length === 2 && pinchStartDistRef.current > 0) {
        const dist = Math.hypot(
          e.touches[0].pageX - e.touches[1].pageX,
          e.touches[0].pageY - e.touches[1].pageY
        );
        const ratio = dist / pinchStartDistRef.current;
        const newSize = Math.min(Math.max(Math.round(baseFontSizeRef.current * ratio), 50), 125);
        if (Math.abs(newSize - currentFontSizeRef.current) > 2) {
          updateSetting('fontSize', newSize);
          setDebugMsg(`Font Size: ${Math.round((newSize / 100) * 12)}pt`);
        }
      }
    };

    const getIsRtl = () => {
      return isRtl || ['ar', 'he', 'fa', 'ur'].includes(bookLanguageRef.current) || doc.documentElement?.getAttribute('dir') === 'rtl';
    };

    // On Desktop (!isMobile): Use EPUB.js native 2-column side-by-side paginated layout
    if (!isMobile) {
      turnScreenForwardRef.current = null;
      turnScreenBackwardRef.current = null;
      if (doc.body) {
        doc.body.style.transform = 'none';
        doc.body.style.transition = 'none';
      }

      if (isRetreatingToPrevChapterRef.current) {
        isRetreatingToPrevChapterRef.current = false;
        if (readerSettingsRef.current?.readingMode === 'scrolled') {
          let pinDesktop = true;
          const pinBottomDesktop = () => {
            if (!pinDesktop) return;
            const c = renditionRef.current?.manager?.container || viewerRef.current?.querySelector('.epub-container');
            if (c && c.scrollHeight > c.clientHeight) c.scrollTop = Math.max(0, c.scrollHeight - c.clientHeight);
            setChapterScrollPercent(100);
          };
          let dro = null;
          const stopDesktopPin = () => {
            pinDesktop = false;
            if (dro) { try { dro.disconnect(); } catch (e) {} dro = null; }
            doc.removeEventListener('wheel', stopDesktopPin, true);
            doc.removeEventListener('pointerdown', stopDesktopPin, true);
          };
          if (typeof ResizeObserver !== 'undefined' && doc.body) {
            dro = new ResizeObserver(() => pinBottomDesktop());
            dro.observe(doc.body);
          }
          doc.addEventListener('wheel', stopDesktopPin, { capture: true, passive: true });
          doc.addEventListener('pointerdown', stopDesktopPin, { capture: true, passive: true });
          setTimeout(stopDesktopPin, 2200);
          requestAnimationFrame(() => {
            pinBottomDesktop();
            setTimeout(() => {
              pinBottomDesktop();
              if (doc && doc.documentElement) doc.documentElement.style.visibility = 'visible';
            }, 120);
          });
        } else {
          setTimeout(() => {
            const c = renditionRef.current?.manager?.container || viewerRef.current?.querySelector('.epub-container');
            if (c) {
              c.scrollLeft = Math.max(0, c.scrollWidth - c.clientWidth);
            }
          }, 100);
        }
      }

      // Disable wheel/trackpad scrolling on computer browser
      const onDocWheel = (e) => {
        if (readerSettingsRef.current?.readingMode !== 'scrolled') {
          e.preventDefault();
        }
      };
      doc.addEventListener('wheel', onDocWheel, { passive: false });
      if (win) win.addEventListener('wheel', onDocWheel, { passive: false });

      const onDocScroll = () => {
        if (readerSettingsRef.current?.readingMode !== 'scrolled') {
          if (doc.documentElement && doc.documentElement.scrollTop !== 0) doc.documentElement.scrollTop = 0;
          if (doc.body && doc.body.scrollTop !== 0) doc.body.scrollTop = 0;
          if (win && win.pageYOffset !== 0) win.scrollTo(win.pageXOffset || 0, 0);
        }
      };
      doc.addEventListener('scroll', onDocScroll, { passive: true });
      if (win) win.addEventListener('scroll', onDocScroll, { passive: true });

      return;
    }

    const isScrolledMode = readerSettingsRef.current.readingMode === 'scrolled';

    let currentDiscretePageIndex = 0;
    const iframe = win?.frameElement || doc.defaultView?.frameElement;
    const viewerEl = document.querySelector('.epub-viewer') || viewerRef.current;

    if (isScrolledMode) {
      turnScreenForwardRef.current = null;
      turnScreenBackwardRef.current = null;
      scrollToElementPageRef.current = null;
      goToDiscretePageRef.current = null;
      if (doc.body) {
        doc.body.style.transform = 'none';
        doc.body.style.transition = 'none';
        doc.body.style.overflow = 'visible';
      }

      if (isRetreatingToPrevChapterRef.current) {
        isRetreatingToPrevChapterRef.current = false;
        let pinningActive = true;
        let revealed = false;

        const pinToBottom = () => {
          if (!pinningActive) return;
          const c = renditionRef.current?.manager?.container || viewerRef.current?.querySelector('.epub-container');
          if (iframe && doc?.body) {
            const fullH = doc.body.scrollHeight;
            if (fullH > 200 && Math.abs(fullH - iframe.clientHeight) > 10) {
              iframe.style.height = `${fullH}px`;
              if (iframe.parentElement && iframe.parentElement !== c) {
                iframe.parentElement.style.height = `${fullH}px`;
              }
            }
          }
          if (c && c.scrollHeight > c.clientHeight) {
            c.scrollTop = Math.max(0, c.scrollHeight - c.clientHeight);
          } else if (win) {
            const maxY = Math.max(0, Math.max(doc.body?.scrollHeight || 0, doc.documentElement?.scrollHeight || 0) - (win.innerHeight || 700));
            win.scrollTo(0, maxY);
          }
          setChapterScrollPercent(100);
        };

        const revealChapter = () => {
          if (revealed) return;
          revealed = true;
          pinToBottom();
          requestAnimationFrame(() => {
            pinToBottom();
            if (doc && doc.documentElement) doc.documentElement.style.visibility = 'visible';
          });
        };

        let ro = null;
        const stopPinning = () => {
          if (!pinningActive) return;
          pinningActive = false;
          if (ro) { try { ro.disconnect(); } catch (e) {} ro = null; }
          doc.removeEventListener('touchstart', stopPinning, true);
          doc.removeEventListener('wheel', stopPinning, true);
          doc.removeEventListener('pointerdown', stopPinning, true);
          doc.removeEventListener('load', pinToBottom, true);
        };

        // Keep pinned to 100% as images decode or EPUB.js resizes the iframe, until user interacts
        if (typeof ResizeObserver !== 'undefined' && doc.body) {
          ro = new ResizeObserver(() => pinToBottom());
          ro.observe(doc.body);
        }
        doc.addEventListener('load', pinToBottom, true);
        doc.addEventListener('touchstart', stopPinning, { capture: true, passive: true });
        doc.addEventListener('wheel', stopPinning, { capture: true, passive: true });
        doc.addEventListener('pointerdown', stopPinning, { capture: true, passive: true });
        setTimeout(stopPinning, 2200);

        // Wait briefly for pending images to decode (capped at 320ms) before revealing already at 100%
        const pendingImgs = Array.from(doc.querySelectorAll('img')).filter(img => !img.complete);
        if (pendingImgs.length === 0) {
          requestAnimationFrame(() => {
            pinToBottom();
            setTimeout(revealChapter, 40);
          });
        } else {
          let settled = false;
          const finishWait = () => {
            if (settled) return;
            settled = true;
            revealChapter();
          };
          Promise.all(pendingImgs.map(img => new Promise(res => {
            img.addEventListener('load', res, { once: true });
            img.addEventListener('error', res, { once: true });
          }))).then(finishWait);
          setTimeout(finishWait, 320);
        }
      }

      const handleScrolledSwipeEnd = (diffX, diffY, duration) => {
        if (Math.abs(diffX) < 20 && Math.abs(diffY) < 20) return;
        const now = Date.now();
        if (now - lastTurnTimeRef.current < 500) return;
        const docIsRtl = getIsRtl();
        if (Math.abs(diffX) > 40 && Math.abs(diffX) > Math.abs(diffY) && duration < 600) {
          lastTurnTimeRef.current = now;
          if (docIsRtl) {
            if (diffX > 0) advanceToNextChapter();
            else retreatToPrevChapter();
          } else {
            if (diffX < 0) advanceToNextChapter();
            else retreatToPrevChapter();
          }
          return;
        }
        if (Math.abs(diffY) > 45 && Math.abs(diffY) > Math.abs(diffX) && duration < 900) {
          if (touchStartedAtBottom && diffY < -45) {
            lastTurnTimeRef.current = now;
            advanceToNextChapter();
          } else if (touchStartedAtTop && diffY > 45) {
            lastTurnTimeRef.current = now;
            retreatToPrevChapter();
          }
        }
      };

      const onScrolledTouchEnd = (e) => {
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        if (!touchTriggeredBoundary && e.changedTouches.length === 1) {
          const diffX = e.changedTouches[0].screenX - touchStartX;
          const diffY = e.changedTouches[0].screenY - touchStartY;
          handleScrolledSwipeEnd(diffX, diffY, Date.now() - touchStartTime);
        }
        touchTriggeredBoundary = false;
        pinchStartDistRef.current = 0;
      };

      const onScrolledTouchCancel = () => {
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        if (!touchTriggeredBoundary) {
          handleScrolledSwipeEnd(lastTouchX - touchStartX, lastTouchY - touchStartY, Date.now() - touchStartTime);
        }
        touchTriggeredBoundary = false;
        pinchStartDistRef.current = 0;
      };

      doc.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
      doc.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
      doc.addEventListener('touchend', onScrolledTouchEnd, { capture: true, passive: true });
      doc.addEventListener('touchcancel', onScrolledTouchCancel, { capture: true, passive: true });
      return;
    }

    const getPageHeight = () => {
      // Prioritize directly measured container/iframe height if available
      const measuredH = viewerEl?.clientHeight || iframe?.clientHeight || win?.innerHeight || 0;
      if (measuredH > 200 && measuredH < 2500) {
        return measuredH;
      }
      // Fallback: Calculate true dynamic visible viewport height from ParentH (723px on OBOOK OS)
      const parentH = win?.parent?.innerHeight || (typeof window !== 'undefined' ? window.innerHeight : 0) || 723;
      const visibleScreenH = (parentH > 200 && parentH < 2500) ? parentH - 70 : 640;
      return Math.max(visibleScreenH, 350);
    };

    const getTrueTextHeight = () => {
      const bodyRect = doc.body?.getBoundingClientRect();
      const bodyTop = bodyRect?.top || 0;
      let maxBottom = 0;

      const elements = doc.body?.querySelectorAll('p, h1, h2, h3, h4, h5, h6, span.src, blockquote, img, section, div') || [];
      for (let i = 0; i < elements.length; i++) {
        const r = elements[i].getBoundingClientRect();
        if (r.height > 0 && r.width > 0) {
          const bottom = Math.round(r.bottom - bodyTop);
          if (bottom > maxBottom) maxBottom = bottom;
        }
      }
      return Math.max(maxBottom, 400);
    };

    let cachedPageOffsetsKey = '';
    let cachedPageOffsetsVal = null;

    const getPageOffsets = (forceRecalc = false) => {
      const pageH = getPageHeight();
      const bodyScrollH = doc.body?.scrollHeight || 0;
      const layoutVer = doc.documentElement?.dataset?.beLayoutVer || '';
      const cacheKey = `${pageH}|${bodyScrollH}|${layoutVer}`;
      if (!forceRecalc && cachedPageOffsetsVal && cachedPageOffsetsKey === cacheKey) {
        return cachedPageOffsetsVal;
      }

      // Reduced step size: 1 full visible screen of text minus 85px overlap
      // 85px overlap ensures at least one line from the previous page remains visible at the top of the next page for continuity
      const overlap = 85;
      const stepSize = Math.max(pageH - overlap, 250);
      const contentH = Math.max(getTrueTextHeight(), bodyScrollH, doc.documentElement?.scrollHeight || 0, 500);

      const offsets = [0];
      let currentY = 0;

      for (let step = 0; step < 500; step++) {
        if (currentY + stepSize >= contentH) break;
        currentY += stepSize;
        if (currentY + 30 < contentH) {
          offsets.push(currentY);
        } else {
          break;
        }
      }

      cachedPageOffsetsKey = cacheKey;
      cachedPageOffsetsVal = offsets;
      return offsets;
    };



    const isEinkDevice = typeof window !== 'undefined' && (
      (window.navigator && window.navigator.userAgent && /OBOOK|EINK|BOYUE|MEEBOOK|ONYX|NOOK|KINDLE/i.test(navigator.userAgent)) ||
      (window.AndroidNativeFileBridge !== undefined) ||
      (window.screen && window.screen.colorDepth <= 16)
    );

    const offsets = getPageOffsets();

    if (!isScrolledMode && initialPageIndexRef.current !== null && initialPageIndexRef.current > 0 && offsets.length > initialPageIndexRef.current) {
      currentDiscretePageIndex = initialPageIndexRef.current;
      initialPageIndexRef.current = null;
      const targetY = offsets[currentDiscretePageIndex];
      if (doc.body) {
        doc.body.style.transition = 'none';
        doc.body.style.transform = `translateY(-${targetY}px)`;
        if (isEinkDevice) {
          win.scrollTo(0, 0);
          if (doc.documentElement) doc.documentElement.scrollTop = 0;
          if (doc.body) doc.body.scrollTop = 0;
        }
      }
    } else if (!isScrolledMode && isRetreatingToPrevChapterRef.current && offsets.length > 0) {
      isRetreatingToPrevChapterRef.current = false;
      initialPageIndexRef.current = null;
      currentDiscretePageIndex = offsets.length - 1;
      const targetY = offsets[currentDiscretePageIndex];
      if (doc.body) {
        doc.body.style.transition = 'none';
        doc.body.style.transform = `translateY(-${targetY}px)`;
        if (isEinkDevice) {
          win.scrollTo(0, 0);
          if (doc.documentElement) doc.documentElement.scrollTop = 0;
          if (doc.body) doc.body.scrollTop = 0;
        }
      }
      setDebugMsg(`Retreated to Prev Chapter Pg ${currentDiscretePageIndex + 1}/${offsets.length}`);
    } else if (!isScrolledMode) {
      initialPageIndexRef.current = null;
      if (doc.body) doc.body.style.transform = 'translateY(0px)';
    }

    const syncPageInfo = (precomputedOffsets = null) => {
      const currentOffsets = Array.isArray(precomputedOffsets) ? precomputedOffsets : getPageOffsets();
      const total = Math.max(currentOffsets.length, 1);
      if (currentDiscretePageIndex >= total) {
        currentDiscretePageIndex = total - 1;
        const targetY = currentOffsets[currentDiscretePageIndex];
        if (doc.body) {
          doc.body.style.transition = 'none';
          doc.body.style.transform = `translateY(-${targetY}px)`;
        }
      }
      currentPageIndexRef.current = currentDiscretePageIndex;
      const curr = Math.min(Math.max(currentDiscretePageIndex + 1, 1), total);
      setChapterPageInfo({ current: curr, total });

      let currentCfi = null;
      try {
        const targetY = currentOffsets[currentDiscretePageIndex] || 0;
        const el = doc.elementFromPoint(win.innerWidth / 2, Math.min(targetY + 40, (doc.body?.scrollHeight || 800) - 10));
        const targetEl = el?.closest('span.src, [data-elem-index], p, h1, h2, h3, h4, h5, h6') || el;
        if (targetEl && typeof contents.cfiFromElement === 'function') {
          currentCfi = contents.cfiFromElement(targetEl);
        }
      } catch (e) {}

      try {
        saveBookLocation(bookId, {
          cfi: currentCfi || lastRelocatedCfiRef.current || '',
          href: contents.spineItem?.href || lastActiveHrefRef.current || '',
          pageIndex: currentDiscretePageIndex,
          totalPages: total
        });
      } catch (saveErr) {
        console.warn("Failed to save book location in syncPageInfo:", saveErr);
      }
    };

    updateDiscretePageRef.current = syncPageInfo;
    goToDiscretePageRef.current = (targetIdx) => {
      if (!doc.body) return;
      const currentOffsets = getPageOffsets();
      if (!currentOffsets.length) return;
      const clampedIdx = Math.min(Math.max(Number(targetIdx) || 0, 0), currentOffsets.length - 1);
      currentDiscretePageIndex = clampedIdx;
      const targetY = currentOffsets[currentDiscretePageIndex];
      doc.body.style.transition = 'none';
      doc.body.style.transform = `translateY(-${targetY}px)`;
      if (isEinkDevice) {
        win.scrollTo(0, 0);
        if (doc.documentElement) doc.documentElement.scrollTop = 0;
        if (doc.body) doc.body.scrollTop = 0;
      }
      syncPageInfo();
    };
    scrollToElementPageRef.current = (targetEl) => {
      if (!targetEl || !doc.body) return;
      const bodyRect = doc.body.getBoundingClientRect();
      const elRect = targetEl.getBoundingClientRect();
      const elTopInBody = elRect.top - bodyRect.top;
      const elBottomInBody = elRect.bottom - bodyRect.top;
      const currentOffsets = getPageOffsets();
      const pageH = getPageHeight();
      const currStart = currentOffsets[currentDiscretePageIndex] || 0;
      const currEnd = currStart + pageH - 24;

      if (elBottomInBody > currEnd || elTopInBody < currStart) {
        let targetIdx = 0;
        for (let i = 0; i < currentOffsets.length; i++) {
          if (currentOffsets[i] <= elTopInBody + 12) {
            targetIdx = i;
          } else {
            break;
          }
        }
        if (targetIdx !== currentDiscretePageIndex && targetIdx < currentOffsets.length) {
          currentDiscretePageIndex = targetIdx;
          const targetY = currentOffsets[currentDiscretePageIndex];
          doc.body.style.transition = 'none';
          doc.body.style.transform = `translateY(-${targetY}px)`;
          if (isEinkDevice) {
            win.scrollTo(0, 0);
            if (doc.documentElement) doc.documentElement.scrollTop = 0;
            if (doc.body) doc.body.scrollTop = 0;
          }
          syncPageInfo();
        }
      }
    };
    syncPageInfo();
    if (pendingConcordanceHighlightRef.current) {
      setTimeout(() => {
        applyPendingConcordanceHighlight(contents);
      }, 60);
    }

    const turnScreenForward = (gestureInfo = "") => {
      const now = Date.now();
      if (now - lastTurnTimeRef.current < 450) return;
      lastTurnTimeRef.current = now;

      setFloatingTranslation(null);
      resetScrollTop();
      const pageH = getPageHeight();
      const contentH = Math.max(doc.body?.scrollHeight || 0, doc.documentElement?.scrollHeight || 0, 600);
      const offsets = getPageOffsets();
      const totalPages = offsets.length;

      if (currentDiscretePageIndex + 1 < totalPages) {
        currentDiscretePageIndex++;
        const targetY = offsets[currentDiscretePageIndex];
        if (doc.body) {
          doc.body.style.transition = 'none';
          doc.body.style.transform = `translateY(-${targetY}px)`;
          if (isEinkDevice) {
            win.scrollTo(0, 0);
            if (doc.documentElement) doc.documentElement.scrollTop = 0;
          }
        }
        setDebugMsg(`Pg ${currentDiscretePageIndex + 1}/${totalPages} | Y:-${targetY}px | ViewH:${pageH}px | DocH:${contentH}px | ParentH:${win?.parent?.innerHeight || 'null'} | Offsets:[${offsets.slice(0, 6).join(',')}]`);
        syncPageInfo(offsets);
      } else {
        setDebugMsg(`End of Chapter (Pg ${currentDiscretePageIndex + 1}/${totalPages}) -> Advancing Chapter`);
        advanceToNextChapter();
      }
    };

    const turnScreenBackward = (gestureInfo = "") => {
      const now = Date.now();
      if (now - lastTurnTimeRef.current < 450) return;
      lastTurnTimeRef.current = now;

      setFloatingTranslation(null);
      resetScrollTop();
      const pageH = getPageHeight();
      const contentH = Math.max(doc.body?.scrollHeight || 0, doc.documentElement?.scrollHeight || 0, 600);
      const offsets = getPageOffsets();
      const totalPages = offsets.length;

      if (currentDiscretePageIndex > 0) {
        currentDiscretePageIndex--;
        const targetY = offsets[currentDiscretePageIndex];
        if (doc.body) {
          doc.body.style.transition = 'none';
          doc.body.style.transform = `translateY(-${targetY}px)`;
          if (isEinkDevice) {
            win.scrollTo(0, 0);
            if (doc.documentElement) doc.documentElement.scrollTop = 0;
          }
        }
        setDebugMsg(`Pg ${currentDiscretePageIndex + 1}/${totalPages} | Y:-${targetY}px | ViewH:${pageH}px | DocH:${contentH}px | ParentH:${win?.parent?.innerHeight || 'null'} | Offsets:[${offsets.slice(0, 6).join(',')}]`);
        syncPageInfo(offsets);
      } else {
        setDebugMsg(`Top of Chapter (Pg ${currentDiscretePageIndex + 1}/${totalPages}) -> Retreating Chapter`);
        retreatToPrevChapter();
      }
    };

    const handleSwipeGesture = (diffX, diffY, duration) => {
      const docIsRtl = getIsRtl();
      const gestureTag = `[Swipe dX:${Math.round(diffX)} dY:${Math.round(diffY)} RTL:${docIsRtl}]`;
      const isScrolledModeNow = readerSettingsRef.current.readingMode === 'scrolled';

      if (isScrolledModeNow) {
        const now = Date.now();
        // Horizontal swipe still switches chapters
        if (Math.abs(diffX) > 40 && Math.abs(diffX) > Math.abs(diffY) && duration < 600) {
          if (now - lastTurnTimeRef.current < 500) return;
          lastTurnTimeRef.current = now;
          if (docIsRtl) {
            if (diffX > 0) advanceToNextChapter();
            else retreatToPrevChapter();
          } else {
            if (diffX < 0) advanceToNextChapter();
            else retreatToPrevChapter();
          }
          return;
        }
        // Vertical pull-again when already stopped at bottom/top of chapter
        if (Math.abs(diffY) > 45 && Math.abs(diffY) > Math.abs(diffX) && duration < 900) {
          if (now - lastTurnTimeRef.current < 500) return;
          if (touchStartedAtBottom && diffY < -45) {
            lastTurnTimeRef.current = now;
            advanceToNextChapter();
          } else if (touchStartedAtTop && diffY > 45) {
            lastTurnTimeRef.current = now;
            retreatToPrevChapter();
          }
        }
        return;
      }

      // Vertical swipe: Swipe Up -> Next Page, Swipe Down -> Prev Page
      if (Math.abs(diffY) > 30 && Math.abs(diffY) > Math.abs(diffX) && duration < 600) {
        if (diffY < 0) {
          // Swipe up (diffY negative): next page
          turnScreenForward(gestureTag);
        } else {
          // Swipe down (diffY positive): prev page
          turnScreenBackward(gestureTag);
        }
        return;
      }

      if (Math.abs(diffX) > 30 && Math.abs(diffX) > Math.abs(diffY) && duration < 600) {
        if (docIsRtl) {
          // RTL (Arabic): Swiping Right goes Next Screen, Swiping Left goes Prev Screen
          if (diffX > 0) {
            turnScreenForward(gestureTag);
          } else {
            turnScreenBackward(gestureTag);
          }
        } else {
          // LTR (German/English): Swiping Left goes Next Screen, Swiping Right goes Prev Screen
          if (diffX < 0) {
            turnScreenForward(gestureTag);
          } else {
            turnScreenBackward(gestureTag);
          }
        }
      }
    };

    const onTouchEnd = (e) => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      if (!touchTriggeredBoundary && e.changedTouches.length === 1) {
        const touchEndX = e.changedTouches[0].screenX;
        const touchEndY = e.changedTouches[0].screenY;
        const diffX = touchEndX - touchStartX;
        const diffY = touchEndY - touchStartY;
        const duration = Date.now() - touchStartTime;
        handleSwipeGesture(diffX, diffY, duration);
      }
      touchTriggeredBoundary = false;
      pinchStartDistRef.current = 0;
    };

    const onTouchCancel = () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      if (!touchTriggeredBoundary && readerSettingsRef.current?.readingMode === 'scrolled') {
        const diffX = lastTouchX - touchStartX;
        const diffY = lastTouchY - touchStartY;
        const duration = Date.now() - touchStartTime;
        handleSwipeGesture(diffX, diffY, duration);
      }
      touchTriggeredBoundary = false;
      pinchStartDistRef.current = 0;
    };

    doc.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    doc.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
    doc.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    doc.addEventListener('touchcancel', onTouchCancel, { capture: true, passive: true });

    turnScreenForwardRef.current = turnScreenForward;
    turnScreenBackwardRef.current = turnScreenBackward;
  };

  const advanceToNextChapter = () => {
    const allSpine = bookRef.current?.spine?.spineItems || [];
    if (allSpine.length === 0) return;
    const locStart = renditionRef.current?.currentLocation()?.start;
    const currentHref = locStart?.href || lastActiveHrefRef.current || '';
    let currentIndex = typeof locStart?.index === 'number' ? locStart.index : -1;
    if (currentIndex === -1 && currentHref) {
      currentIndex = allSpine.findIndex(item =>
        item.href === currentHref || normalizeHref(item.href) === normalizeHref(currentHref)
      );
    }
    if (currentIndex !== -1 && currentIndex < allSpine.length - 1) {
      const nextItem = allSpine[currentIndex + 1];
      if (nextItem?.href) {
        setDebugMsg(`Advancing to Chapter ${currentIndex + 2}...`);
        const iframe = viewerRef.current?.querySelector('iframe');
        if (iframe?.contentDocument?.body) {
          iframe.contentDocument.body.style.transform = 'translateY(0px)';
        }
        const container = renditionRef.current?.manager?.container || viewerRef.current?.querySelector('.epub-container');
        if (container) container.scrollTop = 0;
        setChapterScrollPercent(0);
        updateActiveChapterTitle(nextItem.href);
        renditionRef.current?.display(nextItem.href);
      }
    }
  };

  const retreatToPrevChapter = () => {
    const allSpine = bookRef.current?.spine?.spineItems || [];
    if (allSpine.length === 0) return;
    const locStart = renditionRef.current?.currentLocation()?.start;
    const currentHref = locStart?.href || lastActiveHrefRef.current || '';
    let currentIndex = typeof locStart?.index === 'number' ? locStart.index : -1;
    if (currentIndex === -1 && currentHref) {
      currentIndex = allSpine.findIndex(item =>
        item.href === currentHref || normalizeHref(item.href) === normalizeHref(currentHref)
      );
    }
    if (currentIndex > 0) {
      const prevItem = allSpine[currentIndex - 1];
      if (prevItem?.href) {
        isRetreatingToPrevChapterRef.current = true;
        setDebugMsg(`Retreating to Chapter ${currentIndex}...`);
        const isScrolledNow = readerSettingsRef.current?.readingMode === 'scrolled';
        if (!isScrolledNow) {
          const container = renditionRef.current?.manager?.container || viewerRef.current?.querySelector('.epub-container');
          if (container) container.scrollTop = 0;
          setChapterScrollPercent(0);
        } else {
          setChapterScrollPercent(100);
        }
        updateActiveChapterTitle(prevItem.href);
        const dispPromise = renditionRef.current?.display(prevItem.href);
        if (isScrolledNow && dispPromise && typeof dispPromise.then === 'function') {
          dispPromise.then(() => {
            let active = true;
            const getContainer = () => renditionRef.current?.manager?.container || viewerRef.current?.querySelector('.epub-container');
            const pinBottomNow = () => {
              if (!active) return;
              const c = getContainer();
              const iframe = viewerRef.current?.querySelector('iframe');
              const d = iframe?.contentDocument;
              if (iframe && d?.body) {
                const fullH = d.body.scrollHeight;
                if (fullH > 200 && Math.abs(fullH - iframe.clientHeight) > 10) {
                  iframe.style.height = `${fullH}px`;
                  if (iframe.parentElement && iframe.parentElement !== c) {
                    iframe.parentElement.style.height = `${fullH}px`;
                  }
                }
              }
              if (c && c.scrollHeight > c.clientHeight) {
                c.scrollTop = Math.max(0, c.scrollHeight - c.clientHeight);
                setChapterScrollPercent(100);
              }
            };
            const revealDoc = () => {
              const iframe = viewerRef.current?.querySelector('iframe');
              const d = iframe?.contentDocument;
              if (d && d.documentElement) d.documentElement.style.visibility = 'visible';
            };
            let ro = null;
            const stopPin = () => {
              if (!active) return;
              active = false;
              if (ro) { try { ro.disconnect(); } catch (e) {} ro = null; }
              const c = getContainer();
              if (c) {
                c.removeEventListener('touchstart', stopPin, true);
                c.removeEventListener('wheel', stopPin, true);
                c.removeEventListener('pointerdown', stopPin, true);
              }
              const d = viewerRef.current?.querySelector('iframe')?.contentDocument;
              if (d) {
                d.removeEventListener('touchstart', stopPin, true);
                d.removeEventListener('wheel', stopPin, true);
                d.removeEventListener('pointerdown', stopPin, true);
              }
            };
            const c = getContainer();
            if (c) {
              c.addEventListener('touchstart', stopPin, { capture: true, passive: true });
              c.addEventListener('wheel', stopPin, { capture: true, passive: true });
              c.addEventListener('pointerdown', stopPin, { capture: true, passive: true });
              if (typeof ResizeObserver !== 'undefined') {
                ro = new ResizeObserver(() => pinBottomNow());
                const iframe = c.querySelector('iframe');
                if (iframe?.contentDocument?.body) ro.observe(iframe.contentDocument.body);
              }
            }
            const d = viewerRef.current?.querySelector('iframe')?.contentDocument;
            if (d) {
              d.addEventListener('touchstart', stopPin, { capture: true, passive: true });
              d.addEventListener('wheel', stopPin, { capture: true, passive: true });
              d.addEventListener('pointerdown', stopPin, { capture: true, passive: true });
            }
            pinBottomNow();
            requestAnimationFrame(() => {
              pinBottomNow();
              revealDoc();
            });
            setTimeout(pinBottomNow, 120);
            setTimeout(pinBottomNow, 350);
            setTimeout(pinBottomNow, 700);
            setTimeout(pinBottomNow, 1200);
            setTimeout(stopPin, 2500);
          }).catch(() => {});
        }
      }
    }
  };

  const next = () => {
    setFloatingTranslation(null);
    if (isMobile && turnScreenForwardRef.current) {
      turnScreenForwardRef.current();
    } else if (renditionRef.current) {
      setDebugMsg("Turning to next page...");
      renditionRef.current.next().then(() => {
        const loc = renditionRef.current?.currentLocation();
        setDebugMsg(`At: ${loc?.start?.cfi?.substring(0, 25) || 'next page'}`);
      }).catch(err => {
        console.warn("Navigation error:", err);
      });
    }
  };

  const prev = () => {
    setFloatingTranslation(null);
    if (isMobile && turnScreenBackwardRef.current) {
      turnScreenBackwardRef.current();
    } else if (renditionRef.current) {
      setDebugMsg("Turning to prev page...");
      renditionRef.current.prev().then(() => {
        const loc = renditionRef.current?.currentLocation();
        setDebugMsg(`At: ${loc?.start?.cfi?.substring(0, 25) || 'prev page'}`);
      }).catch(err => {
        console.warn("Navigation error:", err);
      });
    }
  };
  const orderedDictSlides = normalizeSlideOrder(readerSettings.dictSlideOrder, DEFAULT_DICT_SLIDES);

  const renderWordAnalysisTabs = () => {
    const localizedShort = {
      dict: tr('reader.tab_examples'),
      concordance: tr('reader.tab_concord'),
      localdict: tr('reader.tab_dict'),
      explain: tr('reader.tab_ai'),
      inflect: tr('reader.tab_inflect'),
    };
    return (
    <div className="wa-tabs-bar" role="tablist" aria-label="Word Analysis Tabs">
      {orderedDictSlides.map((slideId) => {
        const isActive = dictPanelMode === slideId;
        const label = localizedShort[slideId] || DICT_TAB_SHORT_LABELS[slideId] || DICT_SLIDE_LABELS[slideId] || slideId;
        return (
          <div key={slideId} className={`wa-tab-group ${slideId === 'localdict' ? 'is-dict-tab' : ''}`}>
            <button
              type="button"
              role="tab"
              data-wa-tab={slideId}
              aria-selected={isActive}
              className={`wa-tab-btn ${isActive ? 'active' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                selectDictTab(slideId);
              }}
              title={DICT_SLIDE_LABELS[slideId] || label}
            >
              {label}
            </button>
            {slideId === 'localdict' && (
              <button
                type="button"
                className="wa-dict-gear-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setDictManagerReason(null);
                  setIsDictManagerOpen(true);
                }}
                title="Download or Manage Offline Dictionaries"
                aria-label="Download or Manage Offline Dictionaries"
              >
                ⚙
              </button>
            )}
          </div>
        );
      })}
    </div>
    );
  };

  const renderOfflineDictView = () => {
    const offline = dictionaryData?.offlineDict;
    const srcL = (dictionaryData?.from || bookLanguage || 'de').toLowerCase();
    const tgtL = (dictionaryData?.to || targetLanguage || 'en').toLowerCase();
    const pairLabel = formatPairLabel(srcL, tgtL);

    if (offline?.loading) {
      return <div className="dict-loader">{tr('reader.wa_searching_dict')}</div>;
    }

    if (!offline || !offline.installed) {
      return (
        <div className="offline-dict-empty">
          <div className="offline-dict-empty-icon">📖</div>
          <h4>{tr('reader.wa_no_dict_title', { pair: pairLabel })}</h4>
          <p>
            {tr('reader.wa_no_dict_desc', { pair: pairLabel })}
          </p>
          <div className="offline-dict-empty-actions">
            <button
              type="button"
              className="offline-dict-primary-btn"
              onClick={() => {
                setDictManagerReason(null);
                setIsDictManagerOpen(true);
              }}
            >
              {tr('reader.wa_download_dict')}
            </button>
            <button
              type="button"
              className="offline-dict-secondary-btn"
              onClick={() => selectDictTab('explain')}
            >
              {tr('reader.wa_open_ai')}
            </button>
          </div>
        </div>
      );
    }

    if (!offline.found || !Array.isArray(offline.entries) || offline.entries.length === 0) {
      return (
        <div className="offline-dict-empty">
          <div className="offline-dict-headword-row" style={{ justifyContent: 'center', marginBottom: '8px' }}>
            <span className="source-word">{dictionaryData.word}</span>
            <button className="speak-btn" onClick={() => speakWord(dictionaryData.word, dictionaryData.from)}>🔊</button>
          </div>
          <p>
            {tr('reader.wa_not_found_in')} <strong>{offline.dict?.name || tr('reader.wa_your_offline_dict')}</strong>.
          </p>
          <div className="offline-dict-empty-actions">
            <button type="button" className="offline-dict-primary-btn" onClick={() => selectDictTab('explain')}>
              {tr('reader.wa_ask_ai')}
            </button>
            <button type="button" className="offline-dict-secondary-btn" onClick={() => selectDictTab('dict')}>
              {tr('reader.wa_check_examples')}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="offline-dict-content">
        {offline.entries.map((entry, entryIdx) => (
          <div key={`${entry.headword}-${entryIdx}`} className="offline-dict-entry">
            <div className="offline-dict-headword-row">
              <span className="source-word">{entry.headword}</span>
              <button className="speak-btn" onClick={() => speakWord(entry.headword, dictionaryData.from)}>🔊</button>
              {entry.ipa && <span className="offline-dict-ipa">/{entry.ipa.replace(/^\/|\/$/g, '')}/</span>}
              {entry.matchedViaInflection && (
                <span className="offline-dict-inflection-tag">{tr('reader.wa_form_of')} {entry.headword}</span>
              )}
            </div>
            <div className="offline-dict-senses">
              {(entry.senses || []).map((sense, sIdx) => {
                const pos = Array.isArray(sense) ? sense[0] : (sense.pos || '');
                const glosses = Array.isArray(sense) ? (sense[1] || []) : (sense.glosses || []);
                return (
                  <div key={sIdx} className="offline-dict-pos-group">
                    {pos && <span className="offline-dict-pos-badge">{pos}</span>}
                    <ol className="offline-dict-gloss-list">
                      {glosses.map((g, gIdx) => (
                        <li key={gIdx}>{g}</li>
                      ))}
                    </ol>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        <div className="offline-dict-source-footer">
          <span>{offline.dict?.name} · {tr('reader.wa_offline')}</span>
          <button
            type="button"
            className="offline-dict-change-link"
            onClick={() => {
              setDictManagerReason(null);
              setIsDictManagerOpen(true);
            }}
          >
            {tr('reader.wa_manage')}
          </button>
        </div>
        {renderDictFollowUpThread('localdict')}
      </div>
    );
  };

  const renderConcordanceView = (closeOnSelect = false) => (
    <div className="concordance-pane" style={{ height: '100%', overflowY: 'auto', padding: '10px 15px' }}>
      <div className="concordance-view">
        <div className="concordance-header" style={{ marginBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <h4 style={{ margin: '0 0 4px 0' }}>
              {concordanceIsReversed ? `${tr('reader.wa_reverse_concord')} ` : `${tr('reader.wa_lemma_context')} `}
              <code className="lemma-tag">{activeLemma || dictionaryData.word}</code>
            </h4>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span
                style={{
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  padding: '2px 7px',
                  borderRadius: '999px',
                  background: concordanceIsReversed ? 'rgba(139, 92, 246, 0.14)' : 'rgba(59, 130, 246, 0.12)',
                  color: concordanceIsReversed ? '#7c3aed' : 'var(--color-primary)',
                  border: `1px solid ${concordanceIsReversed ? 'rgba(139, 92, 246, 0.3)' : 'rgba(180, 75, 42, 0.22)'}`,
                }}
              >
                {concordanceIsReversed
                  ? `${targetLanguage.toUpperCase()} → ${bookLanguage.toUpperCase()}`
                  : `${bookLanguage.toUpperCase()} → ${targetLanguage.toUpperCase()}`}
              </span>
              {concordanceOverride && selectedWordId && (
                <button
                  type="button"
                  onClick={() => setConcordanceOverride(null)}
                  title="Return to currently selected word in book"
                  style={{
                    fontSize: '0.68rem',
                    fontWeight: 600,
                    padding: '2px 7px',
                    borderRadius: '6px',
                    background: 'transparent',
                    color: 'inherit',
                    border: '1px solid var(--glass-border)',
                    cursor: 'pointer',
                    opacity: 0.85,
                  }}
                >
                  {tr('reader.wa_reset')}
                </button>
              )}
            </div>
          </div>
          <span className="concordance-count" style={{ fontSize: '0.78rem', opacity: 0.7 }}>{tr('reader.wa_occurrences_found', { count: concordanceRows.length })}</span>
          {mappedTargetWords.length > 0 && (
            <div className="mapped-translations-list" style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
              <span style={{ fontSize: '0.72rem', opacity: 0.7, fontWeight: 'bold' }}>
                {concordanceIsReversed ? tr('reader.wa_source_words') : tr('reader.wa_translations')}
              </span>
              {mappedTargetWords.map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="translation-pill"
                  onClick={() => {
                    const firstToken = String(item.word || '').trim().split(/\s+/)[0] || item.word;
                    setConcordanceOverride({
                      lemma: firstToken.toLowerCase(),
                      isSource: concordanceIsReversed, // Flip direction: clicking a translation pill reverses; clicking a source pill returns forward!
                      displayWord: firstToken,
                    });
                  }}
                  style={{
                    fontSize: '0.68rem',
                    padding: '3px 9px',
                    borderRadius: '12px',
                    background: concordanceIsReversed ? 'rgba(139, 92, 246, 0.1)' : 'rgba(59, 130, 246, 0.08)',
                    border: `1px solid ${concordanceIsReversed ? 'rgba(139, 92, 246, 0.25)' : 'rgba(59, 130, 246, 0.2)'}`,
                    color: concordanceIsReversed ? '#7c3aed' : 'var(--color-primary)',
                    fontWeight: '600',
                    cursor: 'pointer',
                  }}
                  title={
                    concordanceIsReversed
                      ? `${item.count} occurrences — click to inspect this source word`
                      : `${item.count} occurrences — click to reverse concordance for "${item.word}"`
                  }
                >
                  {item.word} <span style={{ opacity: 0.65, fontSize: '0.62rem', fontWeight: 'normal' }}>({item.count})</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="concordance-list-scroll">
          {concordanceRows.length === 0 ? (
            <div className="concordance-empty" style={{ textAlign: 'center', padding: '30px 15px', color: 'var(--text-muted)' }}>
              {tr('reader.wa_concord_empty')}
            </div>
          ) : (
            concordanceRows.map((row, idx) => {
              const isRowSource = row.id.startsWith('s_');
              return (
                <div
                  key={idx}
                  className={`concordance-row ${row.isActive ? 'active' : ''}`}
                  onClick={() => {
                    handleConcordanceClick(row.id);
                    if (closeOnSelect) resetDictionaryToPlaceholder();
                  }}
                  title="Click to jump to this word in the reader"
                  style={{ padding: '10px', marginBottom: '8px', borderRadius: '8px', border: '1px solid var(--glass-border)', background: 'rgba(0,0,0,0.02)' }}
                >
                  <span className="chapter-badge" style={{ float: 'right', fontSize: '0.65rem', padding: '2px 6px', borderRadius: '4px', backgroundColor: 'rgba(0,0,0,0.15)', border: '1px solid var(--glass-border)', opacity: 0.8, color: 'var(--color-primary)', fontWeight: 'bold' }}>
                    Ch. {row.chapterIndex + 1}
                  </span>
                  <div className="concordance-context source-context">
                    <span className="lang-label" style={{ fontWeight: 'bold', marginRight: '6px', fontSize: '0.75rem', opacity: 0.7 }}>
                      {isRowSource ? bookLanguage.toUpperCase() : targetLanguage.toUpperCase()}:
                    </span>
                    ... {row.before} <span className="concordance-mark">{row.word}</span> {row.after} ...
                  </div>
                  {row.targetWord && (
                    <div className="concordance-context target-context" style={{ marginTop: '6px', borderTop: '1px dashed var(--glass-border)', paddingTop: '6px', opacity: 0.85 }}>
                      <span className="lang-label" style={{ fontWeight: 'bold', marginRight: '6px', fontSize: '0.75rem', color: 'var(--color-primary)' }}>
                        {isRowSource ? targetLanguage.toUpperCase() : bookLanguage.toUpperCase()}:
                      </span>
                      ... {row.targetBefore} <span className="concordance-mark target-mark" style={{ backgroundColor: 'rgba(180, 75, 42, 0.14)', borderColor: 'rgba(59, 130, 246, 0.3)' }}>{row.targetWord}</span> {row.targetAfter} ...
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
        {renderDictFollowUpThread('concordance')}
      </div>
    </div>
  );

  const renderExamplesView = () => {
    if (isDictLoading || dictionaryData.isExamplesLoading) {
      return <div className="dict-loader">{tr('reader.wa_loading_examples')}</div>;
    }
    if (!dictionaryData.examplesLoaded && (!dictionaryData.examples || dictionaryData.examples.length === 0)) {
      return (
        <div className="dict-loader" onClick={() => handleExamplesFetch()} style={{ cursor: 'pointer', padding: '24px' }}>
          {tr('reader.wa_tap_examples')}
        </div>
      );
    }
    if (dictionaryData.error) {
      return (
        <div className="dict-error" style={{ padding: '24px', textAlign: 'center' }}>
          <div style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '8px' }}>{dictionaryData.error}</div>
          <div style={{ fontSize: '0.85rem', opacity: 0.8, marginBottom: '16px' }}>
            {tr('reader.wa_no_examples_for', { word: dictionaryData.word })}
          </div>
          <button
            className="btn"
            onClick={() => selectDictTab('explain')}
            style={{ background: 'var(--color-primary, #3b82f6)', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}
          >
            {tr('reader.wa_open_ai')}
          </button>
        </div>
      );
    }
    return (
      <div className="dict-scroll-area">
        <div className="dict-section">
          <div className="definition-line">
            <span className="source-word">{dictionaryData.word}</span>
            <button className="speak-btn" onClick={() => speakWord(dictionaryData.word, dictionaryData.from)}>
              🔊
            </button>
            <span className="gloss-arrow">&rarr;</span>
            <span className="main-translation">{translationStats.mostFrequent || dictionaryData.definition}</span>
          </div>
          {dictionaryData.alternatives && dictionaryData.alternatives.length > 0 && (
            <div className="alternatives">
              <span>{dictionaryData.alternatives.join(', ')}</span>
            </div>
          )}
          {translationStats.list.length > 0 && (
            <div className="translation-filter-bar">
              <span className="filter-label">{tr('reader.wa_translations')}</span>
              <button
                className={`translation-pill ${activeTranslationFilter === 'All' ? 'active' : ''}`}
                onClick={() => handleTranslationFilterClick('All')}
              >
                {tr('reader.wa_all')}
              </button>
              {translationStats.list.map(([trWord, count]) => (
                <button
                  key={trWord}
                  className={`translation-pill ${activeTranslationFilter === trWord ? 'active' : ''}`}
                  onClick={() => handleTranslationFilterClick(trWord)}
                >
                  {trWord} ({count})
                </button>
              ))}
            </div>
          )}
          {availableInflections.length > 0 && (
            <div className="inflection-filter-bar">
              <span className="filter-label">{tr('reader.wa_inflections')}</span>
              <button
                className={`inflection-pill ${activeInflectionFilter === 'All' ? 'active' : ''}`}
                onClick={() => handleInflectionFilterClick('All')}
              >
                {tr('reader.wa_all')}
              </button>
              {availableInflections.map(inf => (
                <button
                  key={inf}
                  className={`inflection-pill ${activeInflectionFilter === inf ? 'active' : ''}`}
                  onClick={() => handleInflectionFilterClick(inf)}
                >
                  {inf}
                </button>
              ))}
            </div>
          )}
        </div>

        {displayedExamples && displayedExamples.length > 0 && (
          <div className="dict-section examples-section">
            <h4>{tr('reader.wa_example_sentences', { count: displayedExamples.length })}</h4>
            {displayedExamples.map((ex, i) => (
              <div key={i} className="example-pair">
                <p className="ex-src" dangerouslySetInnerHTML={{ __html: ex.source }}></p>
                <p className="ex-trg" dangerouslySetInnerHTML={{ __html: ex.target }}></p>
              </div>
            ))}
          </div>
        )}
        {renderDictFollowUpThread('dict')}
      </div>
    );
  };

  const renderAiContextView = () => (
    <>
      {dictionaryData.isFullExplanationLoading ? (
        <div className="dict-loader">{tr('reader.wa_loading_context')}</div>
      ) : dictionaryData.fullExplanation ? (
        <div className="llm-explanation-content" dangerouslySetInnerHTML={{ __html: dictionaryData.fullExplanation }}></div>
      ) : (
        <div className="dict-loader" onClick={() => handleFullExplanationFetch()} style={{ cursor: 'pointer', padding: '20px' }}>
          {hasAiAccess(activeByokKey) ? (
            <>
              {tr('reader.wa_load_context')}<br />
              <span style={{ fontSize: '0.82rem', opacity: 0.85, textDecoration: 'underline' }}>{tr('reader.wa_uses_credit')}</span>
            </>
          ) : (
            <>
              {tr('reader.wa_signin_context')}<br />
              <span style={{ fontSize: '0.82rem', opacity: 0.85, textDecoration: 'underline' }}>{tr('reader.wa_includes_free')}</span>
            </>
          )}
        </div>
      )}
      {renderDictFollowUpThread('explain')}
    </>
  );

  const renderInflectionsView = () => (
    <>
      {dictionaryData.isInflectionsLoading ? (
        <div className="dict-loader">{tr('reader.wa_compiling_inflect')}</div>
      ) : dictionaryData.inflections ? (
        <div className="inflections-table-wrapper" dangerouslySetInnerHTML={{ __html: dictionaryData.inflections }}></div>
      ) : (
        <div className="dict-loader" onClick={() => handleInflectionsFetch()} style={{ cursor: 'pointer', padding: '20px' }}>
          {hasAiAccess(activeByokKey) ? (
            <>
              {tr('reader.wa_load_inflect')}<br />
              <span style={{ fontSize: '0.82rem', opacity: 0.85, textDecoration: 'underline' }}>{tr('reader.wa_uses_credit')}</span>
            </>
          ) : (
            <>
              {tr('reader.wa_signin_inflect')}<br />
              <span style={{ fontSize: '0.82rem', opacity: 0.85, textDecoration: 'underline' }}>{tr('reader.wa_includes_free')}</span>
            </>
          )}
        </div>
      )}
      {renderDictFollowUpThread('inflect')}
    </>
  );

  return (
    <div 
      className={`reader-container mode-${readerSettings.readingMode}`} 
      data-theme={readerSettings.theme}
    >
      {loading && <div className="reader-loading">{tr('reader.loading')}</div>}
      {error && (
        <div className="reader-error" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px', zIndex: 10000 }}>
          <span>{error}</span>
          <button className="btn back-btn" onClick={handleBackClick} style={{ background: '#B44B2A', color: '#FFFFFF', fontWeight: 'bold', padding: '10px 24px', borderRadius: '8px', border: 'none', cursor: 'pointer' }}>
            ← {tr('reader.return_library')}
          </button>
        </div>
      )}
      
      <div className="reader-main-layout">
        
        <div className="reader-left-workspace">
          {/* Top Chapter Ribbon: Left AI Credit + Sync, Center Chapter Title Dropdown */}
          <div className="reader-top-chapter-bar">
            <div
              className="chapter-bar-left-credit"
              onClick={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
            >
              {activeByokKey ? (
                <button
                  type="button"
                  className="chapter-credit-pill chapter-credit-byok"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAiCreditByokInput(activeByokKey);
                    setAiCreditModalMode('manage');
                  }}
                  title="Using your own OpenRouter API Key"
                >
                  BYOK
                </button>
              ) : beAuthState?.isAuthenticated ? (
                <>
                  <button
                    type="button"
                    className={`chapter-credit-pill ${aiCreditInfo?.exhausted ? 'is-empty' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setAiCreditByokInput('');
                      setAiCreditModalMode(aiCreditInfo?.exhausted ? 'exhausted' : 'manage');
                    }}
                    title="AI Credit balance — tap to top up or use your own OpenRouter key"
                  >
                    {aiCreditInfo && typeof aiCreditInfo.balance_usd === 'number'
                      ? formatAiCreditUsd(aiCreditInfo.balance_usd)
                      : 'AI Credit'}
                  </button>
                  <button
                    type="button"
                    className={`chapter-credit-sync-btn ${isSyncingAiCredit ? 'spinning' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      syncAiCreditBalance();
                    }}
                    disabled={isSyncingAiCredit}
                    title="Sync live AI Credit balance"
                    aria-label="Sync AI Credit balance"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="23 4 23 10 17 10"></polyline>
                      <polyline points="1 20 1 14 7 14"></polyline>
                      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
                    </svg>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="chapter-credit-pill chapter-credit-signin"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAiCreditModalMode('signin');
                  }}
                  title="Sign in to unlock AI tools ($0.02 free AI Credit)"
                >
                  AI
                </button>
              )}
            </div>

            <button
              type="button"
              className="chapter-title-trigger"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (toolbarTimerRef.current) clearTimeout(toolbarTimerRef.current);
                setShowToolbar(prev => !prev);
              }}
              onTouchEnd={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (toolbarTimerRef.current) clearTimeout(toolbarTimerRef.current);
                setShowToolbar(prev => !prev);
              }}
              title="Click or tap to toggle navigation menu"
            >
              <span className="chapter-title-text">
                {currentChapterTitle || tr('reader.chapter_fallback')}
              </span>
              <span className={`chapter-dropdown-arrow ${showToolbar ? 'open' : ''}`}>
                ▼
              </span>
            </button>

            {bgAbAlign.active ? (
              <div className="chapter-bar-right-audiobook">
                <button
                  type="button"
                  className="chapter-audiobook-btn"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (window.confirm(`Audiobook alignment is ${bgAbAlign.displayPct}% complete.\n\nCancel alignment?`)) {
                      cancelBackgroundAudiobookAlignment();
                    }
                  }}
                  onTouchEnd={(e) => {
                    e.stopPropagation();
                  }}
                  title={`${bgAbAlign.text || 'Syncing audiobook'} — Click to cancel`}
                >
                  🎧 {bgAbAlign.displayPct}%
                </button>
              </div>
            ) : bgAbAlign.doneNotice ? (
              <div className="chapter-bar-right-audiobook">
                <span className="chapter-audiobook-btn" style={{ cursor: 'default' }}>
                  🎧 100% ✓
                </span>
              </div>
            ) : bgAbAlign.error ? (
              <div className="chapter-bar-right-audiobook">
                <button
                  type="button"
                  className="chapter-audiobook-btn"
                  style={{ borderColor: 'rgba(239, 68, 68, 0.55)', color: '#f87171' }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setAudiobookModalMode('manual');
                    setIsAudiobookModalOpen(true);
                  }}
                  onTouchEnd={(e) => {
                    e.stopPropagation();
                  }}
                  title={bgAbAlign.error}
                >
                  🎧 {tr('reader.sync_error')}
                </button>
              </div>
            ) : audiobookOffer?.has_audiobook && !hasAudiobook ? (
              <div className="chapter-bar-right-audiobook">
                <button
                  type="button"
                  className="chapter-audiobook-btn"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setAudiobookModalMode('available');
                    setIsAudiobookModalOpen(true);
                  }}
                  onTouchEnd={(e) => {
                    e.stopPropagation();
                  }}
                  title={tr('reader.audiobook_available')}
                >
                  🎧 {tr('reader.audiobook_available')}
                </button>
              </div>
            ) : null}
          </div>

          <div className={`reader-toolbar glass-panel ${showToolbar ? 'visible' : 'hidden'}`}>
            <button className="btn back-btn" onClick={handleBackClick}>← {tr('reader.back_to_library')}</button>

            <div className="toolbar-center">
              <button className="btn toc-btn" onClick={() => { setIsTocOpen(true); setShowToolbar(false); }}>
                📖 {tr('reader.chapters')}
              </button>
            </div>

            <div className="toolbar-actions">
              <button
                className={`btn settings-btn ${isSettingsOpen ? 'active' : ''}`}
                onClick={() => { 
                  setFloatingTranslation(null);
                  setIsSettingsOpen(true); 
                  setShowToolbar(false); 
                }}
              >
                ⚙️ {tr('reader.settings')}
              </button>
            </div>
          </div>

          {loading && <div className="reader-loading">{tr('reader.loading')}</div>}
          {error && <div className="reader-error">{error}</div>}

          <div
            className="viewer-wrapper"
            onTouchStart={(e) => {
              if (e.touches.length === 1) {
                handleSwipeStart(e.touches[0].pageX, e.touches[0].pageY);
              } else if (e.touches.length === 2) {
                const dist = Math.hypot(
                  e.touches[0].pageX - e.touches[1].pageX,
                  e.touches[0].pageY - e.touches[1].pageY
                );
                pinchStartDistRef.current = dist;
                baseFontSizeRef.current = currentFontSizeRef.current;
              }
            }}
            onTouchMove={(e) => {
              if (e.touches.length === 1) {
                handleSwipeMove(e.touches[0].pageX, e.touches[0].pageY);
              } else if (e.touches.length === 2 && pinchStartDistRef.current > 0) {
                const dist = Math.hypot(
                  e.touches[0].pageX - e.touches[1].pageX,
                  e.touches[0].pageY - e.touches[1].pageY
                );
                const ratio = dist / pinchStartDistRef.current;
                const newSize = Math.min(Math.max(Math.round(baseFontSizeRef.current * ratio), 50), 125);
                if (Math.abs(newSize - currentFontSizeRef.current) > 2) {
                  updateSetting('fontSize', newSize);
                  setDebugMsg(`Font Size: ${Math.round((newSize / 100) * 12)}pt`);
                }
              }
            }}
            onTouchEnd={(e) => {
              if (e.changedTouches.length === 1) {
                handleSwipeEnd(e.changedTouches[0].pageX, e.changedTouches[0].pageY);
              }
              pinchStartDistRef.current = 0;
            }}
          >
            <div ref={viewerRef} id="viewer" className={`epub-viewer ${isResizing ? 'resizing-active' : ''}`}></div>
          </div>

          <div className="reader-controls">
            <button 
              className="nav-btn left" 
              onClick={isRtl ? next : prev} 
              title={isRtl ? "Next Page" : "Previous Page"}
            >
              ‹
            </button>
            <button 
              className="nav-btn right" 
              onClick={isRtl ? prev : next} 
              title={isRtl ? "Previous Page" : "Next Page"}
            >
              ›
            </button>
          </div>

          {/* Floating Concordance Return Button */}
          {concordanceReturnLoc && (
            <div className="concordance-return-float" role="region" aria-label="Concordance navigation">
              <button
                type="button"
                className="concordance-return-btn"
                onClick={handleReturnToConcordanceOrigin}
                title="Jump back to where you were reading before using Concordance"
              >
                <span aria-hidden="true">↩</span>
                <span>{tr('reader.return_original')}</span>
              </button>
              <button
                type="button"
                className="concordance-return-dismiss"
                onClick={() => setConcordanceReturnLoc(null)}
                title="Dismiss"
                aria-label="Dismiss return button"
              >
                &times;
              </button>
            </div>
          )}

          {/* Solid Non-Translucent Audio Control Panel - Always Visible */}
          <div className={`tts-control-bar ${isEinkActive() ? 'is-eink-bar' : ''}`}>
              {hasAudiobook && (
                <span
                  className={`tts-audiobook-pill ${isAudiobookPlaying ? 'is-playing' : ''}`}
                  title={isAudiobookPlaying ? 'Playing synced audiobook' : 'Synced audiobook attached'}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    padding: '3px 7px',
                    borderRadius: '2px',
                    background: isAudiobookPlaying ? '#B44B2A' : '#EFECE4',
                    color: isAudiobookPlaying ? '#FFFFFF' : '#18181B',
                    border: `1px solid ${isAudiobookPlaying ? '#B44B2A' : '#18181B'}`,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
                    <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
                  </svg>
                  <span className="tts-audiobook-pill-label">{isAudiobookPlaying ? tr('reader.audiobook') : tr('reader.audio')}</span>
                </span>
              )}

              <button
                type="button"
                className="tts-gear-btn"
                onClick={() => setIsTtsModelModalOpen(true)}
                title="TTS Model & Pricing"
                aria-label="TTS Model & Pricing"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>

              <div className="tts-buttons">
                <button 
                  className="tts-btn prev" 
                  onClick={handleTtsPrev} 
                  disabled={ttsIndex <= 0}
                  title="Previous Sentence"
                  aria-label="Previous Sentence"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="4" y="5" width="2.8" height="14" />
                    <polygon points="20,5 9,12 20,19" />
                  </svg>
                </button>
                
                <button 
                  className={`tts-btn play-pause ${ttsState === 'buffering' ? 'loading' : ''}`}
                  onClick={() => handleTtsPlayPause(false)}
                  title={ttsState === 'playing' ? 'Pause' : (hasAudiobook ? 'Play Synced Audiobook' : 'Play Chapter')}
                  aria-label={ttsState === 'playing' ? 'Pause' : 'Play'}
                >
                  {ttsState === 'playing' ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <rect x="6" y="5" width="4.5" height="14" rx="1" />
                      <rect x="13.5" y="5" width="4.5" height="14" rx="1" />
                    </svg>
                  ) : ttsState === 'buffering' ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                    </svg>
                  ) : (
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" style={{ transform: 'translateX(1.5px)' }} aria-hidden="true">
                      <path d="M7.5 5.25a1.25 1.25 0 0 1 1.9-.1l10.2 6.75a1.25 1.25 0 0 1 0 2.1l-10.2 6.75a1.25 1.25 0 0 1-1.9-1.05V5.25z" />
                    </svg>
                  )}
                </button>
                
                <button 
                  className="tts-btn stop" 
                  onClick={stopTts}
                  disabled={ttsState === 'idle'}
                  title="Stop Audio"
                  aria-label="Stop Audio"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="5" y="5" width="14" height="14" rx="1.5" />
                  </svg>
                </button>
                
                <button 
                  className="tts-btn next" 
                  onClick={handleTtsNext} 
                  disabled={ttsIndex >= chapterSentences.length - 1}
                  title="Next Sentence"
                  aria-label="Next Sentence"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <polygon points="4,5 15,12 4,19" />
                    <rect x="17.2" y="5" width="2.8" height="14" />
                  </svg>
                </button>
              </div>

              <div className="tts-divider"></div>

              {/* Speed Dial / Rate Picker */}
              <div className="tts-speed-dial-container">
                <button 
                  className="tts-speed-btn" 
                  onClick={() => setIsTtsSpeedOpen(prev => !prev)}
                  title="Playback Speed"
                >
                  {ttsPlaybackRate}x
                </button>
                
                {isTtsSpeedOpen && (
                  <div className="tts-speed-menu glass-panel">
                    {[0.75, 1.0, 1.25, 1.5, 1.75, 2.0].map((rate) => (
                      <button
                        key={rate}
                        className={`tts-speed-option ${ttsPlaybackRate === rate ? 'active' : ''}`}
                        onClick={() => {
                          setTtsPlaybackRate(rate);
                          setIsTtsSpeedOpen(false);
                          if (audioRef.current) {
                            audioRef.current.playbackRate = rate;
                          }
                        }}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>
                )}
              </div>


              {/* Relative chapter progress in bottom right corner (% in Continuous, page X/Y in Page Turn) */}
              <div className="tts-chapter-page-count" title="Chapter Progress">
                {readerSettings.readingMode === 'scrolled'
                  ? `${chapterScrollPercent}%`
                  : (
                    <>
                      <span className="tts-page-word">page </span>
                      {chapterPageInfo.current}/{chapterPageInfo.total}
                    </>
                  )}
              </div>
            </div>
            
            <div style={{ display: 'none' }}>
              v2.8.0-build-147 | {debugMsg}
            </div>
          </div>

        {/* Desktop Permanent Right Split-Pane Sidebar (PC only: Upper Dict/AI Context + Lower Examples/Concord./Inflect) */}
        <>
          <div 
            className="desktop-sidebar-resizer" 
            onMouseDown={startSidebarResize}
          ></div>
          <div 
            className="desktop-sidebar glass-panel desktop-sidebar-split"
            style={{
              width: `${sidebarWidth}px`,
              minWidth: `${sidebarWidth}px`,
              maxWidth: `${sidebarWidth}px`
            }}
          >
            {/* Upper Pane: Dictionary + AI Context */}
            <div className="desktop-sidebar-pane desktop-split-pane desktop-top-pane">
              <div className="wa-tabs-bar desktop-pane-tabs-bar" role="tablist" aria-label="Dictionary and AI Context Tabs">
                <div className="wa-tab-group is-dict-tab">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={desktopTopTab === 'localdict'}
                    className={`wa-tab-btn ${desktopTopTab === 'localdict' ? 'active' : ''}`}
                    onClick={() => setDesktopTopTab('localdict')}
                  >
                    {tr('reader.tab_dict')}
                  </button>
                  <button
                    type="button"
                    className="wa-dict-gear-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDictManagerReason(null);
                      setIsDictManagerOpen(true);
                    }}
                    title="Download or Manage Offline Dictionaries"
                    aria-label="Download or Manage Offline Dictionaries"
                  >
                    ⚙
                  </button>
                </div>
                <div className="wa-tab-group">
                  <button
                    type="button"
                    role="tab"
                    data-wa-tab="explain"
                    aria-selected={desktopTopTab === 'explain'}
                    className={`wa-tab-btn ${desktopTopTab === 'explain' ? 'active' : ''}`}
                    onClick={() => {
                      setDesktopTopTab('explain');
                      setDictPanelMode('explain');
                      handleFullExplanationFetch();
                    }}
                  >
                    {tr('reader.tab_ai')}
                  </button>
                </div>
              </div>

              <div className="pane-content-scroll">
                {dictionaryData.isPlaceholder ? (
                  <div className="placeholder-pane-message">
                    <span className="placeholder-icon">📖</span>
                    <h4>{tr('reader.wa_placeholder_top_title')}</h4>
                    <p>{tr('reader.wa_placeholder_top_desc')}</p>
                    <button
                      type="button"
                      className="offline-dict-secondary-btn"
                      style={{ marginTop: '10px' }}
                      onClick={() => {
                        setDictManagerReason(null);
                        setIsDictManagerOpen(true);
                      }}
                    >
                      {tr('reader.wa_manage_dicts')}
                    </button>
                  </div>
                ) : desktopTopTab === 'localdict' ? (
                  renderOfflineDictView()
                ) : (
                  <div style={{ padding: '12px 15px' }}>{renderAiContextView()}</div>
                )}
              </div>

              {!dictionaryData.isPlaceholder && (
                <form className="dict-followup-bar" onSubmit={handleDictFollowUpSubmit}>
                  <button
                    type="button"
                    className="dict-model-gear-btn"
                    onClick={() => setIsDictModelModalOpen(true)}
                    title="AI Model & Reasoning Settings"
                    aria-label="AI Model & Reasoning Settings"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <line x1="4" y1="6" x2="20" y2="6" />
                      <circle cx="9" cy="6" r="2.2" fill="currentColor" />
                      <line x1="4" y1="12" x2="20" y2="12" />
                      <circle cx="15" cy="12" r="2.2" fill="currentColor" />
                      <line x1="4" y1="18" x2="20" y2="18" />
                      <circle cx="10" cy="18" r="2.2" fill="currentColor" />
                    </svg>
                  </button>
                  <input
                    type="text"
                    className="dict-followup-input"
                    value={dictFollowUpInput}
                    onChange={(e) => setDictFollowUpInput(e.target.value)}
                    placeholder={tr('reader.wa_ask_placeholder', { word: dictionaryData.word || tr('reader.wa_this_word') })}
                    enterKeyHint="send"
                    autoComplete="off"
                    disabled={isDictFollowUpLoading}
                  />
                  <button
                    type="submit"
                    className="dict-followup-send"
                    disabled={isDictFollowUpLoading || !dictFollowUpInput.trim()}
                  >
                    {isDictFollowUpLoading ? '...' : tr('reader.wa_ask_btn')}
                  </button>
                </form>
              )}
            </div>

            {/* Lower Pane: Examples + Concordance + Inflections */}
            <div className="desktop-sidebar-pane desktop-split-pane desktop-bottom-pane">
              <div className="wa-tabs-bar desktop-pane-tabs-bar" role="tablist" aria-label="Examples, Concordance, and Inflections Tabs">
                <div className="wa-tab-group">
                  <button
                    type="button"
                    role="tab"
                    data-wa-tab="dict"
                    aria-selected={desktopLlmTab === 'dict'}
                    className={`wa-tab-btn ${desktopLlmTab === 'dict' ? 'active' : ''}`}
                    onClick={() => {
                      setDesktopLlmTab('dict');
                      setDictPanelMode('dict');
                      handleExamplesFetch();
                    }}
                  >
                    {tr('reader.tab_examples')}
                  </button>
                </div>
                <div className="wa-tab-group">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={desktopLlmTab === 'concordance'}
                    className={`wa-tab-btn ${desktopLlmTab === 'concordance' ? 'active' : ''}`}
                    onClick={() => {
                      setDesktopLlmTab('concordance');
                      setDictPanelMode('concordance');
                    }}
                  >
                    {tr('reader.tab_concord')}
                  </button>
                </div>
                <div className="wa-tab-group">
                  <button
                    type="button"
                    role="tab"
                    data-wa-tab="inflect"
                    aria-selected={desktopLlmTab === 'inflect'}
                    className={`wa-tab-btn ${desktopLlmTab === 'inflect' ? 'active' : ''}`}
                    onClick={() => {
                      setDesktopLlmTab('inflect');
                      setDictPanelMode('inflect');
                      handleInflectionsFetch();
                    }}
                  >
                    {tr('reader.tab_inflect')}
                  </button>
                </div>
              </div>

              <div className="pane-content-scroll">
                {dictionaryData.isPlaceholder ? (
                  <div className="placeholder-pane-message">
                    <span className="placeholder-icon">🔍</span>
                    <h4>{tr('reader.wa_placeholder_bot_title')}</h4>
                    <p>{tr('reader.wa_placeholder_bot_desc')}</p>
                  </div>
                ) : desktopLlmTab === 'dict' ? (
                  <div style={{ padding: '10px 15px' }}>{renderExamplesView()}</div>
                ) : desktopLlmTab === 'inflect' ? (
                  <div style={{ padding: '12px 15px' }}>{renderInflectionsView()}</div>
                ) : (
                  renderConcordanceView(false)
                )}
              </div>
            </div>
          </div>
        </>
      </div>



      {syncToast && (
        <div className="reader-sync-toast" role="status" aria-live="polite">
          <span>{tr('reader.sync_from_device', { device: syncToast.deviceName })}</span>
          {syncToast.prevLocation && (syncToast.prevLocation.cfi || syncToast.prevLocation.href) && (
            <button
              type="button"
              className="reader-sync-toast-undo"
              onClick={async () => {
                const prev = syncToast.prevLocation;
                const meta = syncToast.bookMeta;
                setSyncToast(null);
                if (syncToastTimerRef.current) clearTimeout(syncToastTimerRef.current);
                try {
                  const target = prev.cfi || prev.href;
                  if (target && renditionRef.current) {
                    await renditionRef.current.display(target);
                  }
                  const restored = { ...prev, updatedAt: Date.now() };
                  await saveBookLocation(bookId, restored, { skipCloudPush: true });
                  if (meta) {
                    await forcePushProgress(meta, restored);
                  }
                } catch (undoErr) {
                  console.warn("Undo sync failed:", undoErr);
                }
              }}
            >
              {tr('reader.undo')}
            </button>
          )}
        </div>
      )}

      <div style={{ display: 'none' }}>
        🚀 v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '2.8.0'} DEBUG | {debugMsg}
      </div>

      {aiCreditModalMode && (
        <div className="dict-model-modal-backdrop" onClick={() => setAiCreditModalMode(null)}>
          <div className="dict-model-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800 }}>
                {aiCreditModalMode === 'signin'
                  ? tr('reader.modal_ai_signin_title')
                  : aiCreditModalMode === 'exhausted'
                    ? tr('reader.modal_ai_exhausted_title')
                    : tr('reader.modal_ai_credit_title')}
              </h3>
              <button
                type="button"
                onClick={() => setAiCreditModalMode(null)}
                style={{ background: 'none', border: 'none', color: 'inherit', fontSize: '1.25rem', cursor: 'pointer', padding: '2px 6px' }}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            {aiCreditModalMode === 'signin' ? (
              <div>
                <p style={{ margin: '0 0 14px', fontSize: '0.9rem', lineHeight: 1.55, opacity: 0.9 }}>
                  You can read aligned books and view professional translations without signing in. Sign in to your free Bilingual Edition account to unlock <strong>AI Dictionary</strong>, <strong>AI Translation</strong>, and <strong>AI Audio</strong> — includes <strong>$0.02 free AI Credit</strong> to try it out.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setAiCreditModalMode(null);
                    window.dispatchEvent(new CustomEvent('beOpenAccountModal'));
                  }}
                  style={{
                    width: '100%',
                    padding: '11px 14px',
                    borderRadius: '10px',
                    border: 'none',
                    background: '#2563eb',
                    color: '#ffffff',
                    fontWeight: 700,
                    fontSize: '0.92rem',
                    cursor: 'pointer',
                    marginBottom: '14px',
                  }}
                >
                  {tr('reader.modal_ai_signin_btn')}
                </button>
              </div>
            ) : (
              <div>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 14px',
                  borderRadius: '10px',
                  background: 'rgba(56, 189, 248, 0.08)',
                  border: '1px solid rgba(56, 189, 248, 0.25)',
                  marginBottom: '14px',
                }}>
                  <div>
                    <div style={{ fontSize: '0.76rem', opacity: 0.75, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      {activeByokKey ? tr('reader.modal_active_mode') : tr('reader.modal_available_credit')}
                    </div>
                    <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#B44B2A' }}>
                      {activeByokKey
                        ? 'BYOK (Personal Key)'
                        : (aiCreditInfo && typeof aiCreditInfo.balance_usd === 'number'
                            ? formatAiCreditUsd(aiCreditInfo.balance_usd)
                            : '$0.00')}
                    </div>
                  </div>
                  {!activeByokKey && (
                    <button
                      type="button"
                      onClick={() => syncAiCreditBalance()}
                      disabled={isSyncingAiCredit}
                      style={{
                        padding: '6px 11px',
                        borderRadius: '8px',
                        border: '1px solid rgba(255,255,255,0.2)',
                        background: 'rgba(255,255,255,0.06)',
                        color: 'inherit',
                        fontSize: '0.8rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {isSyncingAiCredit ? tr('reader.modal_syncing') : tr('reader.modal_sync')}
                    </button>
                  )}
                </div>

                {aiCreditModalMode === 'exhausted' && (
                  <p style={{ margin: '0 0 14px', fontSize: '0.88rem', lineHeight: 1.5, opacity: 0.9 }}>
                    {tr('reader.modal_exhausted_desc')}
                  </p>
                )}

                {!activeByokKey && (
                  IS_NATIVE_APP ? (
                    <div style={{
                      padding: '12px 14px',
                      borderRadius: '10px',
                      background: 'rgba(255,255,255,0.05)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      fontSize: '0.85rem',
                      lineHeight: 1.5,
                      marginBottom: '14px',
                    }}>
                      To purchase more AI Credit, sign in on your PC at{' '}
                      <a
                        href="https://reader.bilingualedition.com"
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: '#B44B2A', textDecoration: 'underline', fontWeight: 600 }}
                      >
                        reader.bilingualedition.com
                      </a>{' '}
                      and click your AI Credit balance. Once added, tap <strong>Sync</strong> here.
                    </div>
                  ) : (
                    <div style={{ marginBottom: '14px' }}>
                      {aiCreditCheckoutState.error && (
                        <div style={{ marginBottom: '10px', padding: '8px 10px', borderRadius: '8px', background: 'rgba(239,68,68,0.15)', color: '#fca5a5', fontSize: '0.82rem' }}>
                          {aiCreditCheckoutState.error}
                        </div>
                      )}
                      {aiCreditCheckoutState.waiting ? (
                        <div style={{ padding: '12px', borderRadius: '10px', background: 'rgba(0,242,254,0.08)', border: '1px solid rgba(0,242,254,0.28)', textAlign: 'center', fontSize: '0.84rem' }}>
                          <div style={{ fontWeight: 700, color: '#B44B2A', marginBottom: '6px' }}>{tr('reader.modal_stripe_waiting')}</div>
                          <div style={{ opacity: 0.85, marginBottom: '10px' }}>{tr('reader.modal_stripe_waiting_sub')}</div>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!aiCreditCheckoutState.sessionId) return;
                              const res = await verifyAiCreditCheckoutSession(aiCreditCheckoutState.sessionId).catch(() => null);
                              if (res && res.paid) {
                                setAiCreditInfo(res);
                                setAiCreditCheckoutState({ loading: false, waiting: false, sessionId: null, url: null, error: '' });
                                setAiCreditModalMode(null);
                              }
                            }}
                            style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #B44B2A', background: 'transparent', color: '#B44B2A', fontWeight: 600, cursor: 'pointer' }}
                          >
                            {tr('reader.modal_stripe_done')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={aiCreditCheckoutState.loading}
                          onClick={handleStartAiCreditPurchase}
                          style={{
                            width: '100%',
                            padding: '11px 14px',
                            borderRadius: '10px',
                            border: 'none',
                            background: 'linear-gradient(135deg, #2563eb, #7c3aed)',
                            color: '#ffffff',
                            fontWeight: 700,
                            fontSize: '0.92rem',
                            cursor: 'pointer',
                          }}
                        >
                          {aiCreditCheckoutState.loading ? tr('reader.modal_opening_stripe') : tr('reader.modal_purchase_credit')}
                        </button>
                      )}
                    </div>
                  )
                )}
              </div>
            )}

            {/* Personal OpenRouter API Key (BYOK) Section */}
            <div style={{ borderTop: '1px solid rgba(148,163,184,0.2)', paddingTop: '12px', marginTop: '6px' }}>
              <div style={{ fontSize: '0.82rem', fontWeight: 700, marginBottom: '6px', opacity: 0.9 }}>
                {tr('reader.modal_byok_title')}
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  type="password"
                  inputMode="none"
                  value={aiCreditByokInput}
                  onChange={(e) => setAiCreditByokInput(e.target.value)}
                  placeholder="Tap Paste to insert sk-or-v1-..."
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck="false"
                  style={{
                    flex: 1,
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border: '1px solid rgba(148,163,184,0.35)',
                    background: 'rgba(15,23,42,0.45)',
                    color: 'inherit',
                    fontSize: '0.84rem',
                  }}
                />
                <button
                  type="button"
                  onClick={async () => {
                    const pasted = await readClipboardTextSafe();
                    if (pasted) {
                      setAiCreditByokInput(pasted);
                      updateSetting('openrouterApiKey', pasted);
                      setDebugMsg('OpenRouter API Key pasted!');
                      setAiCreditModalMode(null);
                    } else {
                      setDebugMsg('Clipboard empty — copy your key first or long-press the box to Paste.');
                    }
                  }}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border: '1px solid rgba(148,163,184,0.35)',
                    background: 'rgba(148,163,184,0.16)',
                    color: 'inherit',
                    fontWeight: 700,
                    fontSize: '0.82rem',
                    cursor: 'pointer',
                  }}
                >
                  {tr('reader.modal_paste')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateSetting('openrouterApiKey', aiCreditByokInput.trim());
                    setAiCreditModalMode(null);
                  }}
                  style={{
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: 'none',
                    background: '#0ea5e9',
                    color: '#ffffff',
                    fontWeight: 700,
                    fontSize: '0.82rem',
                    cursor: 'pointer',
                  }}
                >
                  {tr('reader.modal_save')}
                </button>
              </div>
              {activeByokKey && (
                <button
                  type="button"
                  onClick={() => {
                    updateSetting('openrouterApiKey', '');
                    setAiCreditByokInput('');
                    syncAiCreditBalance();
                    setAiCreditModalMode(null);
                  }}
                  style={{
                    marginTop: '8px',
                    background: 'none',
                    border: 'none',
                    color: '#f87171',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: 0,
                    textDecoration: 'underline',
                  }}
                >
                  {tr('reader.modal_remove_key')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {isTtsModelModalOpen && (
        <div className="dict-model-modal-backdrop" onClick={() => setIsTtsModelModalOpen(false)}>
          <div className="dict-model-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>{tr('reader.modal_tts_title')}</h3>
              <button
                type="button"
                onClick={() => setIsTtsModelModalOpen(false)}
                style={{ background: 'transparent', border: 'none', color: 'inherit', fontSize: '1.5rem', cursor: 'pointer', lineHeight: 1 }}
                aria-label="Close"
              >
                &times;
              </button>
            </div>
            <div style={{ fontSize: '0.76rem', opacity: 0.72, marginBottom: '12px' }}>
              Estimated cost per minute of spoken audio via OpenRouter (~1,200 audio output tokens/min). Previously played sentences are saved locally as MP3 and replay offline for $0.
              {audioCacheStats.bookClips > 0 && (
                <div style={{ marginTop: '6px', fontWeight: 700, opacity: 1 }}>
                  Saved for this book: {audioCacheStats.bookClips} {audioCacheStats.bookClips === 1 ? 'sentence' : 'sentences'} ({formatAudioBytes(audioCacheStats.bookBytes)})
                </div>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {TTS_MODELS.map((m) => {
                const activeTtsId = readerSettings.ttsModel || 'openai/gpt-audio-mini';
                const isSelected = activeTtsId === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`dict-model-option ${isSelected ? 'active' : ''}`}
                    onClick={() => {
                      updateSetting('ttsModel', m.id);
                      audioCacheRef.current.forEach(url => URL.revokeObjectURL(url));
                      audioCacheRef.current.clear();
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '8px' }}>
                      <span style={{ fontWeight: 800, fontSize: '0.92rem' }}>{m.short}</span>
                      <span style={{ fontSize: '0.8rem', fontWeight: 700, color: isSelected ? '#2563eb' : 'inherit', opacity: isSelected ? 1 : 0.88 }}>
                        ~${m.estPerMin.toFixed(3)} / min
                      </span>
                    </div>
                    <div style={{ fontSize: '0.74rem', opacity: 0.75 }}>
                      {m.desc} · ${m.audioOutPerM.toFixed(0)}/1M audio out
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => onBack()}
        onUnlock={handleUnlock}
      />

      {/* First-Play Local Audio Folder / Offline Audio Notice Dialog */}
      {showPersistentAudioNotice && (
        <div className="dict-model-modal-backdrop" onClick={() => setShowPersistentAudioNotice(false)}>
          <div className="dict-model-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '430px' }}>
            {localAudioFolder.supported && !localAudioFolder.connected ? (
              <>
                <h3 style={{ margin: '0 0 10px 0', fontSize: '1.05rem', fontWeight: 800 }}>
                  {localAudioFolder.needsReconnect
                    ? tr('reader.modal_audio_reconnect')
                    : tr('reader.modal_audio_save')}
                </h3>
                <p style={{ margin: '0 0 14px 0', fontSize: '0.88rem', lineHeight: 1.5, opacity: 0.92 }}>
                  {localAudioFolder.needsReconnect ? (
                    <>
                      Your browser needs one-click permission to resume saving and playing real audio files in{' '}
                      <strong>{localAudioFolder.folderName}</strong>.
                    </>
                  ) : (
                    <>
                      You are paying AI Credits for audio narration. Connect a local folder once so all generated TTS audio and audiobooks are saved as <strong>real files on your hard drive</strong> and can never disappear if your browser cache is cleared.
                    </>
                  )}
                </p>
                {localFolderError && (
                  <div style={{ marginBottom: '12px', padding: '8px 10px', borderRadius: '6px', background: 'rgba(239, 68, 68, 0.14)', border: '1px solid rgba(239, 68, 68, 0.4)', color: '#fca5a5', fontSize: '0.8rem' }}>
                    {localFolderError}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={isConnectingFolder}
                    onClick={() => {
                      try { localStorage.setItem('be_seen_local_folder_prompt', '1'); } catch (_) {}
                      setShowPersistentAudioNotice(false);
                      handleTtsPlayPause(true);
                    }}
                    style={{
                      padding: '9px 14px',
                      borderRadius: '8px',
                      border: '1px solid var(--glass-border)',
                      background: 'transparent',
                      color: 'inherit',
                      fontWeight: 600,
                      fontSize: '0.84rem',
                      cursor: 'pointer',
                    }}
                  >
                    {tr('reader.modal_not_now')}
                  </button>
                  <button
                    type="button"
                    disabled={isConnectingFolder}
                    onClick={async () => {
                      setIsConnectingFolder(true);
                      setLocalFolderError('');
                      try {
                        await connectLocalAudioFolder({ pickNew: !localAudioFolder.needsReconnect });
                        await refreshLocalFolderStatus();
                        try { localStorage.setItem('be_seen_local_folder_prompt', '1'); } catch (_) {}
                        setShowPersistentAudioNotice(false);
                        handleTtsPlayPause(true);
                      } catch (err) {
                        if (err?.name !== 'AbortError') {
                          setLocalFolderError(err?.message || 'Could not connect local folder.');
                        }
                      } finally {
                        setIsConnectingFolder(false);
                      }
                    }}
                    style={{
                      padding: '9px 18px',
                      borderRadius: '8px',
                      border: 'none',
                      background: '#B44B2A',
                      color: '#FFFFFF',
                      fontWeight: 800,
                      fontSize: '0.86rem',
                      cursor: isConnectingFolder ? 'wait' : 'pointer',
                    }}
                  >
                    {isConnectingFolder
                      ? tr('reader.modal_connecting')
                      : localAudioFolder.needsReconnect
                        ? `"${localAudioFolder.folderName}"`
                        : tr('reader.modal_connect_folder')}
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 style={{ margin: '0 0 10px 0', fontSize: '1.05rem', fontWeight: 800 }}>
                  {tr('reader.modal_offline_audio')}
                </h3>
                <p style={{ margin: '0 0 16px 0', fontSize: '0.88rem', lineHeight: 1.5, opacity: 0.92 }}>
                  {localAudioFolder.isNative
                    ? 'Generated audio is automatically saved as real files on your device for free offline replay. To move a book with all audio included, long-press the book in your Library and tap Export.'
                    : 'Generated audio is automatically saved offline with your book for free replay. To back up or move a book with all audio included, long-press the book in your Library and tap Export.'}
                </p>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={() => {
                      try { localStorage.setItem('be_seen_persistent_audio_notice', '1'); } catch (_) {}
                      setShowPersistentAudioNotice(false);
                      handleTtsPlayPause(true);
                    }}
                    style={{
                      padding: '9px 18px',
                      borderRadius: '8px',
                      border: 'none',
                      background: '#B44B2A',
                      color: '#FFFFFF',
                      fontWeight: 800,
                      fontSize: '0.88rem',
                      cursor: 'pointer',
                    }}
                  >
                    {tr('reader.modal_got_it_play')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Task 2: Offline Dictionary Download & Manager Modal */}
      <DictionaryManagerModal
        isOpen={isDictManagerOpen}
        onClose={() => setIsDictManagerOpen(false)}
        srcLang={bookLanguage}
        tgtLang={targetLanguage}
        promptReason={dictManagerReason}
        onSkip={() => markPromptedForPair(bookLanguage, targetLanguage, 'skipped')}
        onDictionaryInstalled={async (dictRec) => {
          if (dictRec) {
            backfillWordHistoryDefinitionsForPair(dictRec.srcLang, dictRec.tgtLang).catch(() => {});
          }
          if (dictionaryData && !dictionaryData.isPlaceholder && dictionaryData.word) {
            refreshOfflineDictLookup(
              dictionaryData.word,
              (dictionaryData.from || bookLanguage).toLowerCase(),
              (dictionaryData.to || targetLanguage).toLowerCase(),
              dictionaryData.embeddedLemma || ''
            );
          }
        }}
      />

      {dictionaryData && !dictionaryData.isPlaceholder && (
        <div className="dict-panel glass-panel">
          <div className="dict-top-bar">
            <button type="button" className="close-dict" onClick={resetDictionaryToPlaceholder} aria-label="Close">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
            <span className="dict-mobile-word-title">{dictionaryData.word}</span>
            <span style={{ width: '34px', flexShrink: 0 }} aria-hidden="true"></span>
          </div>
          {renderWordAnalysisTabs()}
          <div 
            className="dict-content"
            onTouchStart={handleDictSwipeStart}
            onTouchEnd={handleDictSwipeEnd}
            onMouseDown={handleDictSwipeStart}
            onMouseUp={handleDictSwipeEnd}
          >
            {(() => {
              const activeSlideIndex = Math.max(0, orderedDictSlides.indexOf(dictPanelMode));
              const slideCount = orderedDictSlides.length || 5;
              const slideWidthPct = 100 / slideCount;
              const renderDictSlide = (slideId) => {
                if (slideId === 'localdict') {
                  return (
                    <div key="localdict" className="dict-slide-view localdict" style={{ width: `${slideWidthPct}%`, flex: `0 0 ${slideWidthPct}%` }}>
                      {renderOfflineDictView()}
                    </div>
                  );
                }
                if (slideId === 'concordance') {
                  return (
                    <div key="concordance" className="dict-slide-view concordance" style={{ width: `${slideWidthPct}%`, flex: `0 0 ${slideWidthPct}%` }}>
                      {renderConcordanceView(true)}
                    </div>
                  );
                }
                if (slideId === 'explain') {
                  return (
                    <div key="explain" className="dict-slide-view explain" style={{ width: `${slideWidthPct}%`, flex: `0 0 ${slideWidthPct}%` }}>
                      {renderAiContextView()}
                    </div>
                  );
                }
                if (slideId === 'inflect') {
                  return (
                    <div key="inflect" className="dict-slide-view inflect" style={{ width: `${slideWidthPct}%`, flex: `0 0 ${slideWidthPct}%` }}>
                      {renderInflectionsView()}
                    </div>
                  );
                }
                return (
                  <div key="dict" className="dict-slide-view dict" style={{ width: `${slideWidthPct}%`, flex: `0 0 ${slideWidthPct}%` }}>
                    {renderExamplesView()}
                  </div>
                );
              };
              return (
                <div 
                  className={`dict-panel-slider ${animateDictSwipe ? 'animate-swipe' : ''}`} 
                  style={{ 
                    width: `${slideCount * 100}%`,
                    transform: `translateX(-${activeSlideIndex * slideWidthPct}%)`
                  }}
                >
                  {orderedDictSlides.map(renderDictSlide)}
                </div>
              );
            })()}
          </div>
          {!showMobileConcordance && (dictPanelMode === 'explain' || dictPanelMode === 'dict') && (
            <div className="dict-suggested-prompts">
              {dictPanelMode === 'explain' ? (
                <button
                  type="button"
                  className="dict-suggested-chip"
                  disabled={isDictFollowUpLoading}
                  onClick={() => {
                    const srcL = getLangName(dictionaryData.from || bookLanguage);
                    const trgL = getLangName(dictionaryData.to || targetLanguage);
                    const detailedPrompt = `Provide a thorough morphological and etymological root analysis of the ${srcL} word "${dictionaryData.word}" (explained in ${trgL}). Break down its root, prefixes, suffixes, or compound components (with the meaning of each part), explain how those parts combine to produce its meaning in this sentence, and list 5-6 closely related words from the same root or word family with their ${trgL} translations and brief usage notes.`;
                    handleDictFollowUpSubmit(null, 'Root analysis with other related words', detailedPrompt);
                  }}
                >
                  Root analysis &amp; related words
                </button>
              ) : (
                <button
                  type="button"
                  className="dict-suggested-chip"
                  disabled={isDictFollowUpLoading}
                  onClick={() => {
                    const srcL = getLangName(dictionaryData.from || bookLanguage);
                    const trgL = getLangName(dictionaryData.to || targetLanguage);
                    const detailedPrompt = `Give 5 more fresh, natural example sentences in ${srcL} using the word "${dictionaryData.word}" (do not repeat any examples already shown). For each example, provide the ${srcL} sentence with <b>${dictionaryData.word}</b> (or its inflected form) bolded, followed by its natural ${trgL} translation with the matching translated word bolded.`;
                    handleDictFollowUpSubmit(null, 'Show me more examples', detailedPrompt);
                  }}
                >
                  Show more example sentences
                </button>
              )}
            </div>
          )}
          <form className="dict-followup-bar" onSubmit={handleDictFollowUpSubmit}>
            <button
              type="button"
              className="dict-model-gear-btn"
              onClick={() => setIsDictModelModalOpen(true)}
              title="AI Model & Reasoning Settings"
              aria-label="AI Model & Reasoning Settings"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="4" y1="6" x2="20" y2="6" />
                <circle cx="9" cy="6" r="2.2" fill="currentColor" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <circle cx="15" cy="12" r="2.2" fill="currentColor" />
                <line x1="4" y1="18" x2="20" y2="18" />
                <circle cx="10" cy="18" r="2.2" fill="currentColor" />
              </svg>
            </button>
            <input
              type="text"
              className="dict-followup-input"
              value={dictFollowUpInput}
              onChange={(e) => setDictFollowUpInput(e.target.value)}
              placeholder={`Ask a follow-up about "${dictionaryData.word || 'this word'}"...`}
              enterKeyHint="send"
              autoComplete="off"
              disabled={isDictFollowUpLoading}
            />
            <button
              type="submit"
              className="dict-followup-send"
              disabled={isDictFollowUpLoading || !dictFollowUpInput.trim()}
            >
              {isDictFollowUpLoading ? '...' : 'Ask'}
            </button>
          </form>
        </div>
      )}

      {/* Floating Translation Card (v2.0) with DeepL Swipe (v7.1) */}
      {floatingTranslation && (
        <div
          className={`floating-trans-card ${floatingTranslation.isLongSentence ? 'long-sentence-mode' : ''} ${isEinkActive() ? 'is-eink-card' : ''}`}
          data-theme={readerSettings.theme}
          style={{
            left: `${floatingTranslation.x}px`,
            top: `${floatingTranslation.y}px`,
            position: 'fixed',
            transform: floatingTranslation.isAbove ? 'translateY(-100%)' : 'none',
            zIndex: 3000,
            width: floatingTranslation.cardWidth ? `${floatingTranslation.cardWidth}px` : 'auto',
            minWidth: '200px',
            maxWidth: 'min(500px, 90vw)',
            maxHeight: floatingTranslation.isLongSentence ? 'calc(100vh / 3)' : '40vh',
            display: 'flex',
            flexDirection: 'column',
            boxSizing: 'border-box'
          }}
          onMouseDown={(e) => {
            e.stopPropagation();
            floatingTranslation.startX = e.clientX;
          }}
          onMouseUp={(e) => {
            e.stopPropagation();
            const diff = e.clientX - (floatingTranslation.startX || 0);
            if (Math.abs(diff) > 50) {
              handleCardSwipe(diff);
            }
          }}
          onTouchStart={(e) => {
            e.stopPropagation();
            const touch = e.touches[0];
            floatingTranslation.startX = touch.pageX;
            transCardTouchStartRef.current = { x: touch.clientX, y: touch.clientY };
            transCardLongPressTriggeredRef.current = false;
            if (transCardLongPressTimerRef.current) {
              clearTimeout(transCardLongPressTimerRef.current);
            }
            const touchTarget = e.target;
            const cx = touch.clientX;
            const cy = touch.clientY;
            if (touchTarget && touchTarget.closest && touchTarget.closest('.trans-card-content') && floatingTranslation.mode !== 'footnote') {
              transCardLongPressTimerRef.current = setTimeout(() => {
                const tappedWord = extractWordFromTransCard(cx, cy, touchTarget);
                if (tappedWord) {
                  transCardLongPressTriggeredRef.current = true;
                  handleTranslationWordLookup(tappedWord);
                }
              }, 500);
            }
          }}
          onTouchMove={(e) => {
            e.stopPropagation();
            if (transCardLongPressTimerRef.current && e.touches[0]) {
              const dx = Math.abs(e.touches[0].clientX - transCardTouchStartRef.current.x);
              const dy = Math.abs(e.touches[0].clientY - transCardTouchStartRef.current.y);
              if (dx > 12 || dy > 12) {
                clearTimeout(transCardLongPressTimerRef.current);
                transCardLongPressTimerRef.current = null;
              }
            }
          }}
          onTouchEnd={(e) => {
            e.stopPropagation();
            if (transCardLongPressTimerRef.current) {
              clearTimeout(transCardLongPressTimerRef.current);
              transCardLongPressTimerRef.current = null;
            }
            if (transCardLongPressTriggeredRef.current) {
              return;
            }
            const diff = e.changedTouches[0].pageX - (floatingTranslation.startX || 0);
            if (Math.abs(diff) > 50) {
              handleCardSwipe(diff);
            }
          }}
          onClick={() => {
            if (transCardLongPressTriggeredRef.current) {
              transCardLongPressTriggeredRef.current = false;
              return;
            }
            setFloatingTranslation(null);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (floatingTranslation.mode === 'footnote') return;
            const tappedWord = extractWordFromTransCard(e.clientX, e.clientY, e.target);
            if (tappedWord) {
              handleTranslationWordLookup(tappedWord);
            }
          }}
        >
          <div 
            className="trans-card-content" 
            ref={cardContentRef} 
            style={{ 
              minHeight: (!floatingTranslation.machineHtml && floatingTranslation.mode === 'machine') ? `${lastCardHeight}px` : 'auto',
              minWidth: (!floatingTranslation.machineHtml && floatingTranslation.mode === 'machine') ? `${lastCardWidth}px` : 'auto'
            }}
          >
            {floatingTranslation.mode === 'footnote' ? (
              <div 
                className="trans-text footnote-text" 
                style={{ 
                  whiteSpace: 'pre-wrap', 
                  wordBreak: 'break-word', 
                  userSelect: 'text',
                  fontSize: '0.98rem',
                  lineHeight: '1.55'
                }}
              >
                {floatingTranslation.html}
              </div>
            ) : floatingTranslation.mode === 'human' ? (
              <div className="trans-text" dangerouslySetInnerHTML={{ __html: floatingTranslation.html }}></div>
            ) : floatingTranslation.mode === 'explain' ? (
              <div className="trans-text">
                {floatingTranslation.explainHtml ? (
                  <div dangerouslySetInnerHTML={{ __html: floatingTranslation.explainHtml }}></div>
                ) : (
                  <div className="loading-dots">Asking Gemini...</div>
                )}
              </div>
            ) : (
              <div className="trans-text">
                {floatingTranslation.machineHtml ? (
                  <div dangerouslySetInnerHTML={{ __html: floatingTranslation.machineHtml }}></div>
                ) : (
                  <div className="loading-dots">Asking OpenRouter...</div>
                )}
              </div>
            )}
          </div>
          
          <div className="trans-card-footer">
            {floatingTranslation.mode === 'footnote' ? (
              <>
                <div className="trans-dots" style={{ visibility: 'hidden' }}></div>
                <div className="trans-mode-label-container">
                  <span className="footnote-badge">Original</span>
                  <span className="trans-mode-label footnote-label">📖 Footnote</span>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={`trans-star-btn ${floatingTranslation.isStarred ? 'starred' : ''}`}
                  title={floatingTranslation.isStarred ? 'Remove highlight star' : 'Star word (keep highlighted & save to Word History)'}
                  aria-label={floatingTranslation.isStarred ? 'Remove star' : 'Star word'}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleStarWord(floatingTranslation);
                  }}
                >
                  {floatingTranslation.isStarred ? '★' : '☆'}
                </button>
                <div className="trans-dots">
                  {getEffectiveTransOrder(
                    readerSettings.transSlideOrder,
                    Boolean(isMachineTranslated || floatingTranslation.isAi)
                  ).map((slideId) => (
                    <span
                      key={slideId}
                      className={`dot ${floatingTranslation.mode === slideId ? 'active' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (slideId === floatingTranslation.mode) return;
                        if (slideId === 'explain') handleExplainFetch(floatingTranslation);
                        else if (slideId === 'machine') fetchMachineTranslation(floatingTranslation);
                        setFloatingTranslation((prev) => (prev ? { ...prev, mode: slideId } : null));
                      }}
                    ></span>
                  ))}
                </div>
                <div className="trans-mode-label-container">
                  <span className="trans-mode-label">
                    {floatingTranslation.mode === 'human'
                      ? (isMachineTranslated || floatingTranslation.isAi
                          ? 'AI Translation'
                          : 'Professional Human Translation')
                      : floatingTranslation.mode === 'machine'
                        ? `AI Translation (${TRANSLATION_MODELS.find(m => m.id === (readerSettings.translationModel || 'google/gemini-2.5-flash-lite'))?.short || 'Gemini 2.5 Flash Lite'})`
                        : 'Source Language Explanation'}
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TOC Overlay */}
      {isTocOpen && (
        <div className="toc-overlay" onClick={() => setIsTocOpen(false)}>
          <div className="toc-panel glass-panel" onClick={(e) => e.stopPropagation()}>
            <div className="toc-header">
              <h3>Table of Contents</h3>
              <button className="close-toc" onClick={() => setIsTocOpen(false)}>&times;</button>
            </div>
            <div className="toc-list" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
              {(() => {
                const renderItems = (items, depth = 0) => {
                  if (!items || !Array.isArray(items) || items.length === 0) return null;
                  return items.map((item, index) => {
                    const cleanLabel = item.label ? item.label.replace(/[\n\r\t]+/g, ' ').trim() : `Chapter ${index + 1}`;
                    return (
                      <React.Fragment key={`${depth}-${index}`}>
                        <div
                          className="toc-item"
                          style={{
                            paddingLeft: `${16 + depth * 16}px`,
                            cursor: 'pointer',
                            paddingTop: '10px',
                            paddingBottom: '10px'
                          }}
                          onClick={() => {
                            if (renditionRef.current && item.href) {
                              try {
                                const book = renditionRef.current.book;
                                if (book && book.spine) {
                                  const sec = book.spine.get(item.href);
                                  let targetIdx = sec && typeof sec.index === 'number' ? sec.index : -1;
                                  if (targetIdx === -1 && book.spine.spineItems) {
                                    const normTarget = normalizeHref(item.href);
                                    targetIdx = book.spine.spineItems.findIndex(s => s.href && normalizeHref(s.href) === normTarget);
                                  }
                                  if (targetIdx !== -1) {
                                    lastAppendedIndexRef.current = targetIdx;
                                    appendedSectionsRef.current.clear();
                                    appendedSectionsRef.current.add(targetIdx);
                                  }
                                }
                                renditionRef.current.display(item.href);
                              } catch (e) {
                                console.warn("TOC navigation error:", e);
                              }
                            }
                            setIsTocOpen(false);
                          }}
                        >
                          {cleanLabel}
                        </div>
                        {item.subitems && item.subitems.length > 0 && renderItems(item.subitems, depth + 1)}
                      </React.Fragment>
                    );
                  });
                };
                return renderItems(toc);
              })()}
            </div>
          </div>
        </div>
      )}
      {isSettingsOpen && (
        <div className="settings-panel-overlay" onClick={() => setIsSettingsOpen(false)}>
          <div className="settings-panel glass-panel" onClick={(e) => e.stopPropagation()}>
            <div className="settings-header">
              <h3>{tr('reader.reader_settings')}</h3>
              <button className="close-settings" onClick={() => setIsSettingsOpen(false)}>&times;</button>
            </div>

            <div className="settings-content">
              {/* Font Size Control (Arrow Stepper on E-Ink; Range Slider on Standard Devices) */}
              <div className="settings-section">
                <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h4>{tr('reader.font_size')}</h4>
                  <span className="value-tag" style={{ fontSize: '0.85rem', fontWeight: 'bold', color: isEinkActive() ? '#111111' : 'var(--color-primary)' }}>
                    {Math.round(((readerSettings.fontSize || 100) / 100) * 12)} pt
                  </span>
                </div>
                {isEinkActive() ? (
                  <div className="eink-font-stepper" role="group" aria-label="Font size controls">
                    <button
                      type="button"
                      className="eink-font-arrow-btn"
                      disabled={(readerSettings.fontSize || 100) <= 50}
                      onClick={() => updateSetting('fontSize', Math.max(50, (readerSettings.fontSize || 100) - 5))}
                      aria-label="Decrease font size"
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="15 18 9 12 15 6" />
                      </svg>
                      <span>{tr('reader.smaller')}</span>
                    </button>
                    <span className="eink-font-stepper-val">
                      {Math.round(((readerSettings.fontSize || 100) / 100) * 12)} pt
                    </span>
                    <button
                      type="button"
                      className="eink-font-arrow-btn"
                      disabled={(readerSettings.fontSize || 100) >= 125}
                      onClick={() => updateSetting('fontSize', Math.min(125, (readerSettings.fontSize || 100) + 5))}
                      aria-label="Increase font size"
                    >
                      <span>{tr('reader.larger')}</span>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                    </button>
                  </div>
                ) : (
                  <input
                    type="range"
                    min="50"
                    max="125"
                    value={Math.min(125, readerSettings.fontSize || 100)}
                    className="range-slider"
                    onChange={(e) => updateSetting('fontSize', parseInt(e.target.value))}
                  />
                )}
              </div>

              {/* Theme Selector */}
              <div className="settings-section">
                <h4>{tr('reader.theme')}</h4>
                <div className="theme-picker">
                  {['light', 'sepia', 'dark', 'obsidian'].map(t => (
                    <button
                      key={t}
                      className={`theme-btn ${t} ${readerSettings.theme === t ? 'active' : ''}`}
                      onClick={() => updateSetting('theme', t)}
                      title={t}
                    >
                      {t === 'light' ? 'A' : (t === 'sepia' ? 'A' : (t === 'dark' ? 'A' : 'A'))}
                    </button>
                  ))}
                </div>
              </div>

              {/* Font Selector */}
              <div className="settings-section">
                <h4>{tr('reader.font')}</h4>
                <div className="font-picker">
                  {fontOptions.map(f => (
                    <button
                      key={f.name}
                      className={`font-btn ${readerSettings.fontFamily === f.value ? 'active' : ''}`}
                      style={{ fontFamily: f.value }}
                      onClick={() => updateSetting('fontFamily', f.value)}
                      title={f.name}
                    >
                      {f.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Inline Bilingual Toggle */}
              <div className="settings-section row">
                <div className="settings-label">
                  <h4>{tr('reader.inline_bilingual')}</h4>
                  <p>{tr('reader.inline_bilingual_desc')}</p>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={readerSettings.isBilingual}
                    onChange={(e) => updateSetting('isBilingual', e.target.checked)}
                  />
                  <span className="slider round"></span>
                </label>
              </div>

              {/* OpenRouter API Key Settings */}
              <div className="settings-section">
                <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <div className="settings-label">
                    <h4 style={{ margin: 0 }}>OpenRouter API Key</h4>
                    <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                      {readerSettings.openrouterApiKey 
                        ? `Key active (${readerSettings.openrouterApiKey.slice(0, 10)}...${readerSettings.openrouterApiKey.slice(-4)})` 
                        : 'Stored locally in browser / app'}
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <button
                      type="button"
                      className="btn-api-action"
                      onClick={() => setShowApiKey(prev => !prev)}
                      title={showApiKey ? "Hide Key" : "Show Key"}
                      style={{ fontSize: '0.78rem', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer' }}
                    >
                      {showApiKey ? '🙈 Hide' : '👁️ Show'}
                    </button>
                    <button 
                      type="button" 
                      className="btn-api-action paste"
                      onClick={async () => {
                        const pasted = await readClipboardTextSafe();
                        if (pasted) {
                          updateSetting('openrouterApiKey', pasted);
                          setDebugMsg("OpenRouter API Key pasted!");
                        } else {
                          setDebugMsg("Clipboard empty — copy your key first or long-press the field to Paste.");
                        }
                      }}
                      title="Paste API Key from Clipboard"
                    >
                      📋 Paste
                    </button>
                    {readerSettings.openrouterApiKey && (
                      <button 
                        type="button" 
                        className="btn-api-action clear"
                        onClick={() => updateSetting('openrouterApiKey', '')}
                        title="Clear API Key"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type={showApiKey ? "text" : "password"}
                  inputMode="none"
                  value={readerSettings.openrouterApiKey || ''}
                  onChange={(e) => updateSetting('openrouterApiKey', e.target.value.trim())}
                  onPaste={(e) => {
                    const pasted = e.clipboardData?.getData('text')?.trim();
                    if (pasted) {
                      e.preventDefault();
                      updateSetting('openrouterApiKey', pasted);
                      setDebugMsg("OpenRouter API Key pasted!");
                    }
                  }}
                  className="settings-api-input"
                  placeholder="Tap Paste (or long-press here) to insert sk-or-v1-..."
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck="false"
                />
              </div>

              {/* AI Translation Model Selector */}
              <div className="settings-section">
                <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <div className="settings-label">
                    <h4 style={{ margin: 0 }}>AI Machine Translation Model</h4>
                    <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                      OpenRouter model for swipe-left sentence translations
                    </p>
                  </div>
                </div>
                <select
                  value={readerSettings.translationModel || 'qwen/qwen-2.5-72b-instruct'}
                  onChange={(e) => { updateSetting('translationModel', e.target.value); updateSetting('aiModelUserSet', true); }}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--glass-border)',
                    background: 'var(--bg-glass-input)',
                    color: 'var(--text-primary)',
                    fontSize: '0.85rem',
                    outline: 'none',
                    fontWeight: '500'
                  }}
                >
                  {TRANSLATION_MODELS.map(m => (
                    <option key={m.id} value={m.id} style={{ background: '#1e1e2e', color: '#ffffff' }}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Chinese Character Variant Selector (Chinese books only) */}
              {isChineseBook && (
                <div className="settings-section">
                  <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <div className="settings-label">
                      <h4 style={{ margin: 0 }}>Chinese Character Variant</h4>
                      <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                        Convert text on-the-fly between Simplified & Traditional Chinese
                      </p>
                    </div>
                  </div>
                  <select
                    value={readerSettings.chineseVariant || 'original'}
                    onChange={(e) => updateSetting('chineseVariant', e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--glass-border)',
                      background: 'var(--bg-glass-input)',
                      color: 'var(--text-primary)',
                      fontSize: '0.85rem',
                      outline: 'none',
                      fontWeight: '500'
                    }}
                  >
                    <option value="original" style={{ background: '#1e1e2e', color: '#ffffff' }}>Original (As in EPUB)</option>
                    <option value="s2t" style={{ background: '#1e1e2e', color: '#ffffff' }}>Simplified ➔ Traditional (简体 ➔ 繁體 s2t)</option>
                    <option value="t2s" style={{ background: '#1e1e2e', color: '#ffffff' }}>Traditional ➔ Simplified (繁體 ➔ 简体 t2s)</option>
                  </select>
                </div>
              )}

              {/* Translation Window Defaults & Swipe Order */}
              <div className="settings-section">
                <div className="settings-label">
                  <h4 style={{ margin: 0 }}>Translation Pop-Up Order &amp; Default</h4>
                  <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                    Reorder Left / Center / Right swipe panels and choose which opens first
                  </p>
                </div>
                <div className="swipe-order-list">
                  {normalizeSlideOrder(readerSettings.transSlideOrder, DEFAULT_TRANS_SLIDES).map((slideId, idx, arr) => {
                    const posLabel = idx === 0 ? 'Left' : (idx === 1 ? 'Center' : 'Right');
                    const isDef = (readerSettings.transDefaultSlide || 'human') === slideId;
                    const moveSlide = (delta) => {
                      const next = [...arr];
                      const swapIdx = idx + delta;
                      if (swapIdx < 0 || swapIdx >= next.length) return;
                      [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
                      updateSetting('transSlideOrder', next);
                    };
                    return (
                      <div key={slideId} className={`swipe-order-row ${isDef ? 'is-default' : ''}`}>
                        <div className="swipe-order-left">
                          <span className="swipe-order-pos">{posLabel}</span>
                          <span className="swipe-order-name">{({ original: tr('reader.slide_original'), machine: tr('reader.slide_ai') })[slideId] || TRANS_SLIDE_LABELS[slideId] || slideId}</span>
                        </div>
                        <div className="swipe-order-actions">
                          <button type="button" className="swipe-move-btn" disabled={idx === 0} onClick={() => moveSlide(-1)} title="Move earlier">↑</button>
                          <button type="button" className="swipe-move-btn" disabled={idx === arr.length - 1} onClick={() => moveSlide(1)} title="Move later">↓</button>
                          <button
                            type="button"
                            className={`swipe-default-btn ${isDef ? 'active' : ''}`}
                            onClick={() => updateSetting('transDefaultSlide', slideId)}
                          >
                            {isDef ? tr('reader.default_badge') : tr('reader.set_default')}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Word Analysis Curtain Defaults & Swipe Order */}
              <div className="settings-section">
                <div className="settings-label">
                  <h4 style={{ margin: 0 }}>Word Analysis Tabs &amp; Default</h4>
                  <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                    {tr('reader.settings_wa_desc')}
                  </p>
                </div>
                <div className="swipe-order-list">
                  {normalizeSlideOrder(readerSettings.dictSlideOrder, DEFAULT_DICT_SLIDES).map((slideId, idx, arr) => {
                    const posLabel = idx === Math.floor(arr.length / 2) ? `#${idx + 1} · Center` : `Tab ${idx + 1}`;
                    const isDef = (readerSettings.dictDefaultSlide || 'localdict') === slideId;
                    const moveSlide = (delta) => {
                      const next = [...arr];
                      const swapIdx = idx + delta;
                      if (swapIdx < 0 || swapIdx >= next.length) return;
                      [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
                      updateSetting('dictSlideOrder', next); updateSetting('dictSlideOrderUserSet', true);
                    };
                    return (
                      <div key={slideId} className={`swipe-order-row ${isDef ? 'is-default' : ''}`}>
                        <div className="swipe-order-left">
                          <span className="swipe-order-pos">{posLabel}</span>
                          <span className="swipe-order-name">{({ localdict: tr('reader.slide_dict'), dict: tr('reader.slide_examples'), concordance: tr('reader.slide_concord'), explain: tr('reader.slide_explain'), inflect: tr('reader.slide_inflect') })[slideId] || DICT_SLIDE_LABELS[slideId] || slideId}</span>
                        </div>
                        <div className="swipe-order-actions">
                          <button type="button" className="swipe-move-btn" disabled={idx === 0} onClick={() => moveSlide(-1)} title="Move earlier">↑</button>
                          <button type="button" className="swipe-move-btn" disabled={idx === arr.length - 1} onClick={() => moveSlide(1)} title="Move later">↓</button>
                          <button
                            type="button"
                            className={`swipe-default-btn ${isDef ? 'active' : ''}`}
                            onClick={() => { updateSetting('dictDefaultSlide', slideId); updateSetting('dictSlideOrderUserSet', true); }}
                          >
                            {isDef ? tr('reader.default_badge') : tr('reader.set_default')}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* RTL Indicator Badge */}
              {isRtl && (
                <div className="settings-section" style={{ backgroundColor: 'rgba(0, 242, 254, 0.08)', border: '1px solid rgba(0, 242, 254, 0.25)', borderRadius: '8px', padding: '10px 14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#B44B2A', fontWeight: 'bold', fontSize: '13px' }}>
                    <span>↔️ Right-to-Left (RTL) Mode Active</span>
                  </div>
                  <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                    Page turn controls, arrow keys, and tap navigation are mirrored for RTL layout.
                  </p>
                </div>
              )}

              {/* E-Ink Device Mode (Android Universal App) */}
              {IS_NATIVE_APP && (
                <div className="settings-section">
                  <div className="settings-label">
                    <h4 style={{ margin: 0 }}>E-Ink Device Mode</h4>
                    <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                      Auto-detected: {detectNativeEinkHardware() ? 'E-Ink Device' : 'Standard Android'}
                    </p>
                  </div>
                  <div className="mode-picker" style={{ marginTop: '8px' }}>
                    {[
                      { name: 'Auto', value: 'auto' },
                      { name: 'On', value: 'on' },
                      { name: 'Off', value: 'off' }
                    ].map(opt => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`mode-btn ${einkModePref === opt.value ? 'active' : ''}`}
                        onClick={() => {
                          const nextPref = setEinkModePreference(opt.value);
                          setEinkModePref(nextPref);
                          const nowEink = nextPref === 'on' ? true : (nextPref === 'off' ? false : detectNativeEinkHardware());
                          setReaderSettings(prev =>
                            prev.readingModeUserSet
                              ? prev
                              : { ...prev, readingMode: nowEink ? 'paginated' : 'scrolled' }
                          );
                        }}
                      >
                        {opt.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Reading Mode */}
              <div className="settings-section">
                <h4>{tr('reader.nav_mode')}</h4>
                <div className="mode-picker">
                  {[
                    { name: tr('reader.continuous'), value: 'scrolled' },
                    { name: tr('reader.page_turn'), value: 'paginated' }
                  ].map(m => (
                    <button
                      key={m.value}
                      className={`mode-btn ${readerSettings.readingMode === m.value ? 'active' : ''}`}
                      onClick={() => setReaderSettings(prev => ({ ...prev, readingMode: m.value, readingModeUserSet: true }))}
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Audiobook Integration Section */}
              <div className="settings-section">
                <div className="settings-label">
                  <h4 style={{ margin: 0 }}>{tr('reader.human_audiobook')}</h4>
                  <p style={{ fontSize: '0.72rem', opacity: 0.75, margin: '2px 0 0 0' }}>
                    {hasAudiobook
                      ? 'Synced audiobook is attached to this book and saved offline for playback & .be export.'
                      : 'Attach DRM-free audiobook files (.mp3, .m4b, .m4a) to sync human narration sentence-by-sentence.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsOpen(false);
                    setAudiobookModalMode('manual');
                    setIsAudiobookModalOpen(true);
                  }}
                  style={{
                    marginTop: '8px',
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: '10px',
                    border: '1px solid rgba(16, 185, 129, 0.45)',
                    background: 'rgba(16, 185, 129, 0.14)',
                    color: 'inherit',
                    fontSize: '0.86rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                  }}
                >
                  🎧 {hasAudiobook ? tr('reader.replace_audiobook_files') : tr('reader.add_audiobook_files')}
                </button>
              </div>

              {/* Saved Audio Storage Section (Real Files on Native & Desktop Local Folder; no destructive Clear Cache buttons) */}
              <div className="settings-section">
                <div className="settings-label">
                  <h4 style={{ margin: 0 }}>{tr('reader.saved_audio')}</h4>
                  <p style={{ fontSize: '0.72rem', opacity: 0.75, margin: '2px 0 0 0' }}>
                    Paid TTS narration &amp; synced audiobooks are preserved offline for free replay and portable Library Export.
                  </p>
                </div>
                <div
                  style={{
                    marginTop: '8px',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--glass-border)',
                    background: 'var(--bg-glass-input)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    fontSize: '0.8rem',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ opacity: 0.8 }}>{tr('reader.storage_location')}</span>
                    <strong>
                      {localAudioFolder.isNative
                        ? 'Device Files'
                        : localAudioFolder.connected
                          ? `Folder: ${localAudioFolder.folderName}`
                          : localAudioFolder.needsReconnect
                            ? `Reconnect: ${localAudioFolder.folderName}`
                            : 'Browser Storage'}
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ opacity: 0.8 }}>{tr('reader.this_book')}</span>
                    <strong>
                      {audioCacheStats.bookClips} {audioCacheStats.bookClips === 1 ? 'sentence' : 'sentences'} ({formatAudioBytes(audioCacheStats.bookBytes)})
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ opacity: 0.8 }}>{tr('reader.all_books_total')}</span>
                    <strong>
                      {audioCacheStats.totalClips} {audioCacheStats.totalClips === 1 ? 'sentence' : 'sentences'} ({formatAudioBytes(audioCacheStats.totalBytes)})
                    </strong>
                  </div>
                  {localAudioFolder.supported && (
                    <button
                      type="button"
                      disabled={isConnectingFolder}
                      onClick={async () => {
                        setIsConnectingFolder(true);
                        try {
                          await connectLocalAudioFolder({ pickNew: localAudioFolder.connected });
                          await refreshLocalFolderStatus();
                        } catch (_) {} finally {
                          setIsConnectingFolder(false);
                        }
                      }}
                      style={{
                        marginTop: '4px',
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        border: '1px solid rgba(56, 189, 248, 0.45)',
                        background: 'rgba(56, 189, 248, 0.14)',
                        color: 'inherit',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        cursor: isConnectingFolder ? 'wait' : 'pointer',
                      }}
                    >
                      📁 {isConnectingFolder
                        ? 'Connecting...'
                        : localAudioFolder.connected
                          ? `Change Local Folder (${localAudioFolder.folderName})`
                          : localAudioFolder.needsReconnect
                            ? `Reconnect Folder (${localAudioFolder.folderName})`
                            : 'Connect Local Storage Folder'}
                    </button>
                  )}
                </div>
              </div>

              {/* Layout Controls */}
              <div className="settings-section grid">
                <div className="layout-control">
                  <h4>{tr('reader.margins')}</h4>
                  <div className="control-group">
                    <button onClick={() => updateSetting('margin', Math.max(0, Number(readerSettings.margin) - 5))}>-</button>
                    <span>{readerSettings.margin}px</span>
                    <button onClick={() => updateSetting('margin', Math.min(200, Number(readerSettings.margin) + 5))}>+</button>
                  </div>
                </div>
                <div className="layout-control">
                  <h4>{tr('reader.para_spacing')}</h4>
                  <div className="control-group">
                    <button onClick={() => updateSetting('paragraphSpacing', Number(Math.max(0, parseFloat(readerSettings.paragraphSpacing) - 0.2).toFixed(1)))}>-</button>
                    <span>{readerSettings.paragraphSpacing}</span>
                    <button onClick={() => updateSetting('paragraphSpacing', Number(Math.min(5, parseFloat(readerSettings.paragraphSpacing) + 0.2).toFixed(1)))}>+</button>
                  </div>
                </div>
                <div className="layout-control">
                  <h4>{tr('reader.line_spacing')}</h4>
                  <div className="control-group">
                    <button onClick={() => updateSetting('lineHeight', Number(Math.max(1, parseFloat(readerSettings.lineHeight) - 0.1).toFixed(1)))}>-</button>
                    <span>{readerSettings.lineHeight}</span>
                    <button onClick={() => updateSetting('lineHeight', Number(Math.min(3, parseFloat(readerSettings.lineHeight) + 0.1).toFixed(1)))}>+</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* AI Model & Reasoning Picker Modal (shared across PC Desktop, Mobile Web, and Android) */}
      {isDictModelModalOpen && (
        <div className="dict-model-modal-backdrop" onClick={() => setIsDictModelModalOpen(false)}>
          <div className="dict-model-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>{tr('reader.modal_reasoning_title')}</h3>
              <button
                type="button"
                onClick={() => setIsDictModelModalOpen(false)}
                style={{ background: 'transparent', border: 'none', color: 'inherit', fontSize: '1.5rem', cursor: 'pointer', lineHeight: 1 }}
                aria-label="Close"
              >
                &times;
              </button>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '10px 12px',
                borderRadius: '10px',
                border: '1.5px solid rgba(128,128,128,0.25)',
                marginBottom: '14px',
              }}
            >
              <div>
                <div style={{ fontSize: '0.9rem', fontWeight: 700 }}>{tr('reader.modal_reasoning_label')}</div>
                <div style={{ fontSize: '0.75rem', opacity: 0.72, marginTop: '2px' }}>
                  {Boolean(readerSettings.aiReasoningEnabled)
                    ? tr('reader.modal_reasoning_on')
                    : tr('reader.modal_reasoning_off')}
                </div>
              </div>
              <button
                type="button"
                onClick={() => { updateSetting('aiReasoningEnabled', !Boolean(readerSettings.aiReasoningEnabled)); updateSetting('aiModelUserSet', true); }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '999px',
                  border: 'none',
                  fontWeight: 800,
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                  flexShrink: 0,
                  background: Boolean(readerSettings.aiReasoningEnabled) ? '#2563eb' : 'rgba(128,128,128,0.3)',
                  color: Boolean(readerSettings.aiReasoningEnabled) ? '#ffffff' : 'inherit',
                }}
              >
                {Boolean(readerSettings.aiReasoningEnabled) ? tr('reader.modal_on') : tr('reader.modal_off')}
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {TRANSLATION_MODELS.map((m) => {
                const activeId = readerSettings.translationModel || 'google/gemini-2.5-flash-lite';
                const isSelected = activeId === m.id;
                const est = estimateModelLookupPricing(m, Boolean(readerSettings.aiReasoningEnabled));
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`dict-model-option ${isSelected ? 'active' : ''}`}
                    onClick={() => { updateSetting('translationModel', m.id); updateSetting('aiModelUserSet', true); }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '8px' }}>
                      <span style={{ fontWeight: 800, fontSize: '0.92rem' }}>{m.short}</span>
                      <span style={{ fontSize: '0.78rem', fontWeight: 700, color: isSelected ? '#2563eb' : 'inherit', opacity: isSelected ? 1 : 0.85 }}>
                        ~{est.perCent} lookups / 1¢
                      </span>
                    </div>
                    <div style={{ fontSize: '0.74rem', opacity: 0.72 }}>
                      {est.effectiveOutLabel}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Task 6: One-Time Sample Book Notice Dialog -> triggers Task 4 Ghost Hand Live Tutorial */}
      {sampleGuidePhase === 'intro' && (
        <div className="be-sample-modal-backdrop" role="dialog" aria-modal="true" aria-label="Sample Book Notice">
          <div className="be-sample-modal-card">
            <div className="be-sample-modal-badge">{tr('reader.sample_badge')}</div>
            <h3 className="be-sample-modal-title">The Murder of Roger Ackroyd</h3>
            <p className="be-sample-modal-text">
              This book was created using our alignment tool from 2 separately published public domain epubs. Keep in mind that this sample is designed for French Speakers learning English. More samples will be added later.
            </p>
            <div className="be-sample-modal-actions">
              <button
                type="button"
                className="be-sample-btn-primary"
                onClick={runGhostHandTutorial}
              >
                {tr('reader.sample_ok')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Task 4: Ghost Hand Interactive Tutorial Overlay (directly on live book text & panels) */}
      {ghostHand.active && (
        <>
          <div className="be-ghost-caption-bar" role="status" aria-live="polite">
            <span className="be-ghost-caption-dot" aria-hidden="true" />
            <span className="be-ghost-caption-text">{ghostHand.caption}</span>
            <button type="button" className="be-ghost-skip-btn" onClick={stopGhostHandTutorial}>
              {tr('reader.sample_skip')}
            </button>
          </div>

          {ghostHand.rippleKey > 0 && (
            <div
              key={ghostHand.rippleKey}
              className={`be-ghost-ripple ${ghostHand.longPressing ? 'is-longpress' : ''}`}
              style={{ left: `${ghostHand.rippleX}px`, top: `${ghostHand.rippleY}px` }}
              aria-hidden="true"
            />
          )}

          <div
            className={`be-ghost-hand-cursor ${ghostHand.pressing ? 'is-pressing' : ''} ${ghostHand.longPressing ? 'is-longpress' : ''}`}
            style={{
              left: `${ghostHand.x}px`,
              top: `${ghostHand.y}px`,
              transitionDuration: `${ghostHand.transitionMs}ms`,
            }}
            aria-hidden="true"
          >
            {ghostHand.longPressing && <span className="be-ghost-hold-ring" />}
            <svg width="46" height="46" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path
                d="M19.5 6.5C17.8 6.5 16.5 7.8 16.5 9.5V24.2L13.2 21.4C11.8 20.2 9.7 20.4 8.5 21.8C7.4 23.1 7.6 25.1 8.9 26.2L17.9 34.8C19.8 36.6 22.3 37.6 24.9 37.6H29.2C34.5 37.6 38.8 33.3 38.8 28V20.5C38.8 18.8 37.5 17.5 35.8 17.5C34.9 17.5 34.1 17.9 33.5 18.5C33.2 17.1 32 16 30.5 16C29.4 16 28.4 16.6 27.9 17.4C27.4 16 26.1 15 24.5 15C23.7 15 23 15.3 22.5 15.7V9.5C22.5 7.8 21.2 6.5 19.5 6.5Z"
                fill="rgba(255, 255, 255, 0.9)"
                stroke="#0f172a"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </>
      )}

      {/* Task 3: Full Book Download & Upgrade Progress Overlay */}
      {(sampleUpgradeProgress.active || sampleUpgradeProgress.error) && (
        <div className="be-sample-modal-backdrop" role="dialog" aria-modal="true" aria-label="Downloading Full Book">
          <div className="be-sample-modal-card">
            <div className="be-sample-modal-badge">{tr('reader.sample_full_badge')}</div>
            <h3 className="be-sample-modal-title">
              {sampleUpgradeProgress.error ? tr('reader.sample_dl_failed') : tr('reader.sample_dl_title')}
            </h3>
            {sampleUpgradeProgress.error ? (
              <>
                <p className="be-sample-modal-text">{sampleUpgradeProgress.error}</p>
                <div className="be-sample-modal-actions">
                  <button
                    type="button"
                    className="be-sample-btn-secondary"
                    onClick={() => setSampleUpgradeProgress({ active: false, pct: 0, text: '', error: '' })}
                  >
                    {tr('reader.sample_close')}
                  </button>
                  <button type="button" className="be-sample-btn-primary" onClick={handleUpgradeSampleBook}>
                    {tr('reader.sample_retry')}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="be-sample-modal-text" style={{ marginBottom: '12px' }}>
                  {sampleUpgradeProgress.text || 'Downloading full 27-chapter book & synced audiobook...'}
                </p>
                <div className="be-upgrade-progress-track">
                  <div
                    className="be-upgrade-progress-fill"
                    style={{ width: `${Math.max(4, sampleUpgradeProgress.pct)}%` }}
                  />
                </div>
                <div className="be-upgrade-progress-pct">{sampleUpgradeProgress.pct}%</div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Audiobook Purchase / Attach & OpenAI Whisper Alignment Modal */}
      <AudiobookAttachModal
        isOpen={isAudiobookModalOpen}
        onClose={() => setIsAudiobookModalOpen(false)}
        mode={audiobookModalMode}
        audiobookOffer={audiobookOffer}
        bookId={bookId}
        epubData={bookDataRef.current?.file || null}
        bookLanguage={bookLanguage}
        bgAlignError={bgAbAlign.error}
        onClearBgAlignError={() => setBgAbAlign((prev) => ({ ...prev, error: '' }))}
        onStartBackgroundAlign={startBackgroundAudiobookAlignment}
        onResumeBackgroundJob={resumeBackgroundAudiobookJob}
        onAudiobookAligned={reloadAttachedAudiobook}
        onRequestSignIn={() => {
          setIsAudiobookModalOpen(false);
          setAiCreditModalMode('signin');
        }}
        onRequestPurchaseCredits={() => {
          setAiCreditModalMode('manage');
        }}
        onBalanceUpdated={(bal) => {
          if (bal && typeof bal.balance_usd === 'number') {
            setAiCreditInfo((prev) => ({ ...(prev || {}), ...bal }));
          }
        }}
      />

      {/* Image Enlarge Modal Overlay */}
      {enlargedImageSrc && (
        <div 
          className="image-modal-overlay" 
          onClick={() => setEnlargedImageSrc(null)}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.85)',
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
            zIndex: 4500,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div 
            className="image-modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'relative',
              maxWidth: '95vw',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center'
            }}
          >
            <button
              className="close-image-modal"
              onClick={() => setEnlargedImageSrc(null)}
              style={{
                position: 'absolute',
                top: '-45px',
                right: '0px',
                background: 'rgba(255, 255, 255, 0.25)',
                border: '1px solid rgba(255, 255, 255, 0.4)',
                color: '#ffffff',
                fontSize: '24px',
                width: '36px',
                height: '36px',
                borderRadius: '50%',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(0,0,0,0.3)'
              }}
            >
              &times;
            </button>
            <img 
              src={enlargedImageSrc} 
              alt="Enlarged Book Illustration" 
              style={{
                maxWidth: '100%',
                maxHeight: '85vh',
                objectFit: 'contain',
                borderRadius: '8px',
                boxShadow: '0 12px 40px rgba(0, 0, 0, 0.6)'
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
