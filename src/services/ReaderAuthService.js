/**
 * ReaderAuthService.js
 * Unified authentication client for BilingualEdition (Reader, Bookstore, Aligner, Portal, and Android App).
 * Uses the single Cloudflare D1 account backend (ebook-store-api) and shares session state
 * across all *.bilingualedition.com subdomains via a first-party cookie.
 */

export const STORE_API_BASE_URL = 'https://ebook-store-api.jeremyhbullard.workers.dev';
export const GOOGLE_CLIENT_ID = '622300804783-09uidkft3nqlodvebvaitso87k6gheus.apps.googleusercontent.com';
export const FACEBOOK_APP_ID = '2678088609301686';

const TOKEN_KEY = 'bilingual_reader_auth_token';
const STORE_TOKEN_KEY = 'chselect_auth_token';
const USER_KEY = 'bilingual_reader_auth_user';
const SKIPPED_KEY = 'bilingual_reader_signin_skipped';
const SSO_COOKIE_NAME = 'be_auth_token';

const listeners = new Set();

function readCookie(name) {
  try {
    if (typeof document === 'undefined' || !document.cookie) return null;
    const prefix = `${name}=`;
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return decodeURIComponent(trimmed.slice(prefix.length));
      }
    }
  } catch (_) {}
  return null;
}

function writeSsoCookie(token) {
  try {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const host = window.location?.hostname || '';
    const isBilingualDomain = host === 'bilingualedition.com' || host.endsWith('.bilingualedition.com');
    const domainPart = isBilingualDomain ? '; Domain=.bilingualedition.com' : '';
    const securePart = window.location?.protocol === 'https:' ? '; Secure' : '';
    if (token) {
      document.cookie = `${SSO_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=2592000; SameSite=Lax${domainPart}${securePart}`;
    } else {
      document.cookie = `${SSO_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax${domainPart}${securePart}`;
      if (isBilingualDomain) {
        document.cookie = `${SSO_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax${securePart}`;
      }
    }
  } catch (_) {}
}

function notifyListeners() {
  const snapshot = getAuthState();
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch (err) {
      console.warn('Auth listener error:', err);
    }
  });
}

export function getAuthToken() {
  try {
    const cookieToken = readCookie(SSO_COOKIE_NAME);
    if (cookieToken) {
      if (typeof localStorage !== 'undefined') {
        if (localStorage.getItem(TOKEN_KEY) !== cookieToken) {
          localStorage.setItem(TOKEN_KEY, cookieToken);
        }
        if (localStorage.getItem(STORE_TOKEN_KEY) !== cookieToken) {
          localStorage.setItem(STORE_TOKEN_KEY, cookieToken);
        }
      }
      return cookieToken;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(TOKEN_KEY) || localStorage.getItem(STORE_TOKEN_KEY) || null;
    }
  } catch (_) {}
  return null;
}

export function getAuthUser() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

export function isSignInSkipped() {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SKIPPED_KEY) === 'true';
  } catch (_) {
    return false;
  }
}

export function getAuthState() {
  const token = getAuthToken();
  const user = getAuthUser();
  return {
    token,
    user,
    isAuthenticated: Boolean(token && user),
    isSkipped: isSignInSkipped(),
  };
}

export function shouldShowInitialSignInPrompt() {
  const state = getAuthState();
  return !state.isAuthenticated && !state.isSkipped;
}

export function markSignInSkipped() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SKIPPED_KEY, 'true');
    }
  } catch (_) {}
  notifyListeners();
}

export function subscribeAuth(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

export function persistAuth(token, user) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(STORE_TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
      localStorage.removeItem(SKIPPED_KEY);
    }
    writeSsoCookie(token);
  } catch (_) {}
  notifyListeners();
}

export function logoutUser() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(STORE_TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      localStorage.setItem(SKIPPED_KEY, 'true');
    }
    writeSsoCookie(null);
  } catch (_) {}
  notifyListeners();
}

export async function loginWithEmail(email, password) {
  try {
    const res = await fetch(`${STORE_API_BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password }),
    });
    const data = await res.json();
    if (!res.ok || data.error || !data.token || !data.user) {
      return { success: false, error: data.error || 'Invalid email or password.' };
    }
    persistAuth(data.token, data.user);
    return { success: true, user: data.user, token: data.token };
  } catch (err) {
    return { success: false, error: err?.message || 'Network error while signing in.' };
  }
}

export async function registerWithEmail(email, password, fullName) {
  try {
    const res = await fetch(`${STORE_API_BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim(),
        password,
        full_name: (fullName || '').trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok || data.error || !data.token || !data.user) {
      return { success: false, error: data.error || 'Registration failed.' };
    }
    persistAuth(data.token, data.user);
    return { success: true, user: data.user, token: data.token };
  } catch (err) {
    return { success: false, error: err?.message || 'Network error while creating account.' };
  }
}

export async function loginWithOAuth(provider, credentials = {}) {
  const payload = {
    provider,
    access_token: credentials.accessToken || credentials.access_token || undefined,
    id_token: credentials.idToken || credentials.id_token || credentials.credential || undefined,
  };
  const retryDelays = [0, 500, 1200];
  let lastError = `Network error while signing in with ${provider}.`;
  for (let attempt = 0; attempt < retryDelays.length; attempt++) {
    if (retryDelays[attempt] > 0) {
      await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
    }
    try {
      const res = await fetch(`${STORE_API_BASE_URL}/api/auth/oauth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || data.error || !data.token || !data.user) {
        return { success: false, error: data.error || `Failed to sign in with ${provider}.` };
      }
      persistAuth(data.token, data.user);
      return { success: true, user: data.user, token: data.token };
    } catch (err) {
      lastError = err?.message || `Network error while signing in with ${provider}.`;
    }
  }
  return { success: false, error: lastError };
}

/**
 * Validate cached JWT token silently on startup (including SSO cookie from another subdomain).
 * If expired/invalid (401), clear auth state.
 */
export async function verifyStoredSession() {
  const token = getAuthToken();
  if (!token) return false;
  try {
    const res = await fetch(`${STORE_API_BASE_URL}/api/user/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) {
      logoutUser();
      return false;
    }
    if (res.ok) {
      const data = await res.json();
      if (data && data.user) {
        persistAuth(token, data.user);
        return true;
      }
    }
    return true;
  } catch (_) {
    // Offline: keep cached session active
    return true;
  }
}

function decodeBase64UrlJson(encoded) {
  if (!encoded || typeof encoded !== 'string') return null;
  try {
    let b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text);
    if (parsed && parsed.id && parsed.email) return parsed;
  } catch (_) {}
  return null;
}

/**
 * Complete sign-in from an external browser OAuth deep link (bilingualedition://auth?token=...&u=...).
 * Retries transient network errors (e.g. Android WebView resuming from background) and persists
 * immediately when signed-in user info is bundled in the deep link.
 */
export async function completeExternalTokenSignIn(token, encodedOrObjUser = null) {
  if (!token || typeof token !== 'string' || !token.trim()) {
    return { success: false, error: 'Missing authentication token.' };
  }
  const cleanToken = token.trim();
  const fallbackUser =
    encodedOrObjUser && typeof encodedOrObjUser === 'object' && encodedOrObjUser.id && encodedOrObjUser.email
      ? encodedOrObjUser
      : decodeBase64UrlJson(encodedOrObjUser);

  if (fallbackUser) {
    persistAuth(cleanToken, fallbackUser);
    // Silently refresh full profile once the WebView network stack is awake
    setTimeout(() => {
      verifyStoredSession().catch(() => {});
    }, 800);
    return { success: true, user: fallbackUser, token: cleanToken };
  }

  const retryDelays = [0, 450, 1000, 1800];
  let lastError = 'Network error while completing sign-in.';
  for (let attempt = 0; attempt < retryDelays.length; attempt++) {
    if (retryDelays[attempt] > 0) {
      await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
    }
    try {
      const res = await fetch(`${STORE_API_BASE_URL}/api/user/profile`, {
        headers: { Authorization: `Bearer ${cleanToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        return { success: false, error: data.error || 'Sign-in token was rejected. Please try again.' };
      }
      if (res.ok && data.user) {
        persistAuth(cleanToken, data.user);
        return { success: true, user: data.user, token: cleanToken };
      }
      lastError = data.error || 'Could not verify sign-in token.';
    } catch (err) {
      lastError = err?.message || 'Network error while completing sign-in.';
    }
  }
  return { success: false, error: lastError };
}

/**
 * Look up a pending Kindle / E-Reader device pairing code (public).
 */
export async function fetchDeviceLinkInfo(userCode) {
  const code = String(userCode || '').trim();
  if (!code) {
    return { valid: false, status: 'invalid', error: 'Enter the 8-character code shown on your Kindle.' };
  }
  try {
    const res = await fetch(
      `${STORE_API_BASE_URL}/api/auth/device/info?code=${encodeURIComponent(code)}`,
      { cache: 'no-store' }
    );
    const data = await res.json().catch(() => ({}));
    return {
      valid: Boolean(res.ok && data.valid),
      status: data.status || (res.ok ? 'pending' : 'error'),
      user_code: data.user_code || code.toUpperCase(),
      device_name: data.device_name || 'Kindle E-Reader',
      expires_in: data.expires_in || 0,
      error: data.error || (!res.ok ? 'Invalid or expired code.' : ''),
    };
  } catch (err) {
    return { valid: false, status: 'network_error', error: err?.message || 'Network error while checking code.' };
  }
}

/**
 * Approve a pending Kindle / E-Reader pairing code using the signed-in user's session.
 */
export async function approveDeviceLink(userCode) {
  const token = getAuthToken();
  if (!token) {
    return { success: false, error: 'Please sign in first to link your Kindle.' };
  }
  const code = String(userCode || '').trim();
  if (!code) {
    return { success: false, error: 'Enter the 8-character code shown on your Kindle.' };
  }
  try {
    const res = await fetch(`${STORE_API_BASE_URL}/api/auth/device/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ user_code: code }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { success: false, error: data.error || 'Could not approve Kindle sign-in.' };
    }
    return {
      success: true,
      device_name: data.device_name || 'Kindle E-Reader',
      user: data.user || getAuthUser(),
    };
  } catch (err) {
    return { success: false, error: err?.message || 'Network error while approving Kindle.' };
  }
}
