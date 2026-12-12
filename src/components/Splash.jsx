import React, { useState } from 'react';
import { IS_NATIVE_APP } from '../services/deviceDetection';
import { useI18n } from '../i18n';
import './Splash.css';

export default function Splash({ onNavigate }) {
  const { t } = useI18n();
  const [alignModalOpen, setAlignModalOpen] = useState(false);

  return (
    <div className="splash-portal-wrapper">
      <div className="splash-container">
        {/* Tagline Header */}
        <header id="main-header" className="splash-header">
          <p className="splash-tagline">
            {t('splash.tagline')}
            <span className="splash-tagline-highlight">{t('splash.no_sub')}</span>
          </p>
        </header>

        {/* Product Grid */}
        <main className="splash-grid-container">
          {/* Card 1: Reader App */}
          <div
            className="splash-card card-reader"
            onClick={() => onNavigate && onNavigate('Library')}
            style={{ cursor: 'pointer' }}
          >
            <div className="card-top-row">
              <div className="card-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
                  <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
                </svg>
              </div>
              <div className="card-heading-group">
                <h2>{t('splash.reader_title')}</h2>
              </div>
            </div>
            <div className="card-body">
              <p>{t('splash.reader_desc')}</p>
              <div className="card-action">
                <span>{t('splash.reader_cta')}</span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="arrow-icon">
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                  <polyline points="12 5 19 12 12 19"></polyline>
                </svg>
              </div>
            </div>
          </div>

          {/* Card 2: Bookstore */}
          <div
            className="splash-card card-store"
            onClick={() => onNavigate && onNavigate('Store')}
            style={{ cursor: 'pointer' }}
          >
            <div className="card-top-row">
              <div className="card-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/>
                  <line x1="3" y1="6" x2="21" y2="6"/>
                  <path d="M16 10a4 4 0 0 1-8 0"/>
                </svg>
              </div>
              <div className="card-heading-group">
                <h2>{t('splash.store_title')}</h2>
              </div>
            </div>
            <div className="card-body">
              <p>{t('splash.store_desc')}</p>
              <div className="card-action">
                <span>{t('splash.store_cta')}</span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="arrow-icon">
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                  <polyline points="12 5 19 12 12 19"></polyline>
                </svg>
              </div>
            </div>
          </div>

          {/* Card 3: Alignment Tool */}
          <div
            className="splash-card card-align"
            onClick={() => setAlignModalOpen(true)}
            style={{ cursor: 'pointer' }}
          >
            <div className="card-top-row">
              <div className="card-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="3" y1="6" x2="9" y2="6"/>
                  <line x1="3" y1="12" x2="9" y2="12"/>
                  <line x1="3" y1="18" x2="7" y2="18"/>
                  <line x1="15" y1="6" x2="21" y2="6"/>
                  <line x1="15" y1="12" x2="21" y2="12"/>
                  <line x1="15" y1="18" x2="19" y2="18"/>
                  <line x1="10" y1="12" x2="14" y2="12"/>
                </svg>
              </div>
              <div className="card-heading-group">
                <h2>{t('splash.align_title')}</h2>
              </div>
            </div>
            <div className="card-body">
              <p style={IS_NATIVE_APP ? { marginBottom: 0 } : undefined}>{t('splash.align_desc')}</p>
              {!IS_NATIVE_APP && (
              <div className="card-action">
                <span>{t('splash.align_cta')}</span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="arrow-icon">
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                  <polyline points="12 5 19 12 12 19"></polyline>
                </svg>
              </div>
              )}
            </div>
          </div>
        </main>

        {/* Footer */}
        <footer id="main-footer" className="splash-footer">
          &copy; 2026 Bilingual Edition • App v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '2.8.0'}. Built for Android Native & Web.
        </footer>
      </div>

      {/* Alignment Tool PC-only Info Dialog */}
      {alignModalOpen && (
        <div className="splash-modal-backdrop" onClick={() => setAlignModalOpen(false)}>
          <div className="splash-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="splash-modal-title">{t('splash.align_title')}</h3>
            <p className="splash-modal-text">
              {t('splash.align_pc_only')}{' '}
              <a
                href="https://align.bilingualedition.com"
                target="_blank"
                rel="noopener noreferrer"
                className="splash-modal-link"
              >
                align.bilingualedition.com
              </a>{' '}
              {t('splash.align_learn_more')}
            </p>
            <button
              type="button"
              className="splash-modal-btn"
              onClick={() => setAlignModalOpen(false)}
            >
              {t('splash.got_it')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
