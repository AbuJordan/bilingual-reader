import { Capacitor } from '@capacitor/core';

const CRASH_REPORT_ENDPOINT = 'https://ebook-store-api.jeremyhbullard.workers.dev/api/analytics/crash-report';
const MAX_REPORTS_PER_SESSION = 10;
const DEDUPE_WINDOW_MS = 5 * 60 * 1000;

let handlersInstalled = false;
let sessionReportCount = 0;
const recentFingerprints = new Map();

function getAppVersion() {
  try {
    if (typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__) {
      return String(__APP_VERSION__);
    }
  } catch (_) {}
  return 'unknown';
}

export function detectCrashPlatform() {
  try {
    if (typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform?.()) {
      return String(Capacitor.getPlatform?.() || 'native').toLowerCase();
    }
  } catch (_) {}
  if (typeof window === 'undefined') return 'unknown';
  const host = String(window.location?.hostname || '').toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host.startsWith('192.168.')) {
    return 'web-dev';
  }
  const ua = String(navigator?.userAgent || '');
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (window.innerWidth > 0 && window.innerWidth <= 820);
  return isMobile ? 'web-mobile' : 'web-desktop';
}

function getSafeRoute() {
  try {
    const path = window.location?.pathname || '/';
    const hash = (window.location?.hash || '').split('?')[0];
    return `${path}${hash}`.slice(0, 200);
  } catch (_) {
    return '/';
  }
}

function getSafeExtra(extra = {}) {
  const out = {};
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      out.online = navigator.onLine;
    }
    if (typeof window !== 'undefined') {
      out.viewport = `${window.innerWidth}x${window.innerHeight}`;
      const activeTab = window.localStorage?.getItem('bilingual_last_active_tab');
      if (activeTab) out.activeTab = String(activeTab).slice(0, 40);
    }
    if (extra && typeof extra === 'object') {
      for (const [k, v] of Object.entries(extra)) {
        if (v === undefined) continue;
        // Strip anything resembling tokens/secrets/emails
        if (/token|secret|password|auth|email|cookie/i.test(k)) continue;
        out[k] = typeof v === 'string' ? v.slice(0, 300) : v;
      }
    }
  } catch (_) {}
  return out;
}

function shouldIgnoreNoise(message, stack) {
  const msg = String(message || '').trim();
  if (!msg) return true;
  if (/ResizeObserver loop (limit exceeded|completed with undelivered notifications)/i.test(msg)) {
    return true;
  }
  if (msg === 'Script error.' && !stack) {
    return true;
  }
  if (/AbortError|The operation was aborted|The user aborted a request/i.test(msg)) {
    return true;
  }
  return false;
}

function extractErrorDetails(err) {
  if (!err) return { message: 'Unknown error', stack: '' };
  if (typeof err === 'string') return { message: err, stack: '' };
  if (err instanceof Error) {
    return {
      message: err.message || err.toString() || 'Error',
      stack: err.stack || '',
    };
  }
  if (typeof err === 'object') {
    const message = err.message || err.reason?.message || err.statusText || (() => {
      try { return JSON.stringify(err); } catch (_) { return String(err); }
    })();
    const stack = err.stack || err.reason?.stack || '';
    return { message: String(message), stack: String(stack) };
  }
  return { message: String(err), stack: '' };
}

export function reportCrash(error, options = {}) {
  try {
    if (sessionReportCount >= MAX_REPORTS_PER_SESSION) return false;

    const errorType = String(options.errorType || 'manual').slice(0, 48);
    const { message: extractedMsg, stack: extractedStack } = extractErrorDetails(error);
    const message = String(options.message || extractedMsg || 'Unknown error').trim().slice(0, 1000);
    const stack = String(options.stack || extractedStack || '').slice(0, 4000);
    const componentStack = String(options.componentStack || '').slice(0, 2000);

    if (shouldIgnoreNoise(message, stack)) return false;

    const firstFrame = stack.split('\n').map((l) => l.trim()).find((l) => l.startsWith('at ')) || '';
    const dedupeKey = `${errorType}|${message.slice(0, 140)}|${firstFrame.slice(0, 120)}`;
    const now = Date.now();
    const lastSent = recentFingerprints.get(dedupeKey);
    if (lastSent && now - lastSent < DEDUPE_WINDOW_MS) {
      return false;
    }
    recentFingerprints.set(dedupeKey, now);
    sessionReportCount += 1;

    const payload = JSON.stringify({
      error_type: errorType,
      message,
      stack,
      component_stack: componentStack,
      app_version: getAppVersion(),
      platform: detectCrashPlatform(),
      route: getSafeRoute(),
      user_agent: typeof navigator !== 'undefined' ? String(navigator.userAgent || '').slice(0, 300) : '',
      extra: getSafeExtra(options.extra),
    });

    if (typeof fetch === 'function') {
      fetch(CRASH_REPORT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => {
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
            navigator.sendBeacon(CRASH_REPORT_ENDPOINT, new Blob([payload], { type: 'text/plain' }));
          }
        } catch (_) {}
      });
    } else if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(CRASH_REPORT_ENDPOINT, new Blob([payload], { type: 'text/plain' }));
    }

    return true;
  } catch (_) {
    return false;
  }
}

export function installGlobalCrashHandlers() {
  if (handlersInstalled || typeof window === 'undefined') return;
  handlersInstalled = true;

  window.addEventListener('error', (event) => {
    try {
      // Ignore asset <img>/<script> load errors without an Error object
      if (!event?.error && !event?.message) return;
      const err = event.error || new Error(event.message || 'Window error');
      const locationInfo = event.filename
        ? `${event.filename}:${event.lineno || 0}:${event.colno || 0}`
        : '';
      reportCrash(err, {
        errorType: 'window_error',
        message: event.message || err.message,
        extra: locationInfo ? { source: locationInfo } : undefined,
      });
    } catch (_) {}
  });

  window.addEventListener('unhandledrejection', (event) => {
    try {
      const reason = event?.reason;
      reportCrash(reason || 'Unhandled promise rejection', {
        errorType: 'unhandled_rejection',
      });
    } catch (_) {}
  });
}
