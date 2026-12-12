import React, { useState, useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  GOOGLE_CLIENT_ID,
  FACEBOOK_APP_ID,
  loginWithEmail,
  registerWithEmail,
  loginWithOAuth,
  logoutUser,
  markSignInSkipped,
} from '../services/ReaderAuthService';
import {
  flushPendingSync,
  getDeviceName,
  getLastSyncTime,
} from '../services/ReadingSyncService';
import { useI18n } from '../i18n';
import './AccountModal.css';

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const FB_SDK_SRC = 'https://connect.facebook.net/en_US/sdk.js';

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function FacebookLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="#ffffff" aria-hidden="true">
      <path d="M22.675 0H1.325C.593 0 0 .593 0 1.325v21.351C0 23.407.593 24 1.325 24H12.82v-9.294H9.692v-3.622h3.128V8.413c0-3.1 1.893-4.788 4.659-4.788 1.325 0 2.463.099 2.795.143v3.24l-1.918.001c-1.504 0-1.795.715-1.795 1.763v2.313h3.587l-.467 3.622h-3.12V24h6.116c.73 0 1.323-.593 1.323-1.325V1.325C24 .593 23.407 0 22.675 0z" />
    </svg>
  );
}

export default function AccountModal({
  isOpen,
  onClose,
  authState,
  isFirstRunPrompt = false,
}) {
  const { lang, setLang, t, languages } = useI18n();
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [facebookLoading, setFacebookLoading] = useState(false);
  const [error, setError] = useState('');
  const [syncMessage, setSyncMessage] = useState('');
  const [avatarImgFailed, setAvatarImgFailed] = useState(false);

  useEffect(() => {
    setAvatarImgFailed(false);
  }, [authState?.user?.avatar_url]);

  const tokenClientRef = useRef(null);
  const fbInitializedRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const wasAuthenticatedOnOpenRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform?.();

  // Track whether modal opened in signed-out mode; if auth completes while open (e.g. native deep link), auto-close.
  useEffect(() => {
    if (isOpen) {
      wasAuthenticatedOnOpenRef.current = Boolean(authState && authState.isAuthenticated);
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && !wasAuthenticatedOnOpenRef.current && authState && authState.isAuthenticated) {
      setGoogleLoading(false);
      setFacebookLoading(false);
      setSyncMessage('');
      onCloseRef.current?.();
    }
  }, [isOpen, authState?.isAuthenticated]);

  const openBrowserGoogleAuth = () => {
    const authUrl = 'https://bilingualedition.com/app-auth/?provider=google';
    if (typeof window !== 'undefined' && window.AndroidNativeFileBridge && typeof window.AndroidNativeFileBridge.openExternalAuthUrl === 'function') {
      window.AndroidNativeFileBridge.openExternalAuthUrl(authUrl);
    } else {
      window.open(authUrl, '_system');
    }
    setSyncMessage('Browser opened for Google Sign-In. Finish signing in there to return automatically.');
  };

  // Listen for Android native Credential Manager Google Sign-In result (no browser redirect)
  useEffect(() => {
    if (typeof window === 'undefined' || !isNative) return;
    let handlingNativeGoogle = false;

    const processNativeGoogleDetail = async (detail) => {
      if (!detail || handlingNativeGoogle) return;
      handlingNativeGoogle = true;
      try {
        try {
          window.AndroidNativeFileBridge?.consumePendingGoogleSignInResult?.();
        } catch (_) {}

        if (detail.cancelled) {
          setGoogleLoading(false);
          return;
        }
        if (detail.success && detail.idToken) {
          const res = await loginWithOAuth('google', { idToken: detail.idToken });
          setGoogleLoading(false);
          if (res.success) {
            flushPendingSync();
            onCloseRef.current?.();
          } else {
            setError(res.error || 'Failed to complete Google sign-in.');
          }
          return;
        }
        setGoogleLoading(false);
        if (detail.fallbackToBrowser) {
          openBrowserGoogleAuth();
          return;
        }
        setError(detail.error || 'Google Sign-In failed. Please try again or use browser sign-in.');
      } catch (err) {
        setGoogleLoading(false);
        setError(err?.message || 'Failed to authenticate with Google.');
      } finally {
        handlingNativeGoogle = false;
      }
    };

    const handleNativeGoogleResult = (event) => {
      processNativeGoogleDetail(event?.detail || null);
    };

    const pollPendingNativeGoogleResult = () => {
      try {
        const raw = window.AndroidNativeFileBridge?.consumePendingGoogleSignInResult?.();
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed) {
            processNativeGoogleDetail(parsed);
          }
        }
      } catch (_) {}
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        pollPendingNativeGoogleResult();
      }
    };

    window.addEventListener('nativeGoogleSignInResult', handleNativeGoogleResult);
    window.addEventListener('focus', pollPendingNativeGoogleResult);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('nativeGoogleSignInResult', handleNativeGoogleResult);
      window.removeEventListener('focus', pollPendingNativeGoogleResult);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isNative]);

  const initGoogleTokenClient = () => {
    if (typeof window === 'undefined' || !window.google?.accounts?.oauth2) {
      return false;
    }
    if (!tokenClientRef.current) {
      tokenClientRef.current = window.google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: 'openid email profile',
        callback: async (tokenResponse) => {
          try {
            if (!tokenResponse || tokenResponse.error) {
              setGoogleLoading(false);
              if (tokenResponse?.error && tokenResponse.error !== 'access_denied') {
                setError(tokenResponse.error_description || 'Google sign-in failed. Please try again.');
              }
              return;
            }
            if (!tokenResponse.access_token) {
              setGoogleLoading(false);
              setError('Google did not return an access token. Please try again.');
              return;
            }
            const res = await loginWithOAuth('google', {
              accessToken: tokenResponse.access_token,
            });
            setGoogleLoading(false);
            if (res.success) {
              flushPendingSync();
              onCloseRef.current?.();
            } else {
              setError(res.error || 'Failed to complete Google sign-in.');
            }
          } catch (err) {
            setGoogleLoading(false);
            setError(err?.message || 'Failed to authenticate with Google.');
          }
        },
        error_callback: (err) => {
          setGoogleLoading(false);
          if (err?.type === 'popup_closed') return;
          if (err?.type === 'popup_failed_to_open') {
            setError('Pop-up was blocked by your browser. Please allow pop-ups or use Email & Password.');
            return;
          }
          setError('Could not open Google Sign-In. Please try again or use Email & Password.');
        },
      });
    }
    return true;
  };

  const initFacebookSdk = () => {
    if (typeof window === 'undefined' || !window.FB) return false;
    if (!fbInitializedRef.current) {
      window.FB.init({
        appId: FACEBOOK_APP_ID,
        cookie: false,
        xfbml: false,
        version: 'v21.0',
      });
      fbInitializedRef.current = true;
    }
    return true;
  };

  // Preload Google GIS & Facebook SDKs on Web mount so tokenClient is initialized BEFORE first click
  useEffect(() => {
    if (typeof window === 'undefined' || isNative) return;

    let gisScript = null;
    let handleGisLoad = null;
    let gisPollInterval = null;
    if (!initGoogleTokenClient()) {
      gisScript = document.querySelector(`script[src="${GIS_SCRIPT_SRC}"]`);
      if (!gisScript) {
        gisScript = document.createElement('script');
        gisScript.src = GIS_SCRIPT_SRC;
        gisScript.async = true;
        gisScript.defer = true;
        document.head.appendChild(gisScript);
      }
      handleGisLoad = () => initGoogleTokenClient();
      gisScript.addEventListener('load', handleGisLoad);

      let attempts = 0;
      gisPollInterval = setInterval(() => {
        attempts += 1;
        if (initGoogleTokenClient() || attempts >= 40) {
          clearInterval(gisPollInterval);
        }
      }, 250);
    }

    let fbScript = null;
    let handleFbLoad = null;
    if (!initFacebookSdk()) {
      window.fbAsyncInit = function () {
        initFacebookSdk();
      };
      fbScript = document.querySelector(`script[src="${FB_SDK_SRC}"]`);
      if (!fbScript) {
        fbScript = document.createElement('script');
        fbScript.src = FB_SDK_SRC;
        fbScript.async = true;
        fbScript.defer = true;
        fbScript.crossOrigin = 'anonymous';
        document.head.appendChild(fbScript);
      }
      handleFbLoad = () => initFacebookSdk();
      fbScript.addEventListener('load', handleFbLoad);
    }

    return () => {
      if (gisScript && handleGisLoad) gisScript.removeEventListener('load', handleGisLoad);
      if (gisPollInterval) clearInterval(gisPollInterval);
      if (fbScript && handleFbLoad) fbScript.removeEventListener('load', handleFbLoad);
    };
  }, [isNative]);

  useEffect(() => {
    if (!isOpen) {
      setError('');
      setLoading(false);
      setGoogleLoading(false);
      setFacebookLoading(false);
      setSyncMessage('');
    } else if (!isNative) {
      initGoogleTokenClient();
      initFacebookSdk();
    }
  }, [isOpen, isNative]);

  if (!isOpen) return null;

  const isAuthenticated = authState && authState.isAuthenticated;
  const user = authState && authState.user;
  const anyLoading = loading || googleLoading || facebookLoading;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }
    setLoading(true);
    setError('');

    const res = isSignUp
      ? await registerWithEmail(email, password, fullName)
      : await loginWithEmail(email, password);

    setLoading(false);
    if (res.success) {
      setPassword('');
      setError('');
      flushPendingSync();
      onClose();
    } else {
      setError(res.error || 'Authentication failed.');
    }
  };

  const handleGoogleSignIn = () => {
    setError('');
    setSyncMessage('');
    if (isNative) {
      if (typeof window !== 'undefined' && window.AndroidNativeFileBridge && typeof window.AndroidNativeFileBridge.startNativeGoogleSignIn === 'function') {
        setGoogleLoading(true);
        window.AndroidNativeFileBridge.startNativeGoogleSignIn(GOOGLE_CLIENT_ID);
        return;
      }
      openBrowserGoogleAuth();
      return;
    }
    if (!tokenClientRef.current) {
      initGoogleTokenClient();
    }
    if (!tokenClientRef.current) {
      setError('Google Sign-In is still loading or blocked by your browser. Please try again or use Email & Password.');
      return;
    }
    try {
      setGoogleLoading(true);
      tokenClientRef.current.requestAccessToken({ prompt: 'select_account' });
    } catch (err) {
      setGoogleLoading(false);
      setError(err?.message || 'Could not open Google Sign-In.');
    }
  };

  const handleFacebookAuthResponse = async (response) => {
    try {
      if (!response || response.status !== 'connected' || !response.authResponse?.accessToken) {
        setFacebookLoading(false);
        return;
      }
      const res = await loginWithOAuth('facebook', {
        accessToken: response.authResponse.accessToken,
      });
      setFacebookLoading(false);
      if (res.success) {
        flushPendingSync();
        onCloseRef.current?.();
      } else {
        setError(res.error || 'Failed to complete Facebook sign-in.');
      }
    } catch (err) {
      setFacebookLoading(false);
      setError(err?.message || 'Failed to authenticate with Facebook.');
    }
  };

  const handleFacebookSignIn = () => {
    setError('');
    if (isNative) {
      const authUrl = 'https://bilingualedition.com/app-auth/?provider=facebook';
      if (typeof window !== 'undefined' && window.AndroidNativeFileBridge && typeof window.AndroidNativeFileBridge.openExternalAuthUrl === 'function') {
        window.AndroidNativeFileBridge.openExternalAuthUrl(authUrl);
      } else {
        window.open(authUrl, '_system');
      }
      setSyncMessage('Browser opened for Facebook Sign-In. Finish signing in there to return automatically.');
      return;
    }
    if (!initFacebookSdk()) {
      setError('Facebook Sign-In is still loading or blocked by tracking protection. Please use Google or Email & Password.');
      return;
    }
    try {
      setFacebookLoading(true);
      window.FB.login(
        (response) => {
          handleFacebookAuthResponse(response);
        },
        { scope: 'public_profile,email' }
      );
    } catch (err) {
      setFacebookLoading(false);
      setError(err?.message || 'Could not open Facebook Sign-In.');
    }
  };

  const handleSkip = () => {
    markSignInSkipped();
    setError('');
    onClose();
  };

  const handleSyncNow = async () => {
    setSyncMessage(t('auth.syncing'));
    const res = await flushPendingSync();
    setSyncMessage(
      res.flushed > 0
        ? t('auth.synced_count', { count: res.flushed })
        : t('auth.up_to_date')
    );
  };

  const handleLogout = () => {
    logoutUser();
    setSyncMessage('');
    onClose();
  };

  const lastSync = getLastSyncTime();
  const lastSyncLabel = lastSync ? new Date(lastSync).toLocaleTimeString() : t('auth.sync_auto');

  const renderLanguagePicker = () => (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '10px 12px', background: '#EFECE4', border: '1px solid #D8D3C8', borderRadius: '2px', marginBottom: '12px' }}>
      <label htmlFor="be-app-lang-select" style={{ fontSize: '0.82rem', fontWeight: 600, color: '#18181B' }}>
        {t('auth.app_language')}
      </label>
      <select
        id="be-app-lang-select"
        value={lang}
        onChange={(e) => setLang(e.target.value)}
        style={{
          padding: '5px 8px',
          borderRadius: '2px',
          border: '1px solid #18181B',
          background: '#FFFFFF',
          color: '#18181B',
          fontSize: '0.82rem',
          fontWeight: 600,
          fontFamily: 'inherit',
          cursor: 'pointer',
        }}
      >
        {languages.map((l) => (
          <option key={l.code} value={l.code}>{l.label}</option>
        ))}
      </select>
    </div>
  );

  return (
    <div
      className="be-auth-overlay"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          if (isFirstRunPrompt && !isAuthenticated) {
            handleSkip();
          } else {
            onClose();
          }
        }
      }}
    >
      <div className="be-auth-card">
        <div className="be-auth-header">
          <div className="be-auth-brand">
            <img
              src="/logo.svg?v=3"
              alt="BilingualEdition"
              className="be-auth-logo"
            />
            <div>
              <h3>
                {isAuthenticated
                  ? t('auth.account')
                  : isSignUp
                    ? t('auth.create_account')
                    : t('auth.sign_in_title')}
              </h3>
            </div>
          </div>
          <button
            type="button"
            className="be-auth-close"
            aria-label="Close"
            onClick={isFirstRunPrompt && !isAuthenticated ? handleSkip : onClose}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {isAuthenticated ? (
          <div className="be-auth-body">
            <div className="be-auth-profile-box">
              {user.avatar_url && !avatarImgFailed ? (
                <img
                  src={user.avatar_url}
                  alt=""
                  className="be-auth-avatar-img"
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarImgFailed(true)}
                />
              ) : (
                <div className="be-auth-avatar">
                  {(user.full_name || user.email || 'U').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="be-auth-user-meta">
                <div className="be-auth-name">{user.full_name || t('auth.member')}</div>
                <div className="be-auth-email">{user.email}</div>
              </div>
              <span className="be-auth-status-pill">{t('auth.signed_in')}</span>
            </div>

            {renderLanguagePicker()}

            <div className="be-auth-details">
              <div>
                <span>{t('auth.device')}</span>
                <strong>{getDeviceName()}</strong>
              </div>
              <div>
                <span>{t('auth.reading_sync')}</span>
                <strong>{lastSyncLabel}</strong>
              </div>
            </div>

            {syncMessage && <div className="be-auth-feedback">{syncMessage}</div>}

            <div className="be-auth-actions">
              <button type="button" className="be-btn-secondary" onClick={handleSyncNow}>
                {t('auth.sync_now')}
              </button>
              <button type="button" className="be-btn-danger" onClick={handleLogout}>
                {t('auth.sign_out')}
              </button>
            </div>
          </div>
        ) : (
          <div className="be-auth-body">
            {renderLanguagePicker()}
            {error && <div className="be-auth-error">{error}</div>}
            {syncMessage && <div className="be-auth-feedback">{syncMessage}</div>}

            <div className="be-social-stack">
              <button
                type="button"
                className="be-social-btn be-social-google"
                onClick={handleGoogleSignIn}
                disabled={anyLoading}
              >
                <GoogleLogo />
                <span>{googleLoading ? t('auth.connecting_google') : t('auth.continue_google')}</span>
              </button>

              <button
                type="button"
                className="be-social-btn be-social-facebook"
                onClick={handleFacebookSignIn}
                disabled={anyLoading}
              >
                <FacebookLogo />
                <span>{facebookLoading ? t('auth.connecting_facebook') : t('auth.continue_facebook')}</span>
              </button>

              {isNative && (
                <button
                  type="button"
                  className="be-link-btn"
                  style={{ fontSize: '0.82rem', marginTop: '2px', textAlign: 'center' }}
                  onClick={() => {
                    setError('');
                    openBrowserGoogleAuth();
                  }}
                  disabled={anyLoading}
                >
                  {t('auth.google_browser_fallback')}
                </button>
              )}
            </div>

            <div className="be-auth-divider">
              <span>{t('auth.or_email')}</span>
            </div>

            <form onSubmit={handleSubmit} className="be-auth-form">
              {isSignUp && (
                <div className="be-field">
                  <label htmlFor="be-auth-fullname">{t('auth.full_name')}</label>
                  <input
                    id="be-auth-fullname"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Smith"
                    autoComplete="name"
                  />
                </div>
              )}

              <div className="be-field">
                <label htmlFor="be-auth-email">{t('auth.email')}</label>
                <input
                  id="be-auth-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                  required
                />
              </div>

              <div className="be-field">
                <label htmlFor="be-auth-password">{t('auth.password')}</label>
                <input
                  id="be-auth-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('auth.password_placeholder')}
                  autoComplete={isSignUp ? 'new-password' : 'current-password'}
                  required
                />
              </div>

              <button type="submit" className="be-btn-primary" disabled={anyLoading}>
                {loading
                  ? t('auth.please_wait')
                  : isSignUp
                    ? t('auth.create_account')
                    : t('auth.sign_in')}
              </button>
            </form>

            <div className="be-auth-switch">
              <span>{isSignUp ? t('auth.have_account') : t('auth.no_account')}</span>
              <button
                type="button"
                className="be-link-btn"
                onClick={() => {
                  setIsSignUp(!isSignUp);
                  setError('');
                }}
              >
                {isSignUp ? t('auth.sign_in') : t('auth.create_one')}
              </button>
            </div>

            {isFirstRunPrompt && (
              <div className="be-skip-section">
                <button type="button" className="be-btn-skip" onClick={handleSkip}>
                  {t('auth.sign_in_later')}
                </button>
                <p className="be-skip-note">
                  {t('auth.sign_in_later_note')}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
