import { Capacitor } from '@capacitor/core';

export const IS_NATIVE_APP =
  typeof Capacitor !== 'undefined' && Boolean(Capacitor.isNativePlatform?.());

const EINK_PREF_KEY = 'be_eink_mode_pref';

export function getEinkModePreference() {
  try {
    if (typeof localStorage !== 'undefined') {
      const val = localStorage.getItem(EINK_PREF_KEY);
      if (val === 'on' || val === 'off' || val === 'auto') {
        return val;
      }
    }
  } catch (_) {}
  return 'auto';
}

export function setEinkModePreference(pref) {
  const safe = pref === 'on' || pref === 'off' ? pref : 'auto';
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(EINK_PREF_KEY, safe);
    }
  } catch (_) {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('beEinkModeChanged', { detail: safe }));
  }
  return safe;
}

export function detectNativeEinkHardware() {
  if (!IS_NATIVE_APP) return false;
  if (typeof window !== 'undefined') {
    try {
      if (
        window.AndroidNativeFileBridge &&
        typeof window.AndroidNativeFileBridge.isEinkDevice === 'function'
      ) {
        if (window.AndroidNativeFileBridge.isEinkDevice()) {
          return true;
        }
      }
    } catch (_) {}
    if (window.OBOOK || window.eink) return true;
    if (window.screen && window.screen.colorDepth > 0 && window.screen.colorDepth <= 16) {
      return true;
    }
  }
  if (
    typeof navigator !== 'undefined' &&
    /OBOOK|O-BOOK|EBOOK|E-BOOK|EINK|E-INK|BOYUE|LIKEBOOK|MEEBOOK|ONYX|BOOX|BIGME|SUPERNOTE|POCKETBOOK|TOLINO|KOBO|IREADER|MOAAN|VIWOODS|DASUNG|HANVON|INKPALM|NOOK|KINDLE|JDREAD|TOPJOY|GUOYUE|READMOO|HYREAD|BOOKEEN|VIVLIO|INKBOOK/i.test(
      navigator.userAgent || ''
    )
  ) {
    return true;
  }
  return false;
}

export function isEinkActive() {
  if (!IS_NATIVE_APP) return false;
  const pref = getEinkModePreference();
  if (pref === 'on') return true;
  if (pref === 'off') return false;
  return detectNativeEinkHardware();
}

export function shouldUseDeviceExplorer() {
  return isEinkActive();
}
