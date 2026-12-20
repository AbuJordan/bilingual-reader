import React, { useState, useEffect } from 'react';
import {
  fetchDeviceLinkInfo,
  approveDeviceLink,
} from '../services/ReaderAuthService';
import './AccountModal.css';

function formatCodeInput(raw) {
  const cleaned = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  if (cleaned.length > 4) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
  }
  return cleaned;
}

export default function DeviceLinkModal({
  isOpen,
  initialCode = '',
  authState,
  onClose,
  onRequestSignIn,
}) {
  const [code, setCode] = useState(() => formatCodeInput(initialCode));
  const [info, setInfo] = useState(null);
  const [checking, setChecking] = useState(false);
  const [approving, setApproving] = useState(false);
  const [approvedInfo, setApprovedInfo] = useState(null);
  const [error, setError] = useState('');

  const isAuthenticated = Boolean(authState && authState.isAuthenticated && authState.user);
  const user = authState?.user || null;

  useEffect(() => {
    if (!isOpen) return;
    const formatted = formatCodeInput(initialCode);
    setCode(formatted);
    setApprovedInfo(null);
    setError('');
    setInfo(null);
  }, [isOpen, initialCode]);

  useEffect(() => {
    if (!isOpen) return;
    const rawLen = code.replace(/[^A-Z0-9]/g, '').length;
    if (rawLen !== 8) {
      setInfo(null);
      return;
    }
    let cancelled = false;
    setChecking(true);
    setError('');
    fetchDeviceLinkInfo(code).then((res) => {
      if (cancelled) return;
      setChecking(false);
      setInfo(res);
      if (!res.valid && res.error) {
        setError(res.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, code]);

  if (!isOpen) return null;

  const rawLen = code.replace(/[^A-Z0-9]/g, '').length;

  const handleApprove = async () => {
    setError('');
    if (rawLen !== 8) {
      setError('Enter the 8-character code shown on your Kindle.');
      return;
    }
    if (!isAuthenticated) {
      onRequestSignIn?.();
      return;
    }
    setApproving(true);
    const res = await approveDeviceLink(code);
    setApproving(false);
    if (!res.success) {
      setError(res.error || 'Could not approve Kindle sign-in.');
      return;
    }
    setApprovedInfo(res);
  };

  return (
    <div
      className="be-auth-overlay"
      style={{ zIndex: 100005 }}
      role="dialog"
      aria-modal="true"
      aria-label="Link Kindle E-Reader"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="be-auth-card">
        <div className="be-auth-header">
          <div className="be-auth-brand">
            <img src="/logo.svg?v=3" alt="BilingualEdition" className="be-auth-logo" />
            <div>
              <h3>Link Kindle E-Reader</h3>
            </div>
          </div>
          <button type="button" className="be-auth-close" aria-label="Close" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="be-auth-body">
          {approvedInfo ? (
            <div style={{ textAlign: 'center', padding: '12px 4px' }}>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '48px',
                  height: '48px',
                  borderRadius: '50%',
                  background: '#16a34a',
                  color: '#ffffff',
                  fontSize: '26px',
                  fontWeight: 700,
                  marginBottom: '12px',
                }}
              >
                ✓
              </div>
              <h4 style={{ margin: '0 0 6px', fontSize: '1.1rem', color: '#18181B' }}>
                {approvedInfo.device_name || 'Kindle'} Signed In!
              </h4>
              <p style={{ margin: '0 0 16px', fontSize: '0.88rem', color: '#52525B', lineHeight: 1.5 }}>
                Linked to <strong>{approvedInfo.user?.email || user?.email}</strong>. Your AI credits are now active — you can return to your Kindle.
              </p>
              <button type="button" className="be-btn-primary" style={{ width: '100%' }} onClick={onClose}>
                Done
              </button>
            </div>
          ) : (
            <>
              <p style={{ margin: '0 0 12px', fontSize: '0.88rem', color: '#52525B', lineHeight: 1.45 }}>
                Sign in on your Kindle using your existing BilingualEdition account and AI credits.
              </p>

              <div style={{ marginBottom: '12px' }}>
                <label
                  htmlFor="be-kindle-link-code"
                  style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#3F3F46', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.04em' }}
                >
                  Kindle Pairing Code
                </label>
                <input
                  id="be-kindle-link-code"
                  type="text"
                  value={code}
                  onChange={(e) => {
                    setCode(formatCodeInput(e.target.value));
                    setError('');
                  }}
                  placeholder="ABCD-EFGH"
                  autoComplete="off"
                  spellCheck={false}
                  style={{
                    width: '100%',
                    padding: '12px 14px',
                    fontSize: '1.35rem',
                    fontWeight: 800,
                    letterSpacing: '0.14em',
                    textAlign: 'center',
                    textTransform: 'uppercase',
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                    border: '2px solid #18181B',
                    borderRadius: '4px',
                    background: '#FFFFFF',
                    color: '#18181B',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              {checking && (
                <div className="be-auth-feedback" style={{ marginBottom: '12px' }}>
                  Verifying code...
                </div>
              )}

              {info && info.valid && !checking && (
                <div
                  style={{
                    padding: '10px 12px',
                    background: '#EFECE4',
                    border: '1px solid #D8D3C8',
                    borderRadius: '4px',
                    marginBottom: '12px',
                    fontSize: '0.84rem',
                    color: '#18181B',
                  }}
                >
                  Device ready: <strong>{info.device_name}</strong>
                </div>
              )}

              {error && (
                <div className="be-auth-error" style={{ marginBottom: '12px' }}>
                  {error}
                </div>
              )}

              {isAuthenticated ? (
                <>
                  <div className="be-auth-profile-box" style={{ marginBottom: '14px' }}>
                    <div className="be-auth-avatar">
                      {(user.full_name || user.email || 'U').charAt(0).toUpperCase()}
                    </div>
                    <div className="be-auth-user-meta">
                      <div className="be-auth-name">{user.full_name || 'Member'}</div>
                      <div className="be-auth-email">{user.email}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="be-btn-primary"
                    style={{ width: '100%', padding: '12px 16px', fontSize: '0.95rem' }}
                    disabled={approving || checking || rawLen !== 8 || (info && !info.valid)}
                    onClick={handleApprove}
                  >
                    {approving ? 'Approving Kindle...' : 'Approve Kindle Sign-In'}
                  </button>
                </>
              ) : (
                <>
                  <div
                    style={{
                      padding: '10px 12px',
                      background: '#FEF3C7',
                      border: '1px solid #F59E0B',
                      borderRadius: '4px',
                      marginBottom: '12px',
                      fontSize: '0.84rem',
                      color: '#78350F',
                      lineHeight: 1.45,
                    }}
                  >
                    Sign in to your BilingualEdition account (Google, Facebook, or Email) first, then tap Approve to sign in your Kindle.
                  </div>
                  <button
                    type="button"
                    className="be-btn-primary"
                    style={{ width: '100%', padding: '12px 16px', fontSize: '0.95rem' }}
                    onClick={() => onRequestSignIn?.()}
                  >
                    Sign In with Google / Email
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
