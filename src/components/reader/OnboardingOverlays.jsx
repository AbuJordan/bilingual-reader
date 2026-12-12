import React from 'react';

/**
 * Lightweight Reader overlays:
 * - One-Time Sample Book Notice Dialog
 * - Ghost Hand Interactive Tutorial Overlay
 * - Full Book Download & Upgrade Progress Overlay
 * - Image Enlarge Modal Overlay
 */
export default function OnboardingOverlays({
  sampleGuidePhase,
  onStartTutorial,
  ghostHand,
  onStopTutorial,
  sampleUpgradeProgress,
  onDismissUpgrade,
  onRetryUpgrade,
  enlargedImageSrc,
  onCloseImage,
  tr,
}) {
  return (
    <>
      {/* Task 6: One-Time Sample Book Notice Dialog -> triggers Task 4 Ghost Hand Live Tutorial */}
      {sampleGuidePhase === 'intro' && (
        <div className="be-sample-modal-backdrop" role="dialog" aria-modal="true" aria-label="Sample Book Notice">
          <div className="be-sample-modal-card">
            <div className="be-sample-modal-badge">{tr('reader.sample_badge')}</div>
            <h3 className="be-sample-modal-title">The Murder of Roger Ackroyd</h3>
            <p className="be-sample-modal-text">
              This book was created using our alignment tool from 2 separately published public domain epubs. Keep in mind that this sample is designed for French Speakers learning English. More samples will be added later.
            </p>
            <div className="be-sample-modal-actions">
              <button
                type="button"
                className="be-sample-btn-primary"
                onClick={onStartTutorial}
              >
                {tr('reader.sample_ok')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Task 4: Ghost Hand Interactive Tutorial Overlay (directly on live book text & panels) */}
      {ghostHand.active && (
        <>
          <div className="be-ghost-caption-bar" role="status" aria-live="polite">
            <span className="be-ghost-caption-dot" aria-hidden="true" />
            <span className="be-ghost-caption-text">{ghostHand.caption}</span>
            <button type="button" className="be-ghost-skip-btn" onClick={onStopTutorial}>
              {tr('reader.sample_skip')}
            </button>
          </div>

          {ghostHand.rippleKey > 0 && (
            <div
              key={ghostHand.rippleKey}
              className={`be-ghost-ripple ${ghostHand.longPressing ? 'is-longpress' : ''}`}
              style={{ left: `${ghostHand.rippleX}px`, top: `${ghostHand.rippleY}px` }}
              aria-hidden="true"
            />
          )}

          <div
            className={`be-ghost-hand-cursor ${ghostHand.pressing ? 'is-pressing' : ''} ${ghostHand.longPressing ? 'is-longpress' : ''}`}
            style={{
              left: `${ghostHand.x}px`,
              top: `${ghostHand.y}px`,
              transitionDuration: `${ghostHand.transitionMs}ms`,
            }}
            aria-hidden="true"
          >
            {ghostHand.longPressing && <span className="be-ghost-hold-ring" />}
            <svg width="46" height="46" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path
                d="M19.5 6.5C17.8 6.5 16.5 7.8 16.5 9.5V24.2L13.2 21.4C11.8 20.2 9.7 20.4 8.5 21.8C7.4 23.1 7.6 25.1 8.9 26.2L17.9 34.8C19.8 36.6 22.3 37.6 24.9 37.6H29.2C34.5 37.6 38.8 33.3 38.8 28V20.5C38.8 18.8 37.5 17.5 35.8 17.5C34.9 17.5 34.1 17.9 33.5 18.5C33.2 17.1 32 16 30.5 16C29.4 16 28.4 16.6 27.9 17.4C27.4 16 26.1 15 24.5 15C23.7 15 23 15.3 22.5 15.7V9.5C22.5 7.8 21.2 6.5 19.5 6.5Z"
                fill="rgba(255, 255, 255, 0.9)"
                stroke="#0f172a"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </>
      )}

      {/* Task 3: Full Book Download & Upgrade Progress Overlay */}
      {(sampleUpgradeProgress.active || sampleUpgradeProgress.error) && (
        <div className="be-sample-modal-backdrop" role="dialog" aria-modal="true" aria-label="Downloading Full Book">
          <div className="be-sample-modal-card">
            <div className="be-sample-modal-badge">{tr('reader.sample_full_badge')}</div>
            <h3 className="be-sample-modal-title">
              {sampleUpgradeProgress.error ? tr('reader.sample_dl_failed') : tr('reader.sample_dl_title')}
            </h3>
            {sampleUpgradeProgress.error ? (
              <>
                <p className="be-sample-modal-text">{sampleUpgradeProgress.error}</p>
                <div className="be-sample-modal-actions">
                  <button
                    type="button"
                    className="be-sample-btn-secondary"
                    onClick={onDismissUpgrade}
                  >
                    {tr('reader.sample_close')}
                  </button>
                  <button type="button" className="be-sample-btn-primary" onClick={onRetryUpgrade}>
                    {tr('reader.sample_retry')}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="be-sample-modal-text" style={{ marginBottom: '12px' }}>
                  {sampleUpgradeProgress.text || 'Downloading full 27-chapter book & synced audiobook...'}
                </p>
                <div className="be-upgrade-progress-track">
                  <div
                    className="be-upgrade-progress-fill"
                    style={{ width: `${Math.max(4, sampleUpgradeProgress.pct)}%` }}
                  />
                </div>
                <div className="be-upgrade-progress-pct">{sampleUpgradeProgress.pct}%</div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Image Enlarge Modal Overlay */}
      {enlargedImageSrc && (
        <div
          className="image-modal-overlay"
          onClick={onCloseImage}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.85)',
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
            zIndex: 4500,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div
            className="image-modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'relative',
              maxWidth: '95vw',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
          >
            <button
              className="close-image-modal"
              onClick={onCloseImage}
              style={{
                position: 'absolute',
                top: '-45px',
                right: '0px',
                background: 'rgba(255, 255, 255, 0.25)',
                border: '1px solid rgba(255, 255, 255, 0.4)',
                color: '#ffffff',
                fontSize: '24px',
                width: '36px',
                height: '36px',
                borderRadius: '50%',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
              }}
            >
              &times;
            </button>
            <img
              src={enlargedImageSrc}
              alt="Enlarged Book Illustration"
              style={{
                maxWidth: '100%',
                maxHeight: '85vh',
                objectFit: 'contain',
                borderRadius: '8px',
                boxShadow: '0 12px 40px rgba(0, 0, 0, 0.6)',
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}
