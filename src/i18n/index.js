import { useState, useEffect } from 'react';
import enLocale from './locales/en.json';

export const SUPPORTED_UI_LANGS = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'de', label: 'Deutsch' },
  { code: 'fr', label: 'Français' },
  { code: 'pt', label: 'Português' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'ar', label: 'العربية', rtl: true },
  { code: 'zh', label: '简体中文' },
  { code: 'ja', label: '日本語' },
  { code: 'ru', label: 'Русский' },
  { code: 'it', label: 'Italiano' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'nl', label: 'Nederlands' },
  { code: 'pl', label: 'Polski' },
  { code: 'sv', label: 'Svenska' },
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'th', label: 'ไทย' },
  { code: 'cs', label: 'Čeština' },
  { code: 'ro', label: 'Română' },
  { code: 'hu', label: 'Magyar' },
  { code: 'el', label: 'Ελληνικά' },
  { code: 'da', label: 'Dansk' },
  { code: 'fi', label: 'Suomi' },
  { code: 'no', label: 'Norsk' },
  { code: 'hr', label: 'Hrvatski' },
  { code: 'ca', label: 'Català' },
  { code: 'lt', label: 'Lietuvių' },
  { code: 'af', label: 'Afrikaans' },
  { code: 'is', label: 'Íslenska' },
  { code: 'eu', label: 'Euskara' },
  { code: 'gl', label: 'Galego' },
  { code: 'cy', label: 'Cymraeg' },
];

const SUPPORTED_SET = new Set(SUPPORTED_UI_LANGS.map((l) => l.code));
const UI_LANG_KEY = 'be_ui_lang';
const listeners = new Set();

// English is bundled synchronously as the instant fallback; all other 32 locales
// are code-split into per-language JSON chunks loaded on demand.
const localeLoaders = import.meta.glob(['./locales/*.json', '!./locales/en.json']);
const localeCache = { en: enLocale };
const pendingLoads = new Map();
let localeRev = 0;

function notifyListeners() {
  localeRev += 1;
  listeners.forEach((fn) => {
    try { fn(currentLang, localeRev); } catch (_) {}
  });
}

export function ensureLocaleLoaded(code) {
  const safe = normalizeLang(code);
  if (!safe || localeCache[safe]) return Promise.resolve(localeCache[safe] || enLocale);
  if (pendingLoads.has(safe)) return pendingLoads.get(safe);

  const loader = localeLoaders[`./locales/${safe}.json`];
  if (!loader) return Promise.resolve(enLocale);

  const promise = loader()
    .then((mod) => {
      localeCache[safe] = mod?.default || mod || enLocale;
      pendingLoads.delete(safe);
      notifyListeners();
      return localeCache[safe];
    })
    .catch((err) => {
      console.warn(`[i18n] Failed to load locale "${safe}":`, err);
      pendingLoads.delete(safe);
      return enLocale;
    });

  pendingLoads.set(safe, promise);
  return promise;
}

function readCookie(name) {
  try {
    if (typeof document === 'undefined' || !document.cookie) return null;
    const prefix = `${name}=`;
    for (const part of document.cookie.split(';')) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return decodeURIComponent(trimmed.slice(prefix.length));
      }
    }
  } catch (_) {}
  return null;
}

function writeCookie(name, value) {
  try {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const host = window.location?.hostname || '';
    const isBe = host === 'bilingualedition.com' || host.endsWith('.bilingualedition.com');
    const domainPart = isBe ? '; Domain=.bilingualedition.com' : '';
    const securePart = window.location?.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax${domainPart}${securePart}`;
  } catch (_) {}
}

function normalizeLang(raw) {
  const code = String(raw || '').toLowerCase().trim().slice(0, 2);
  return SUPPORTED_SET.has(code) ? code : null;
}

function detectInitialLang() {
  const fromCookie = normalizeLang(readCookie(UI_LANG_KEY));
  if (fromCookie) return fromCookie;
  try {
    if (typeof localStorage !== 'undefined') {
      const fromLs = normalizeLang(localStorage.getItem(UI_LANG_KEY));
      if (fromLs) return fromLs;
    }
  } catch (_) {}
  try {
    if (typeof navigator !== 'undefined') {
      const candidates = Array.isArray(navigator.languages) && navigator.languages.length
        ? navigator.languages
        : [navigator.language];
      for (const c of candidates) {
        const norm = normalizeLang(c);
        if (norm) return norm;
      }
    }
  } catch (_) {}
  return 'en';
}

let currentLang = detectInitialLang();

export function applyDocumentLang(code) {
  try {
    if (typeof document === 'undefined') return;
    const safe = normalizeLang(code) || 'en';
    document.documentElement.lang = safe;
    document.documentElement.dir = safe === 'ar' ? 'rtl' : 'ltr';
  } catch (_) {}
}

applyDocumentLang(currentLang);
if (currentLang !== 'en') {
  ensureLocaleLoaded(currentLang);
}

export function getUiLang() {
  return currentLang;
}

export function isRtlLang(code = currentLang) {
  return code === 'ar';
}

export function setUiLang(nextCode) {
  const safe = normalizeLang(nextCode);
  if (!safe) return;
  currentLang = safe;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(UI_LANG_KEY, safe);
    }
  } catch (_) {}
  writeCookie(UI_LANG_KEY, safe);
  applyDocumentLang(safe);
  notifyListeners();
  if (!localeCache[safe]) {
    ensureLocaleLoaded(safe);
  }
}

export function t(key, vars = null, langOverride = null) {
  const code = normalizeLang(langOverride) || currentLang;
  if (!localeCache[code]) {
    ensureLocaleLoaded(code);
  }
  const dict = localeCache[code] || enLocale;
  let str = dict[key];
  if (str === undefined) {
    str = enLocale[key];
  }
  if (str === undefined) return key;
  if (vars && typeof vars === 'object') {
    return str.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : `{${k}}`));
  }
  return str;
}

export function useI18n() {
  const [state, setState] = useState(() => ({ lang: currentLang, rev: localeRev }));

  useEffect(() => {
    const onChange = (nextLang, nextRev) => setState({ lang: nextLang, rev: nextRev });
    listeners.add(onChange);
    // Sync if an async locale finished loading between initial render and effect mount
    if (state.lang !== currentLang || state.rev !== localeRev) {
      setState({ lang: currentLang, rev: localeRev });
    }
    return () => listeners.delete(onChange);
  }, []);

  const lang = state.lang;
  return {
    lang,
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    isRtl: lang === 'ar',
    setLang: setUiLang,
    t: (key, vars) => t(key, vars, lang),
    languages: SUPPORTED_UI_LANGS,
  };
}
