import React, { useState } from 'react';
import { deriveUserKey } from '../lcpCrypto';
import { useI18n } from '../i18n';
import './AuthModal.css';

export default function AuthModal({ isOpen, onClose, onUnlock }) {
  const { t } = useI18n();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!passphrase.trim()) {
      setError(t('lcp.enter_valid'));
      return;
    }

    // Derive the User Key
    const userKeyHex = deriveUserKey(passphrase);

    // Cache it in session storage (or pass back up to React state)
    sessionStorage.setItem('lcp_user_key', userKeyHex);

    // Notify parent
    onUnlock(userKeyHex);
    setPassphrase('');
    setError('');
  };

  return (
    <div className="auth-modal-overlay">
      <div className="auth-modal">
        <h2>{t('lcp.locked_title')}</h2>
        <p>{t('lcp.locked_desc')}</p>

        <form onSubmit={handleSubmit}>
          <input
            type="password"
            placeholder={t('lcp.passphrase')}
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            className="auth-input"
          />
          {error && <p className="auth-error">{error}</p>}
          <div className="auth-actions">
            <button type="button" className="auth-btn-cancel" onClick={onClose}>{t('lcp.cancel')}</button>
            <button type="submit" className="auth-btn-submit">{t('lcp.unlock')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
