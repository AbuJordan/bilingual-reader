/**
 * PlatformBridge.js
 * Unified platform abstraction for Web, Android (Capacitor + AndroidNativeFileBridge),
 * and future iOS (Capacitor / Swift plugin) runtime bridges.
 *
 * All direct references to `window.AndroidNativeFileBridge` are intentionally isolated
 * here so UI components remain platform-agnostic.
 */

import { Capacitor } from '@capacitor/core';

function getAndroidBridge() {
  if (typeof window === 'undefined') return null;
  return window.AndroidNativeFileBridge || null;
}

export function getPlatform() {
  try {
    if (typeof Capacitor !== 'undefined' && typeof Capacitor.getPlatform === 'function') {
      return Capacitor.getPlatform(); // 'android' | 'ios' | 'web'
    }
  } catch (_) {}
  return 'web';
}

export function isNativePlatform() {
  try {
    return typeof Capacitor !== 'undefined' && Boolean(Capacitor.isNativePlatform?.());
  } catch (_) {
    return false;
  }
}

/** True when a native JS bridge is injected (currently Android WebView). */
export function hasNativeBridge() {
  return Boolean(getAndroidBridge());
}

/** Native hardware E-Ink check (returns null if unavailable on this platform). */
export function isNativeEinkDevice() {
  try {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.isEinkDevice === 'function') {
      return Boolean(bridge.isEinkDevice());
    }
  } catch (_) {}
  return null;
}

/** Triggers a lightweight native WebView/EPD invalidate on Android E-Ink devices after async DOM updates. */
export function requestEinkRepaint() {
  try {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.requestEinkRepaint === 'function') {
      bridge.requestEinkRepaint();
    }
  } catch (_) {}
}

// ---------------------------------------------------------------------------
// External URLs & OAuth
// ---------------------------------------------------------------------------

/** Opens an external URL in the system browser (native) or a new tab (web). */
export function openExternalUrl(url, { fallbackWindowFeatures = 'noopener,noreferrer' } = {}) {
  if (!url || typeof window === 'undefined') return false;
  try {
    const bridge = getAndroidBridge();
    if (isNativePlatform() && bridge && typeof bridge.openExternalUrl === 'function') {
      bridge.openExternalUrl(url);
      return true;
    }
  } catch (_) {}
  const popup = fallbackWindowFeatures
    ? window.open(url, '_blank', fallbackWindowFeatures)
    : window.open(url, '_blank');
  return Boolean(popup);
}

/** Opens an OAuth URL via Custom Tabs / ASWebAuthenticationSession (native) or system browser. */
export function openExternalAuthUrl(authUrl) {
  if (!authUrl || typeof window === 'undefined') return;
  try {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.openExternalAuthUrl === 'function') {
      bridge.openExternalAuthUrl(authUrl);
      return;
    }
  } catch (_) {}
  window.open(authUrl, '_system');
}

export function canStartNativeGoogleSignIn() {
  const bridge = getAndroidBridge();
  return Boolean(bridge && typeof bridge.startNativeGoogleSignIn === 'function');
}

export function startNativeGoogleSignIn(clientId) {
  const bridge = getAndroidBridge();
  if (bridge && typeof bridge.startNativeGoogleSignIn === 'function') {
    bridge.startNativeGoogleSignIn(clientId);
    return true;
  }
  return false;
}

export function consumePendingGoogleSignInResult() {
  try {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.consumePendingGoogleSignInResult === 'function') {
      return bridge.consumePendingGoogleSignInResult() || null;
    }
  } catch (_) {}
  return null;
}

export function ackPendingAuthToken(token) {
  try {
    const bridge = getAndroidBridge();
    bridge?.ackPendingAuthToken?.(token);
  } catch (_) {}
}

/**
 * Returns `{ token, userHint }` if a native deep-link OAuth handoff is pending, or null.
 */
export function consumePendingNativeAuth() {
  try {
    const bridge = getAndroidBridge();
    if (!bridge) return null;
    if (typeof bridge.consumePendingAuthPayload === 'function') {
      const rawPayload = bridge.consumePendingAuthPayload();
      if (rawPayload) {
        const parsed = JSON.parse(rawPayload);
        if (parsed && parsed.token) {
          return { token: parsed.token, userHint: parsed.u || null };
        }
      }
    }
    if (typeof bridge.consumePendingAuthToken === 'function') {
      const pendingTok = bridge.consumePendingAuthToken();
      if (pendingTok) {
        return { token: pendingTok, userHint: null };
      }
    }
  } catch (_) {}
  return null;
}

// ---------------------------------------------------------------------------
// Native File Imports, Folder Explorer & Storage Permissions
// ---------------------------------------------------------------------------

export function consumePendingImportFile() {
  try {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.consumePendingImportFile === 'function') {
      return bridge.consumePendingImportFile() || null;
    }
  } catch (_) {}
  return null;
}

export function deleteTempImportFile(cachePath) {
  if (!cachePath) return;
  try {
    const bridge = getAndroidBridge();
    bridge?.deleteTempImportFile?.(cachePath);
  } catch (_) {}
}

export function isAllFilesPermissionGranted() {
  try {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.isAllFilesPermissionGranted === 'function') {
      return Boolean(bridge.isAllFilesPermissionGranted());
    }
  } catch (_) {}
  return true;
}

export function canOpenAllFilesSettings() {
  const bridge = getAndroidBridge();
  return Boolean(bridge && typeof bridge.openAllFilesSettings === 'function');
}

export function openAllFilesSettings() {
  try {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.openAllFilesSettings === 'function') {
      bridge.openAllFilesSettings();
    }
  } catch (_) {}
}

export function canListNativeFolder() {
  const bridge = getAndroidBridge();
  return Boolean(bridge && typeof bridge.listFolder === 'function');
}

export function listNativeFolder(path) {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.listFolder !== 'function') return null;
  const rawJson = bridge.listFolder(path);
  return JSON.parse(rawJson || '[]');
}

export function canReadNativeFileBase64() {
  const bridge = getAndroidBridge();
  return Boolean(bridge && typeof bridge.readFileBase64 === 'function');
}

export function readNativeFileBase64(fullPath) {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.readFileBase64 !== 'function') return null;
  return bridge.readFileBase64(fullPath);
}

// ---------------------------------------------------------------------------
// Local Wi-Fi Transfer Server & Clipboard
// ---------------------------------------------------------------------------

export function canStartWifiTransfer() {
  const bridge = getAndroidBridge();
  return Boolean(bridge && typeof bridge.startWifiTransferServer === 'function');
}

export function startWifiTransferServer() {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.startWifiTransferServer !== 'function') return null;
  const raw = bridge.startWifiTransferServer();
  return raw ? JSON.parse(raw) : null;
}

export function stopWifiTransferServer() {
  try {
    const bridge = getAndroidBridge();
    bridge?.stopWifiTransferServer?.();
  } catch (_) {}
}

export function getNativeClipboardText() {
  try {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.getClipboardText === 'function') {
      return String(bridge.getClipboardText() || '').trim();
    }
  } catch (_) {}
  return '';
}
