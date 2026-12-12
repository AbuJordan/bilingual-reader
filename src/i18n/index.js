import { useState, useEffect } from 'react';
import { LOCALES } from './locales';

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
  listeners.forEach((fn) => {
    try { fn(safe); } catch (_) {}
  });
}

export function t(key, vars = null, langOverride = null) {
  const code = normalizeLang(langOverride) || currentLang;
  const dict = LOCALES[code] || LOCALES.en;
  let str = dict[key];
  if (str === undefined) {
    str = LOCALES.en[key];
  }
  if (str === undefined) return key;
  if (vars && typeof vars === 'object') {
    return str.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : `{${k}}`));
  }
  return str;
}

export function useI18n() {
  const [lang, setLangState] = useState(currentLang);

  useEffect(() => {
    const onChange = (next) => setLangState(next);
    listeners.add(onChange);
    return () => listeners.delete(onChange);
  }, []);

  return {
    lang,
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    isRtl: lang === 'ar',
    setLang: setUiLang,
    t: (key, vars) => t(key, vars, lang),
    languages: SUPPORTED_UI_LANGS,
  };
}
