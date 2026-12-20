import React, { useState, useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import Splash from './components/Splash';
import Store from './components/Store';
import Library from './components/Library';
import Reader from './components/Reader';
import WordHistory from './components/WordHistory';
import AccountModal from './components/AccountModal';
import DeviceLinkModal from './components/DeviceLinkModal';
import { alignmentManager } from './services/AlignmentManager';
import {
  getAuthState,
  subscribeAuth,
  shouldShowInitialSignInPrompt,
  markSignInSkipped,
  verifyStoredSession,
  completeExternalTokenSignIn,
} from './services/ReaderAuthService';
import { flushPendingSync } from './services/ReadingSyncService';
import {
  fetchAiCreditBalance,
  getCachedAiCreditBalance,
  formatAiCreditUsd,
  createAiCreditCheckoutSession,
  verifyAiCreditCheckoutSession,
} from './services/AiCreditService';
import { useI18n } from './i18n';
import {
  isNativePlatform,
  ackPendingAuthToken,
  consumePendingNativeAuth,
  consumePendingImportFile,
  deleteTempImportFile,
  openExternalUrl,
} from './services/PlatformBridge';
import './AppShell.css';

const VALID_TABS = new Set(['Home', 'Library', 'Store', 'Words']);
const IS_NATIVE_APP = isNativePlatform();

function WordsIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </svg>
  );
}

function AlignerIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="4" y1="7" x2="20" y2="7" />
      <line x1="4" y1="12" x2="14" y2="12" />
      <line x1="4" y1="17" x2="18" y2="17" />
    </svg>
  );
}

function HomeIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
    </svg>
  );
}

function ReaderIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </svg>
  );
}

function BookstoreIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
      <line x1="3" y1="6" x2="21" y2="6" />
      <path d="M16 10a4 4 0 0 1-8 0" />
    </svg>
  );
}

function AccountIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M20 21a8 8 0 0 0-16 0" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

function App() {
  const { lang, setLang, t, languages } = useI18n();
  const portalHomeUrl = lang === 'en' ? 'https://bilingualedition.com/' : `https://bilingualedition.com/${lang}/`;
  const getInitialBookId = () => {
    try {
      if (typeof window !== 'undefined' && window.location) {
        const p = String(window.location.pathname || '').replace(/\/+$/, '');
        if (p === '/link' || new URLSearchParams(window.location.search || '').has('link')) {
          return null;
        }
      }
      if (typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem('bilingual_last_active_book_id');
        return saved ? Number(saved) : null;
      }
    } catch (e) {}
    return null;
  };

  const [activeTab, setActiveTab] = useState(IS_NATIVE_APP ? 'Home' : 'Library'); // Native starts on Home; Web reader.bilingualedition.com starts on Library
  const [activeBookId, setActiveBookId] = useState(getInitialBookId());
  const [authState, setAuthState] = useState(getAuthState());
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [isFirstRunPrompt, setIsFirstRunPrompt] = useState(false);
  const [deviceLinkState, setDeviceLinkState] = useState(() => {
    try {
      if (typeof window !== 'undefined' && window.location) {
        const path = String(window.location.pathname || '').replace(/\/+$/, '');
        const params = new URLSearchParams(window.location.search || '');
        const linkParam = params.get('code') || params.get('link') || '';
        if (path === '/link' || params.has('link')) {
          return { open: true, code: linkParam };
        }
      }
    } catch (_) {}
    return { open: false, code: '' };
  });
  const [aiCreditInfo, setAiCreditInfo] = useState(() => getCachedAiCreditBalance());
  const [avatarImgFailed, setAvatarImgFailed] = useState(false);
  const [isSyncingAiCredit, setIsSyncingAiCredit] = useState(false);

  useEffect(() => {
    setAvatarImgFailed(false);
  }, [authState?.user?.avatar_url]);
  const [isStartingCreditCheckout, setIsStartingCreditCheckout] = useState(false);
  const [nativeImportStatus, setNativeImportStatus] = useState(null); // { fileName, message }
  const pendingCreditSessionRef = useRef(null);
  const [storeHeader, setStoreHeader] = useState(() => {
    if (typeof window !== 'undefined' && window.__beStoreHeaderState) {
      return window.__beStoreHeaderState;
    }
    return {
      sourceLabel: 'Select',
      sourceFlagUrl: null,
      translationLabel: 'English',
      translationFlagUrl: 'https://flagcdn.com/w40/us.png',
      showControls: true,
    };
  });

  const handleTabChange = (nextTab) => {
    const safeTab = VALID_TABS.has(nextTab) ? nextTab : (IS_NATIVE_APP ? 'Home' : 'Library');
    if (activeBookId) {
      flushPendingSync();
      setActiveBookId(null);
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem('bilingual_last_active_book_id');
        }
      } catch (e) {}
    }
    setActiveTab(safeTab);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('bilingual_last_active_tab', safeTab);
      }
    } catch (e) {}
  };

  useEffect(() => {
    const backendUrl = 'https://bilingual-epub-generator-622300804783.us-central1.run.app';
    const secretKey = '_7Ubp5:vY7u~!EszL}4e';
    alignmentManager.syncJobsWithServer(backendUrl, secretKey);

    const unsubAuth = subscribeAuth((nextState) => {
      setAuthState(nextState);
    });

    // Silently verify cached session (or SSO cookie from another subdomain) & flush offline sync
    verifyStoredSession().then((valid) => {
      if (valid) {
        flushPendingSync();
      } else {
        const isDeviceLinkUrl = typeof window !== 'undefined' && window.location && (
          String(window.location.pathname || '').replace(/\/+$/, '') === '/link' ||
          new URLSearchParams(window.location.search || '').has('link')
        );
        const shouldPrompt = !isDeviceLinkUrl && (IS_NATIVE_APP
          ? !getAuthState().isAuthenticated
          : shouldShowInitialSignInPrompt());
        if (shouldPrompt) {
          setIsFirstRunPrompt(true);
          setIsAccountModalOpen(true);
        }
      }
    });

    const handleSwitchTab = (e) => {
      if (e && e.detail && VALID_TABS.has(e.detail)) {
        flushPendingSync();
        setActiveBookId(null);
        setActiveTab(e.detail);
      }
    };
    window.addEventListener('switchTab', handleSwitchTab);

    const handleOpenUnifiedAuth = () => {
      setIsFirstRunPrompt(false);
      setIsAccountModalOpen(true);
    };
    window.addEventListener('openUnifiedAuthModal', handleOpenUnifiedAuth);

    const handleStoreHeaderState = (e) => {
      if (e && e.detail) {
        setStoreHeader(e.detail);
      }
    };
    window.addEventListener('storeHeaderStateChanged', handleStoreHeaderState);

    let inFlightNativeToken = null;
    let completedNativeToken = null;

    const handleNativeAuthToken = async (rawToken, encodedUser = null) => {
      if (!rawToken || typeof rawToken !== 'string') return;
      const cleanToken = rawToken.trim();
      if (!cleanToken) return;
      if (cleanToken === inFlightNativeToken || cleanToken === completedNativeToken) return;

      inFlightNativeToken = cleanToken;
      try {
        const res = await completeExternalTokenSignIn(cleanToken, encodedUser);
        if (res.success) {
          completedNativeToken = cleanToken;
          ackPendingAuthToken(cleanToken);
          flushPendingSync();
          setIsAccountModalOpen(false);
          setIsFirstRunPrompt(false);
        }
      } finally {
        if (inFlightNativeToken === cleanToken) {
          inFlightNativeToken = null;
        }
      }
    };

    const checkPendingNativeAuth = () => {
      const pending = consumePendingNativeAuth();
      if (pending && pending.token) {
        handleNativeAuthToken(pending.token, pending.userHint);
      }
    };

    const onNativeAuthEvent = (e) => {
      if (e?.detail?.token) {
        handleNativeAuthToken(e.detail.token, e.detail.u || null);
      }
    };
    window.addEventListener('nativeAuthTokenReceived', onNativeAuthEvent);

    const handledImportKeys = new Set();
    const handleNativeFileImportPayload = async (detail) => {
      if (!detail) return;
      const dedupeKey = detail.cachePath || detail.absolutePath || (detail.base64 ? `${detail.fileName}:${detail.base64.length}` : '');
      if (!dedupeKey || handledImportKeys.has(dedupeKey)) return;
      handledImportKeys.add(dedupeKey);

      const fileName = detail.fileName || 'imported_book.be';
      setNativeImportStatus({ fileName, message: `Opening ${fileName}...` });

      try {
        let arrayBuffer = null;

        if (detail.absolutePath && typeof Capacitor !== 'undefined' && typeof Capacitor.convertFileSrc === 'function') {
          try {
            const fileUrl = detail.absolutePath.startsWith('file://')
              ? detail.absolutePath
              : `file://${detail.absolutePath}`;
            const resp = await fetch(Capacitor.convertFileSrc(fileUrl));
            if (resp.ok) {
              arrayBuffer = await resp.arrayBuffer();
            }
          } catch (fetchErr) {
            console.warn('[NativeImport] convertFileSrc fetch fallback:', fetchErr);
          }
        }

        if (!arrayBuffer && detail.cachePath) {
          const { Filesystem, Directory } = await import('@capacitor/filesystem');
          const fileContent = await Filesystem.readFile({
            path: detail.cachePath,
            directory: Directory.Cache,
          });
          if (fileContent && fileContent.data) {
            const binaryStr = window.atob(fileContent.data);
            const len = binaryStr.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) {
              bytes[i] = binaryStr.charCodeAt(i);
            }
            arrayBuffer = bytes.buffer;
          }
        }

        if (!arrayBuffer && detail.base64) {
          const binaryStr = window.atob(detail.base64);
          const len = binaryStr.length;
          const bytes = new Uint8Array(len);
          for (let i = 0; i < len; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
          }
          arrayBuffer = bytes.buffer;
        }

        if (!arrayBuffer) {
          throw new Error('Could not read incoming book file.');
        }

        const { importLocalBookBundleDetailed } = await import('./services/AutoImportService');
        const result = await importLocalBookBundleDetailed(arrayBuffer, fileName, { openIfDuplicate: !detail.stayInLibrary });
        if (result && result.bookId) {
          window.dispatchEvent(new CustomEvent('beLibraryUpdated'));
          if (detail.stayInLibrary) {
            const audioMsg = result.audioCount > 0 ? ` (+${result.audioCount} audio clips)` : '';
            window.dispatchEvent(new CustomEvent('wifiTransferImportComplete', {
              detail: { fileName, title: result.title || fileName, audioCount: result.audioCount || 0 }
            }));
            setNativeImportStatus({ fileName, message: `Added "${result.title || fileName}" to Library${audioMsg}` });
            setTimeout(() => setNativeImportStatus(null), 3200);
          } else {
            setIsAccountModalOpen(false);
            setIsFirstRunPrompt(false);
            setActiveTab('Library');
            setActiveBookId(result.bookId);
            try {
              localStorage.setItem('bilingual_last_active_tab', 'Library');
              localStorage.setItem('bilingual_last_active_book_id', String(result.bookId));
            } catch (_) {}
            const audioMsg = result.audioCount > 0 ? ` (+${result.audioCount} audio clips)` : '';
            setNativeImportStatus({ fileName, message: `Opened "${result.title || fileName}"${audioMsg}` });
            setTimeout(() => setNativeImportStatus(null), 2600);
          }
        } else {
          setNativeImportStatus(null);
          alert(`Could not open "${fileName}". Make sure it is a valid .be, .zip, or .epub book.`);
        }
      } catch (err) {
        console.error('[NativeImport] Failed opening incoming file:', err);
        setNativeImportStatus(null);
        alert(`Could not open "${fileName}": ${err?.message || 'Read error'}`);
      } finally {
        if (detail.cachePath) {
          deleteTempImportFile(detail.cachePath);
        }
      }
    };

    const checkPendingNativeImport = () => {
      try {
        const raw = consumePendingImportFile();
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed) {
            handleNativeFileImportPayload(parsed);
          }
        }
      } catch (_) {}
    };

    const onNativeImportEvent = (e) => {
      if (e?.detail) {
        // Also clear pending buffer so resume doesn't double-trigger
        consumePendingImportFile();
        handleNativeFileImportPayload(e.detail);
      }
    };
    window.addEventListener('importFileFromNativeIntent', onNativeImportEvent);

    const onWindowFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        checkPendingNativeAuth();
        checkPendingNativeImport();
      }
    };
    const onWindowFocus = () => {
      checkPendingNativeAuth();
      checkPendingNativeImport();
    };
    window.addEventListener('focus', onWindowFocus);
    document.addEventListener('visibilitychange', onWindowFocusOrVisible);

    checkPendingNativeAuth();
    checkPendingNativeImport();

    // Flush pending sync when native Android/iOS app moves to background, and check pending OAuth / incoming .be file on resume
    let capStatePromise = null;
    try {
      import('@capacitor/app').then(({ App: CapApp }) => {
        capStatePromise = CapApp.addListener('appStateChange', ({ isActive }) => {
          if (!isActive) {
            flushPendingSync();
          } else {
            checkPendingNativeAuth();
            checkPendingNativeImport();
          }
        });
      }).catch(() => {});
    } catch (_) {}

    return () => {
      unsubAuth();
      window.removeEventListener('switchTab', handleSwitchTab);
      window.removeEventListener('openUnifiedAuthModal', handleOpenUnifiedAuth);
      window.removeEventListener('storeHeaderStateChanged', handleStoreHeaderState);
      window.removeEventListener('nativeAuthTokenReceived', onNativeAuthEvent);
      window.removeEventListener('importFileFromNativeIntent', onNativeImportEvent);
      window.removeEventListener('focus', onWindowFocus);
      document.removeEventListener('visibilitychange', onWindowFocusOrVisible);
      if (capStatePromise) {
        capStatePromise.then((handle) => handle?.remove?.()).catch(() => {});
      }
    };
  }, []);

  const storeBackHandlerRef = useRef(null);
  const readerBackHandlerRef = useRef(null);
  const wordsBackHandlerRef = useRef(null);
  const navStateRef = useRef({ activeBookId: null, activeTab: 'Home', isAccountModalOpen: false, isFirstRunPrompt: false, isAuthenticated: false });
  useEffect(() => {
    navStateRef.current = {
      activeBookId,
      activeTab,
      isAccountModalOpen,
      isFirstRunPrompt,
      isAuthenticated: Boolean(authState.isAuthenticated),
    };
  }, [activeBookId, activeTab, isAccountModalOpen, isFirstRunPrompt, authState.isAuthenticated]);

  // Handle Stripe AI Credit Checkout return URL on Web (?ai_credit_session_id=cs_...)
  useEffect(() => {
    if (IS_NATIVE_APP || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('ai_credit_session_id');
    if (!sessionId) return;

    window.history.replaceState({}, document.title, window.location.pathname);

    const activeInOtherTab = (() => {
      try { return localStorage.getItem('be_ai_credit_active_session') === sessionId; } catch (_) { return false; }
    })();

    if (window.opener || activeInOtherTab) {
      try {
        localStorage.setItem('be_ai_credit_paid_session', JSON.stringify({ sessionId, ts: Date.now() }));
      } catch (_) {}
      setTimeout(() => { try { window.close(); } catch (_) {} }, 500);
      return;
    }

    verifyAiCreditCheckoutSession(sessionId)
      .then((res) => {
        if (res && res.paid) {
          setAiCreditInfo(res);
          window.dispatchEvent(new CustomEvent('beAiCreditUpdated', { detail: res }));
        }
      })
      .catch(() => {});
  }, []);

  // Keep Web & Native header / Library AI Credit balance synced with account auth & Stripe top-ups
  const handleSyncAiCredit = async () => {
    if (!authState.isAuthenticated) {
      setIsFirstRunPrompt(false);
      setIsAccountModalOpen(true);
      return;
    }
    setIsSyncingAiCredit(true);
    try {
      const data = await fetchAiCreditBalance();
      if (data) {
        setAiCreditInfo(data);
        window.dispatchEvent(new CustomEvent('beAiCreditUpdated', { detail: data }));
      }
    } catch (_) {
    } finally {
      setIsSyncingAiCredit(false);
    }
  };

  const handleAddAiCredits = async () => {
    if (!authState.isAuthenticated) {
      setIsFirstRunPrompt(false);
      setIsAccountModalOpen(true);
      return;
    }
    if (isStartingCreditCheckout) return;
    setIsStartingCreditCheckout(true);
    try {
      const { url, sessionId } = await createAiCreditCheckoutSession();
      pendingCreditSessionRef.current = sessionId;
      try {
        localStorage.setItem('be_ai_credit_active_session', sessionId);
      } catch (_) {}
      if (!openExternalUrl(url, { fallbackWindowFeatures: '' })) {
        window.location.href = url;
      }
    } catch (err) {
      alert(err?.message || 'Unable to start AI Credit checkout. Please try again.');
    } finally {
      setIsStartingCreditCheckout(false);
    }
  };

  useEffect(() => {
    if (!authState.isAuthenticated) {
      setAiCreditInfo(null);
      return;
    }
    let cancelled = false;
    fetchAiCreditBalance()
      .then((data) => {
        if (!cancelled && data) setAiCreditInfo(data);
      })
      .catch(() => {});

    const onCreditUpdated = (e) => {
      if (e?.detail && typeof e.detail.balance_usd === 'number') {
        setAiCreditInfo(e.detail);
      }
    };

    const verifyPendingIfAny = async (explicitSessionId = null) => {
      const sid = explicitSessionId || pendingCreditSessionRef.current || (() => {
        try { return localStorage.getItem('be_ai_credit_active_session'); } catch (_) { return null; }
      })();
      if (!sid) return;
      try {
        const res = await verifyAiCreditCheckoutSession(sid);
        if (res && res.paid) {
          pendingCreditSessionRef.current = null;
          try {
            localStorage.removeItem('be_ai_credit_active_session');
            localStorage.removeItem('be_ai_credit_paid_session');
          } catch (_) {}
          setAiCreditInfo(res);
          window.dispatchEvent(new CustomEvent('beAiCreditUpdated', { detail: res }));
        }
      } catch (_) {}
    };

    const onStorage = (e) => {
      if (e.key === 'be_ai_credit_paid_session' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed?.sessionId) verifyPendingIfAny(parsed.sessionId);
        } catch (_) {}
      }
    };
    const onFocus = () => {
      if (pendingCreditSessionRef.current) {
        verifyPendingIfAny();
      } else if (IS_NATIVE_APP) {
        fetchAiCreditBalance().then((data) => { if (!cancelled && data) setAiCreditInfo(data); }).catch(() => {});
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') onFocus();
    };

    window.addEventListener('beAiCreditUpdated', onCreditUpdated);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      window.removeEventListener('beAiCreditUpdated', onCreditUpdated);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [authState.isAuthenticated]);

  // Allow child screens (e.g., Store BookDetail Add to Favorites) to trigger the unified Sign-In modal
  useEffect(() => {
    const onOpenAuth = () => {
      setIsFirstRunPrompt(false);
      setIsAccountModalOpen(true);
    };
    window.addEventListener('beOpenAccountModal', onOpenAuth);
    return () => window.removeEventListener('beOpenAccountModal', onOpenAuth);
  }, []);

  // Route all external <a href="http..."> clicks on native Android to the system default browser
  // so pressing Back in the browser returns straight to our app.
  useEffect(() => {
    if (!IS_NATIVE_APP) return;
    const handleExternalLinkClick = (e) => {
      const anchor = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!anchor) return;
      const href = anchor.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href)) {
        e.preventDefault();
        e.stopPropagation();
        openExternalUrl(href);
      }
    };
    document.addEventListener('click', handleExternalLinkClick, true);
    return () => document.removeEventListener('click', handleExternalLinkClick, true);
  }, []);

  // Persistent Native Android Hardware Back Button handler (never drops back presses during state transitions)
  useEffect(() => {
    let capListenerPromise = null;
    const handleHardwareBack = (CapApp) => {
      const st = navStateRef.current;
      if (st.isAccountModalOpen) {
        if (st.isFirstRunPrompt && !st.isAuthenticated) {
          markSignInSkipped();
        }
        setIsAccountModalOpen(false);
        return;
      }
      // Reading a book -> close Word Analysis / reader modals first, else back to Library
      if (st.activeBookId) {
        if (readerBackHandlerRef.current && readerBackHandlerRef.current()) {
          return;
        }
        flushPendingSync();
        setActiveBookId(null);
        setActiveTab('Library');
        try { localStorage.removeItem('bilingual_last_active_book_id'); } catch (_) {}
        return;
      }
      // Viewing Word History sub-modals / mobile book detail -> handle inside Words first
      if (st.activeTab === 'Words' && wordsBackHandlerRef.current && wordsBackHandlerRef.current()) {
        return;
      }
      // Viewing a Bookstore book detail -> back to main Bookstore
      if (st.activeTab === 'Store' && storeBackHandlerRef.current && storeBackHandlerRef.current()) {
        return;
      }
      // On main Bookstore, Words, or Library -> go to Home (native) or Library (web)
      const rootTab = IS_NATIVE_APP ? 'Home' : 'Library';
      if (st.activeTab !== rootTab) {
        setActiveTab(rootTab);
        return;
      }
      // On Home -> exit app
      if (CapApp && typeof CapApp.exitApp === 'function') {
        flushPendingSync().finally(() => CapApp.exitApp());
      }
    };

    try {
      import('@capacitor/app').then(({ App: CapApp }) => {
        capListenerPromise = CapApp.addListener('backButton', () => handleHardwareBack(CapApp));
      }).catch(() => {});
    } catch (e) {}

    const suppressNextPopRef = { current: false };
    window.__beSuppressNextPop = () => { suppressNextPopRef.current = true; };

    const handlePopState = () => {
      if (suppressNextPopRef.current) {
        suppressNextPopRef.current = false;
        return;
      }
      handleHardwareBack(null);
    };

    const handleWebOverlayHistory = (e) => {
      if (IS_NATIVE_APP || typeof window === 'undefined' || !window.history) return;
      const action = e?.detail?.action;
      if (action === 'push') {
        if (window.history.state?.beNav !== 'reader_overlay') {
          window.history.pushState({ beNav: 'reader_overlay' }, '');
        }
      } else if (action === 'pop') {
        if (window.history.state?.beNav === 'reader_overlay') {
          suppressNextPopRef.current = true;
          window.history.back();
        }
      }
    };

    if (typeof window !== 'undefined') {
      if (!IS_NATIVE_APP && window.history && !window.history.state?.beNav) {
        try { window.history.replaceState({ beNav: 'library' }, ''); } catch (_) {}
      }
      window.addEventListener('popstate', handlePopState);
      window.addEventListener('beWebOverlayHistory', handleWebOverlayHistory);
    }

    return () => {
      if (capListenerPromise) {
        capListenerPromise.then((handle) => handle?.remove?.()).catch(() => {});
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('popstate', handlePopState);
        window.removeEventListener('beWebOverlayHistory', handleWebOverlayHistory);
      }
    };
  }, []);

  const handleBookSelect = (bookId) => {
    setActiveTab('Library');
    setActiveBookId(bookId);
    if (!IS_NATIVE_APP && typeof window !== 'undefined' && window.history) {
      try {
        if (window.history.state?.beNav !== 'book') {
          window.history.pushState({ beNav: 'book', bookId }, '');
        }
      } catch (_) {}
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('bilingual_last_active_book_id', String(bookId));
      }
    } catch (e) {}
  };

  const handleBackToLibrary = () => {
    flushPendingSync();
    setActiveBookId(null);
    setActiveTab('Library');
    if (!IS_NATIVE_APP && typeof window !== 'undefined' && window.history) {
      try {
        if (window.history.state?.beNav === 'book' || window.history.state?.beNav === 'reader_overlay') {
          if (typeof window.__beSuppressNextPop === 'function') window.__beSuppressNextPop();
          window.history.back();
        }
      } catch (_) {}
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('bilingual_last_active_book_id');
      }
    } catch (e) {}
  };

  const openAccountModal = () => {
    setIsFirstRunPrompt(false);
    setIsAccountModalOpen(true);
  };

  const shortUserName = authState?.user?.full_name
    ? authState.user.full_name.split(' ')[0]
    : (authState?.user?.email ? authState.user.email.split('@')[0] : 'Account');

  const userInitial = (authState?.user?.full_name || authState?.user?.email || 'U').charAt(0).toUpperCase();

  const renderAccountButton = () => (
    <button
      type="button"
      className={`be-account-trigger ${authState.isAuthenticated ? 'is-signed-in' : ''}`}
      onClick={openAccountModal}
      title={authState.isAuthenticated ? `Signed in as ${authState.user.email}` : 'Sign in to BilingualEdition'}
    >
      {authState.isAuthenticated ? (
        <>
          {authState.user?.avatar_url && !avatarImgFailed ? (
            <img
              src={authState.user.avatar_url}
              alt=""
              className="be-account-trigger-avatar"
              referrerPolicy="no-referrer"
              onError={() => setAvatarImgFailed(true)}
            />
          ) : (
            <span className="be-account-trigger-initial">{userInitial}</span>
          )}
          <ChevronDownIcon />
        </>
      ) : (
        <>
          <AccountIcon />
          <span>{t('nav.sign_in')}</span>
        </>
      )}
    </button>
  );

  const isNativeStoreTab = IS_NATIVE_APP && activeTab === 'Store';

  return (
    <div className={`app-shell-wrapper ${activeBookId ? 'in-reader' : ''} ${isNativeStoreTab ? 'is-native-store' : ''}`}>
      {/* Unified Top Header Bar (Desktop & Mobile) — Hidden while inside Reader for full 100vh reading */}
      {!activeBookId && (
        <header className={`app-top-header ${isNativeStoreTab ? 'is-store-ribbon' : ''}`}>
          {IS_NATIVE_APP ? (
            <button
              type="button"
              onClick={() => handleTabChange('Home')}
              className={`desktop-header-brand ${isNativeStoreTab ? '' : 'web-header-brand'}`}
              style={{ cursor: 'pointer', background: 'none', border: 'none', padding: 0 }}
            >
              <img src="/logo.svg?v=3" alt="BilingualEdition" className="desktop-header-logo" />
              {isNativeStoreTab ? (
                <span className="desktop-header-title">
                  B<span style={{ color: '#B44B2A', fontStyle: 'italic' }}>E</span>
                </span>
              ) : (
                <>
                  <span className="desktop-header-title web-brand-full">
                    Bilingual<span style={{ color: '#B44B2A', fontStyle: 'italic' }}>Edition</span>
                  </span>
                  <span className="desktop-header-title web-brand-short" aria-hidden="true">
                    B<span style={{ color: '#B44B2A', fontStyle: 'italic' }}>E</span>
                  </span>
                </>
              )}
            </button>
          ) : (
            <a
              href={portalHomeUrl}
              className="desktop-header-brand web-header-brand"
              style={{ cursor: 'pointer', textDecoration: 'none' }}
            >
              <img src="/logo.svg?v=3" alt="BilingualEdition" className="desktop-header-logo" />
              <span className="desktop-header-title web-brand-full">
                Bilingual<span style={{ color: '#B44B2A', fontStyle: 'italic' }}>Edition</span>
              </span>
              <span className="desktop-header-title web-brand-short" aria-hidden="true">
                B<span style={{ color: '#B44B2A', fontStyle: 'italic' }}>E</span>
              </span>
            </a>
          )}

          {!isNativeStoreTab && (
            <div className="web-mobile-header-credits" aria-label={t('credits.label')}>
              <button
                type="button"
                className="web-mobile-credits-pill"
                onClick={authState.isAuthenticated ? handleSyncAiCredit : openAccountModal}
                title={authState.isAuthenticated ? t('credits.label') : t('credits.sign_in_hint')}
              >
                <span className="web-mobile-credits-label">{t('credits.label')}</span>
                <span className="web-mobile-credits-val">
                  {authState.isAuthenticated
                    ? (aiCreditInfo && typeof aiCreditInfo.balance_usd === 'number'
                        ? formatAiCreditUsd(aiCreditInfo.balance_usd)
                        : '$0.00')
                    : t('nav.sign_in')}
                </span>
              </button>
              {authState.isAuthenticated && (
                <button
                  type="button"
                  className={`web-credits-sync-btn ${isSyncingAiCredit ? 'syncing' : ''}`}
                  onClick={handleSyncAiCredit}
                  disabled={isSyncingAiCredit}
                  title="Sync AI Credits balance"
                  aria-label="Sync AI Credits balance"
                >
                  ↻
                </button>
              )}
            </div>
          )}

          {isNativeStoreTab ? (
            <div className="store-ribbon-lang-group" role="group" aria-label="Language selection">
              <button
                type="button"
                className="store-ribbon-lang-pill"
                onClick={() => window.dispatchEvent(new CustomEvent('openStoreLangModal'))}
              >
                <span className="store-ribbon-lang-label">{t('store.learning')}</span>
                <span className="store-ribbon-lang-row">
                  {storeHeader.sourceFlagUrl && (
                    <img src={storeHeader.sourceFlagUrl} alt="" className="store-ribbon-flag" />
                  )}
                  <span className="store-ribbon-lang-val">{storeHeader.sourceLabel}</span>
                </span>
              </button>

              <button
                type="button"
                className="store-ribbon-lang-pill"
                onClick={() => window.dispatchEvent(new CustomEvent('openStoreLangModal'))}
              >
                <span className="store-ribbon-lang-label">{t('store.native')}</span>
                <span className="store-ribbon-lang-row">
                  {storeHeader.translationFlagUrl && (
                    <img src={storeHeader.translationFlagUrl} alt="" className="store-ribbon-flag" />
                  )}
                  <span className="store-ribbon-lang-val">{storeHeader.translationLabel}</span>
                </span>
              </button>

              {!storeHeader.showControls && (
                <button
                  type="button"
                  className="store-ribbon-search-btn"
                  onClick={() => window.dispatchEvent(new CustomEvent('showStoreControls'))}
                  title="Show search and filters"
                  aria-label="Show search and filters"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                </button>
              )}
            </div>
          ) : IS_NATIVE_APP ? (
            <nav className="desktop-nav-links" aria-label="Main navigation">
              <button
                type="button"
                className={`nav-link-btn ${activeTab === 'Home' ? 'active' : ''}`}
                onClick={() => handleTabChange('Home')}
              >
                <HomeIcon />
                <span>{t('nav.home')}</span>
              </button>
              <button
                type="button"
                className={`nav-link-btn ${activeTab === 'Library' ? 'active' : ''}`}
                onClick={() => handleTabChange('Library')}
              >
                <ReaderIcon />
                <span>{t('nav.reader')}</span>
              </button>
              <button
                type="button"
                className={`nav-link-btn ${activeTab === 'Store' ? 'active' : ''}`}
                onClick={() => handleTabChange('Store')}
              >
                <BookstoreIcon />
                <span>{t('nav.bookstore')}</span>
              </button>
              <button
                type="button"
                className={`nav-link-btn ${activeTab === 'Words' ? 'active' : ''}`}
                onClick={() => handleTabChange('Words')}
              >
                <WordsIcon />
                <span>{t('nav.words')}</span>
              </button>
            </nav>
          ) : (
            <nav className="desktop-nav-links" aria-label="Main navigation">
              <a href={portalHomeUrl} className="nav-link-btn" style={{ textDecoration: 'none' }}>
                <HomeIcon />
                <span>{t('nav.home')}</span>
              </a>
              <button
                type="button"
                className={`nav-link-btn ${activeTab === 'Library' ? 'active' : ''}`}
                onClick={() => handleTabChange('Library')}
              >
                <ReaderIcon />
                <span>{t('nav.reader')}</span>
              </button>
              <a href="https://store.bilingualedition.com/" className="nav-link-btn" style={{ textDecoration: 'none' }}>
                <BookstoreIcon />
                <span>{t('nav.bookstore')}</span>
              </a>
              <button
                type="button"
                className={`nav-link-btn ${activeTab === 'Words' ? 'active' : ''}`}
                onClick={() => handleTabChange('Words')}
              >
                <WordsIcon />
                <span>{t('nav.words')}</span>
              </button>
              <a href="https://align.bilingualedition.com/" className="nav-link-btn" style={{ textDecoration: 'none' }}>
                <AlignerIcon />
                <span>{t('nav.aligner')}</span>
              </a>
            </nav>
          )}

          <div className="header-right-actions">
            {!IS_NATIVE_APP && (
              <select
                className="be-header-lang-select"
                value={lang}
                onChange={(e) => setLang(e.target.value)}
                aria-label={t('nav.language')}
                title={t('nav.language')}
              >
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>{l.code.toUpperCase()} · {l.label}</option>
                ))}
              </select>
            )}
            {renderAccountButton()}
          </div>
        </header>
      )}

      {/* Main View Area */}
      <main className="app-main-content">
        {activeBookId ? (
          <Reader
            key={activeBookId}
            bookId={activeBookId}
            onBack={handleBackToLibrary}
            onSwitchBook={handleBookSelect}
            backHandlerRef={readerBackHandlerRef}
          />
        ) : (
          <>
            {IS_NATIVE_APP && activeTab === 'Home' && <Splash onNavigate={handleTabChange} />}
            {IS_NATIVE_APP && activeTab === 'Store' && <Store backHandlerRef={storeBackHandlerRef} />}
            {activeTab === 'Words' && <WordHistory backHandlerRef={wordsBackHandlerRef} />}
            {activeTab !== 'Words' && (!IS_NATIVE_APP || activeTab === 'Library') && (
              <Library
                onBookSelect={handleBookSelect}
                isWebApp={!IS_NATIVE_APP}
                isAuthenticated={authState.isAuthenticated}
                aiCreditInfo={aiCreditInfo}
                isSyncingAiCredit={isSyncingAiCredit}
                isStartingCreditCheckout={isStartingCreditCheckout}
                onSyncAiCredit={handleSyncAiCredit}
                onAddAiCredits={handleAddAiCredits}
                onOpenSignIn={openAccountModal}
              />
            )}
          </>
        )}
      </main>

      {/* Unified 4-Button Bottom Navigation Bar for Android & Mobile Web (Home | Reader | Bookstore | Words) */}
      {!activeBookId && (
        IS_NATIVE_APP ? (
          <nav className="app-bottom-nav" aria-label="Mobile navigation">
            <button
              type="button"
              className={`bottom-nav-item ${activeTab === 'Home' ? 'active' : ''}`}
              onClick={() => handleTabChange('Home')}
            >
              <span className="bottom-nav-icon"><HomeIcon /></span>
              <span className="bottom-nav-label">{t('nav.home')}</span>
            </button>
            <button
              type="button"
              className={`bottom-nav-item ${activeTab === 'Library' ? 'active' : ''}`}
              onClick={() => handleTabChange('Library')}
            >
              <span className="bottom-nav-icon"><ReaderIcon /></span>
              <span className="bottom-nav-label">{t('nav.reader')}</span>
            </button>
            <button
              type="button"
              className={`bottom-nav-item ${activeTab === 'Store' ? 'active' : ''}`}
              onClick={() => handleTabChange('Store')}
            >
              <span className="bottom-nav-icon"><BookstoreIcon /></span>
              <span className="bottom-nav-label">{t('nav.bookstore')}</span>
            </button>
            <button
              type="button"
              className={`bottom-nav-item ${activeTab === 'Words' ? 'active' : ''}`}
              onClick={() => handleTabChange('Words')}
            >
              <span className="bottom-nav-icon"><WordsIcon /></span>
              <span className="bottom-nav-label">{t('nav.words')}</span>
            </button>
          </nav>
        ) : (
          <nav className="app-bottom-nav" aria-label="Mobile navigation">
            <a href={portalHomeUrl} className="bottom-nav-item" style={{ textDecoration: 'none' }}>
              <span className="bottom-nav-icon"><HomeIcon /></span>
              <span className="bottom-nav-label">{t('nav.home')}</span>
            </a>
            <button
              type="button"
              className={`bottom-nav-item ${activeTab === 'Library' ? 'active' : ''}`}
              onClick={() => handleTabChange('Library')}
            >
              <span className="bottom-nav-icon"><ReaderIcon /></span>
              <span className="bottom-nav-label">{t('nav.reader')}</span>
            </button>
            <a href="https://store.bilingualedition.com/" className="bottom-nav-item" style={{ textDecoration: 'none' }}>
              <span className="bottom-nav-icon"><BookstoreIcon /></span>
              <span className="bottom-nav-label">{t('nav.bookstore')}</span>
            </a>
            <button
              type="button"
              className={`bottom-nav-item ${activeTab === 'Words' ? 'active' : ''}`}
              onClick={() => handleTabChange('Words')}
            >
              <span className="bottom-nav-icon"><WordsIcon /></span>
              <span className="bottom-nav-label">{t('nav.words')}</span>
            </button>
          </nav>
        )
      )}

      <DeviceLinkModal
        isOpen={deviceLinkState.open}
        initialCode={deviceLinkState.code}
        authState={authState}
        onClose={() => {
          setDeviceLinkState({ open: false, code: '' });
          try {
            if (typeof window !== 'undefined' && window.history && window.location) {
              const p = String(window.location.pathname || '').replace(/\/+$/, '');
              if (p === '/link' || new URLSearchParams(window.location.search || '').has('link')) {
                window.history.replaceState({}, '', '/');
              }
            }
          } catch (_) {}
        }}
        onRequestSignIn={() => {
          setIsFirstRunPrompt(false);
          setIsAccountModalOpen(true);
        }}
      />

      <AccountModal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
        authState={authState}
        isFirstRunPrompt={isFirstRunPrompt}
        onOpenLinkDevice={() => {
          setIsAccountModalOpen(false);
          setDeviceLinkState({ open: true, code: '' });
        }}
      />

      {nativeImportStatus && (
        <div
          style={{
            position: 'fixed',
            bottom: '84px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 100002,
            background: 'rgba(15, 23, 42, 0.94)',
            color: '#f8fafc',
            border: '1px solid rgba(56, 189, 248, 0.5)',
            borderRadius: '999px',
            padding: '10px 18px',
            fontSize: '0.86rem',
            fontWeight: 700,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
            maxWidth: '90vw',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {nativeImportStatus.message}
        </div>
      )}
    </div>
  );
}

export default App;
