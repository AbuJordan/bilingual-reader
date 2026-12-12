import { STORE_API_BASE_URL, getAuthState } from './ReaderAuthService';

const LAST_BALANCE_CACHE_KEY = 'be_ai_credit_last_balance';

export function formatAiCreditUsd(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '$0.00';
  if (num < 0.01 && num >= 0.0005) {
    return `$${num.toFixed(3)}`;
  }
  return `$${num.toFixed(2)}`;
}

export function getCachedAiCreditBalance() {
  try {
    const raw = localStorage.getItem(LAST_BALANCE_CACHE_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.balance_usd === 'number') return parsed;
  } catch (_) {}
  return null;
}

export function setCachedAiCreditBalance(info) {
  try {
    if (!info) {
      localStorage.removeItem(LAST_BALANCE_CACHE_KEY);
    } else {
      localStorage.setItem(LAST_BALANCE_CACHE_KEY, JSON.stringify(info));
    }
  } catch (_) {}
}

export function hasAiAccess(byokApiKey) {
  if (byokApiKey && String(byokApiKey).trim().length > 0) return true;
  const auth = getAuthState();
  return Boolean(auth && auth.isAuthenticated && auth.token);
}

export async function fetchAiCreditBalance() {
  const auth = getAuthState();
  if (!auth || !auth.isAuthenticated || !auth.token) {
    return null;
  }
  const res = await fetch(`${STORE_API_BASE_URL}/api/ai/credit`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${auth.token}`,
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    if (res.status === 401) err.code = 'AUTH_REQUIRED';
    throw err;
  }
  setCachedAiCreditBalance(data);
  return data;
}

export async function createAiCreditCheckoutSession() {
  const auth = getAuthState();
  if (!auth || !auth.isAuthenticated || !auth.token) {
    const err = new Error('Please sign in to purchase AI Credit.');
    err.code = 'AUTH_REQUIRED';
    throw err;
  }
  const isLocalHostOrigin =
    typeof window !== 'undefined' &&
    window.location &&
    /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || '');
  const returnOrigin =
    typeof window !== 'undefined' &&
    window.location &&
    /^https?:\/\//i.test(window.location.origin) &&
    !isLocalHostOrigin
      ? window.location.origin
      : 'https://reader.bilingualedition.com';

  const res = await fetch(`${STORE_API_BASE_URL}/api/stripe/create-ai-credit-session`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ return_origin: returnOrigin }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url || !data.sessionId) {
    throw new Error(data.error || 'Could not start AI Credit checkout.');
  }
  return data;
}

export async function verifyAiCreditCheckoutSession(sessionId) {
  const auth = getAuthState();
  if (!auth || !auth.isAuthenticated || !auth.token || !sessionId) {
    return { paid: false };
  }
  const res = await fetch(`${STORE_API_BASE_URL}/api/stripe/verify-ai-credit-session`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ session_id: sessionId }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok && typeof data.balance_usd === 'number') {
    setCachedAiCreditBalance(data);
  }
  return data;
}

/**
 * Unified OpenRouter Chat Completions caller (text & streaming audio/TTS).
 * - If `byokApiKey` is set: calls OpenRouter directly with 0% markup.
 * - Else if signed in: routes through ebook-store-api's managed AI Credit proxy.
 * - Else: throws Error with code = 'AUTH_REQUIRED'.
 */
export async function sendAiChatCompletion(payload, byokApiKey) {
  const trimmedKey = (byokApiKey || '').trim();
  if (trimmedKey) {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${trimmedKey}`,
        'HTTP-Referer': 'https://bilingualedition.com',
        'X-Title': 'Bilingual PWA Reader',
      },
      body: JSON.stringify(payload),
    });
    return response;
  }

  const auth = getAuthState();
  if (!auth || !auth.isAuthenticated || !auth.token) {
    const err = new Error('Please sign in to use AI tools (includes $0.02 free AI Credit).');
    err.code = 'AUTH_REQUIRED';
    throw err;
  }

  const response = await fetch(`${STORE_API_BASE_URL}/api/ai/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${auth.token}`,
    },
    body: JSON.stringify(payload),
  });

  if (response.status === 402) {
    const errData = await response.json().catch(() => ({}));
    setCachedAiCreditBalance({ balance_usd: 0, exhausted: true });
    const err = new Error(errData.error || 'Your AI Credit balance is exhausted.');
    err.code = 'AI_CREDIT_EXHAUSTED';
    throw err;
  }
  if (response.status === 401) {
    const err = new Error('Please sign in to use AI tools.');
    err.code = 'AUTH_REQUIRED';
    throw err;
  }

  return response;
}
