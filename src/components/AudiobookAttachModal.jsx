import React, { useState, useEffect, useRef } from 'react';
import {
  FAQ_DRM_FREE_URL,
  DEFAULT_AI_MARKUP,
  probeSelectedAudioFiles,
  estimateAlignmentCostUsd,
  alignAndInstallAudiobook,
  getActiveAudiobookJob,
  clearActiveAudiobookJob,
  cancelServerAudiobookJob,
  resumeServerAudiobookJob,
} from '../services/AudiobookAlignService';
import { fetchAiCreditBalance, formatAiCreditUsd } from '../services/AiCreditService';
import { getAuthState } from '../services/ReaderAuthService';
import { formatAudioBytes } from '../services/TtsAudioCacheService';
import { IS_NATIVE_APP } from '../services/deviceDetection';
import { useI18n } from '../i18n';
import './AudiobookAttachModal.css';

function formatDurationMinSec(sec = 0) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export default function AudiobookAttachModal({
  isOpen,
  onClose,
  mode = 'manual', // 'available' (DB match with link/price) | 'manual' (from Settings)
  audiobookOffer = null, // { has_audiobook, audiobook_link, audiobook_price, title }
  bookId,
  epubData,
  bookLanguage = '',
  onAudiobookAligned = null,
  onStartBackgroundAlign = null,
  onResumeBackgroundJob = null,
  bgAlignError = '',
  onClearBgAlignError = null,
  onRequestSignIn = null,
  onRequestPurchaseCredits = null,
  onBalanceUpdated = null,
}) {
  const { t } = useI18n();
  const folderInputRef = useRef(null);
  const filesInputRef = useRef(null);
  const abortControllerRef = useRef(null);
  const activeJobRef = useRef(null);

  const [tracks, setTracks] = useState([]);
  const [probing, setProbing] = useState(false);
  const [creditInfo, setCreditInfo] = useState(null);
  const [loadingCredits, setLoadingCredits] = useState(false);
  const [isAligning, setIsAligning] = useState(false);
  const [progress, setProgress] = useState({ pct: 0, text: '' });
  const [errorMsg, setErrorMsg] = useState('');
  const [successResult, setSuccessResult] = useState(null);
  const [pendingCloudJob, setPendingCloudJob] = useState(null);
  const [startedInBackground, setStartedInBackground] = useState(false);

  const auth = getAuthState();
  const isSignedIn = Boolean(auth && auth.isAuthenticated && auth.token);

  const refreshCredits = async () => {
    const curAuth = getAuthState();
    if (!curAuth || !curAuth.isAuthenticated || !curAuth.token) {
      setCreditInfo(null);
      return;
    }
    setLoadingCredits(true);
    try {
      const bal = await fetchAiCreditBalance();
      setCreditInfo(bal);
      if (bal && typeof bal.balance_usd === 'number' && onBalanceUpdated) {
        onBalanceUpdated(bal);
      }
    } catch (_) {
      // Keep previous creditInfo if transient network error
    } finally {
      setLoadingCredits(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(bgAlignError || '');
    setSuccessResult(null);
    setStartedInBackground(false);
    setProgress({ pct: 0, text: '' });
    setPendingCloudJob(getActiveAudiobookJob(bookId));
    refreshCredits();
  }, [isOpen, bookId, bgAlignError]);

  // Refresh credits automatically if user returns from Stripe checkout or signs in
  useEffect(() => {
    if (!isOpen) return;
    const onFocus = () => refreshCredits();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [isOpen]);

  if (!isOpen) return null;

  const totalSeconds = tracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);
  const totalMinutes = totalSeconds / 60;
  const totalSizeBytes = tracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
  const estCompressedBytes = Math.round(totalSeconds * 8200); // 64 kbps AAC mono (~8.2 KB/s incl. container)
  const markup = Number(creditInfo?.markup_multiplier) || DEFAULT_AI_MARKUP;
  const estimatedCostUsd = estimateAlignmentCostUsd(totalSeconds, markup);
  const currentBalanceUsd = typeof creditInfo?.balance_usd === 'number' ? creditInfo.balance_usd : 0;
  const hasSufficientCredits = isSignedIn && currentBalanceUsd + 0.002 >= estimatedCostUsd;

  const handleFilesSelected = async (e) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setErrorMsg('');
    setSuccessResult(null);
    setProbing(true);
    try {
      const probed = await probeSelectedAudioFiles(fileList);
      if (probed.tracks.length === 0) {
        setErrorMsg('No supported DRM-free audio files (.mp3, .m4b, .m4a, .ogg, .wav) were found in your selection.');
      } else {
        setTracks(probed.tracks);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Could not inspect selected audio files.');
    } finally {
      setProbing(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleRemoveTrack = (idx) => {
    if (isAligning) return;
    setTracks((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleCancelOrClose = async () => {
    if (isAligning) {
      setProgress((prev) => ({ pct: prev.pct, text: 'Cancelling alignment...' }));
      try {
        abortControllerRef.current?.abort();
      } catch (_) {}
      const curJob = activeJobRef.current || pendingCloudJob;
      if (curJob?.jobId && curJob?.downloadToken) {
        cancelServerAudiobookJob(curJob.jobId, curJob.downloadToken).catch(() => {});
      }
      clearActiveAudiobookJob(bookId);
      setPendingCloudJob(null);
      return;
    }
    if (onClose) onClose();
  };

  const handleResumePendingJob = async () => {
    if (isAligning || !pendingCloudJob) return;
    if (typeof onResumeBackgroundJob === 'function') {
      if (onClearBgAlignError) onClearBgAlignError();
      setStartedInBackground(true);
      onResumeBackgroundJob(pendingCloudJob);
      return;
    }
    const ctrl = new AbortController();
    abortControllerRef.current = ctrl;
    activeJobRef.current = pendingCloudJob;
    setErrorMsg('');
    setSuccessResult(null);
    setIsAligning(true);
    setProgress({ pct: 32, text: 'Reconnecting to cloud audiobook job...' });

    try {
      const result = await resumeServerAudiobookJob({
        bookId,
        jobId: pendingCloudJob.jobId,
        downloadToken: pendingCloudJob.downloadToken,
        signal: ctrl.signal,
        onProgress: (pct, text) => setProgress({ pct, text }),
        onBalanceUpdate: (newBal) => {
          setCreditInfo((prev) => ({ ...(prev || {}), balance_usd: newBal }));
          if (onBalanceUpdated) onBalanceUpdated({ ...(creditInfo || {}), balance_usd: newBal });
        },
      });
      setPendingCloudJob(null);
      setSuccessResult(result);
      await refreshCredits();
      if (onAudiobookAligned) {
        await onAudiobookAligned(result);
      }
    } catch (err) {
      if (err?.code === 'CANCELLED' || err?.name === 'AbortError') {
        setErrorMsg('Audiobook alignment cancelled.');
      } else {
        setErrorMsg(err?.message || 'Could not resume cloud audiobook job.');
      }
      setPendingCloudJob(getActiveAudiobookJob(bookId));
    } finally {
      abortControllerRef.current = null;
      activeJobRef.current = null;
      setIsAligning(false);
    }
  };

  const handleStartAlignment = async () => {
    if (isAligning || tracks.length === 0) return;
    if (!isSignedIn) {
      if (onRequestSignIn) onRequestSignIn();
      return;
    }
    if (!hasSufficientCredits) {
      if (onRequestPurchaseCredits) onRequestPurchaseCredits();
      return;
    }

    if (typeof onStartBackgroundAlign === 'function') {
      if (onClearBgAlignError) onClearBgAlignError();
      setStartedInBackground(true);
      onStartBackgroundAlign({
        audioTracks: tracks,
        bookTitle: audiobookOffer?.title || 'Audiobook',
      });
      return;
    }

    const ctrl = new AbortController();
    abortControllerRef.current = ctrl;
    activeJobRef.current = null;

    setErrorMsg('');
    setSuccessResult(null);
    setIsAligning(true);
    setProgress({ pct: 2, text: 'Preparing cloud audiobook alignment...' });

    try {
      const result = await alignAndInstallAudiobook({
        bookId,
        bookTitle: audiobookOffer?.title || 'Audiobook',
        epubData,
        audioTracks: tracks,
        language: bookLanguage,
        signal: ctrl.signal,
        onJobStarted: (jobObj) => {
          activeJobRef.current = jobObj;
        },
        onProgress: (pct, text) => setProgress({ pct, text }),
        onBalanceUpdate: (newBal) => {
          setCreditInfo((prev) => ({ ...(prev || {}), balance_usd: newBal }));
          if (onBalanceUpdated) onBalanceUpdated({ ...(creditInfo || {}), balance_usd: newBal });
        },
      });
      setPendingCloudJob(null);
      setSuccessResult(result);
      await refreshCredits();
      if (onAudiobookAligned) {
        await onAudiobookAligned(result);
      }
    } catch (err) {
      if (err?.code === 'CANCELLED' || err?.name === 'AbortError') {
        setErrorMsg('Audiobook alignment cancelled.');
      } else if (err?.code === 'AI_CREDIT_EXHAUSTED') {
        setErrorMsg(err.message || 'Insufficient AI Credits. Please purchase more credits to continue.');
        await refreshCredits();
      } else if (err?.code === 'AUTH_REQUIRED') {
        setErrorMsg('Please sign in to align audiobooks with your AI Credits.');
        if (onRequestSignIn) onRequestSignIn();
      } else {
        setErrorMsg(err?.message || 'Audiobook alignment failed. Please try again.');
      }
      setPendingCloudJob(getActiveAudiobookJob(bookId));
    } finally {
      abortControllerRef.current = null;
      activeJobRef.current = null;
      setIsAligning(false);
    }
  };

  const hasOfferDetails = mode === 'available' && audiobookOffer?.has_audiobook && audiobookOffer?.audiobook_link;
  const formattedOfferPrice =
    audiobookOffer?.audiobook_price !== null &&
    audiobookOffer?.audiobook_price !== undefined &&
    !Number.isNaN(Number(audiobookOffer.audiobook_price)) &&
    Number(audiobookOffer.audiobook_price) > 0
      ? `$${Number(audiobookOffer.audiobook_price).toFixed(2)}`
      : null;

  const isMobileTouch = IS_NATIVE_APP || (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

  return (
    <div
      className="ab-modal-backdrop"
      onClick={() => {
        if (!isAligning) onClose();
      }}
    >
      <div className="ab-modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Add Audiobook">
        <div className="ab-modal-header">
          <div className="ab-modal-title-row">
            <span className="ab-modal-icon" aria-hidden="true">🎧</span>
            <h3>
              {startedInBackground
                ? t('ab.sync_in_progress')
                : hasOfferDetails
                  ? t('ab.available')
                  : t('ab.add_title')}
            </h3>
          </div>
          <button
            type="button"
            className="ab-modal-close"
            disabled={isAligning}
            onClick={onClose}
            aria-label="Close"
          >
            &times;
          </button>
        </div>

        <div className="ab-modal-body">
          {startedInBackground ? (
            <div className="ab-success-box">
              <div className="ab-success-title">✓ Your audiobook job is now in process</div>
              <p>
                Your audiobook is uploading and syncing in the background. You can continue reading while it works.
              </p>
              <p style={{ fontSize: '0.84rem', opacity: 0.88, marginTop: '8px' }}>
                Track live progress anytime using the <strong>🎧 %</strong> indicator in the top-right corner of the reader.
                Once finished, the synced audio will attach to this book automatically.
              </p>
              <button
                type="button"
                className="ab-primary-btn"
                style={{ marginTop: '14px' }}
                onClick={onClose}
              >
                {t('ab.continue_reading')}
              </button>
            </div>
          ) : (
            <>
          <p className="ab-modal-message">
            {hasOfferDetails && (
              <>
                A human read{' '}
                <a
                  href={audiobookOffer.audiobook_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ab-inline-link"
                >
                  audiobook
                </a>{' '}
                is available for purchase{formattedOfferPrice ? ` for ${formattedOfferPrice}` : ''}.{' '}
              </>
            )}
            <a
              href={FAQ_DRM_FREE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="ab-inline-link"
            >
              DRM free
            </a>{' '}
            audio files can be integrated into this bilingual book and function exactly as the TTS currently does.
            If you have the audio files ready now, click <strong>Add Audiobook Files</strong>.
          </p>

          {/* Hidden folder picker (Desktop) + multi-file picker (Android/iOS/single-M4B) */}
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            directory=""
            accept="audio/*,.mp3,.m4b,.m4a,.ogg,.opus,.wav,.flac"
            style={{ display: 'none' }}
            onChange={handleFilesSelected}
          />
          <input
            ref={filesInputRef}
            type="file"
            multiple
            accept="audio/*,.mp3,.m4b,.m4a,.ogg,.opus,.wav,.flac"
            style={{ display: 'none' }}
            onChange={handleFilesSelected}
          />

          {pendingCloudJob && !successResult && (
            <div className="ab-warning-box" style={{ marginBottom: '12px', flexDirection: 'column', alignItems: 'stretch', gap: '8px' }}>
              <span>
                A cloud audiobook alignment job is active or ready to download for this book
                {pendingCloudJob.trackCount ? ` (${pendingCloudJob.trackCount} tracks)` : ''}.
              </span>
              {isAligning && tracks.length === 0 && (
                <div className="ab-progress-wrap" style={{ margin: '4px 0' }}>
                  <div className="ab-progress-label">
                    <span>{progress.text || 'Checking cloud job...'}</span>
                    <span>{progress.pct}%</span>
                  </div>
                  <div className="ab-progress-track">
                    <div className="ab-progress-fill" style={{ width: `${Math.max(4, progress.pct)}%` }} />
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="ab-primary-btn"
                  disabled={isAligning}
                  onClick={handleResumePendingJob}
                >
                  {isAligning ? `Resuming (${progress.pct}%)...` : 'Resume / Download Audiobook ($0.00)'}
                </button>
                <button
                  type="button"
                  className="ab-secondary-btn"
                  onClick={() => {
                    if (isAligning) {
                      handleCancelOrClose();
                    } else {
                      if (pendingCloudJob?.jobId && pendingCloudJob?.downloadToken) {
                        cancelServerAudiobookJob(pendingCloudJob.jobId, pendingCloudJob.downloadToken).catch(() => {});
                      }
                      clearActiveAudiobookJob(bookId);
                      setPendingCloudJob(null);
                    }
                  }}
                >
                  {isAligning ? 'Cancel Alignment' : 'Discard'}
                </button>
              </div>
            </div>
          )}

          {!successResult && (
            <div className="ab-picker-actions">
              <button
                type="button"
                className="ab-primary-btn"
                disabled={isAligning || probing}
                onClick={() => {
                  if (isMobileTouch) {
                    filesInputRef.current?.click();
                  } else {
                    folderInputRef.current?.click();
                  }
                }}
              >
                {probing
                  ? t('ab.inspecting')
                  : tracks.length > 0
                    ? t('ab.change_files')
                    : t('ab.add_files')}
              </button>
              {!isMobileTouch && (
                <button
                  type="button"
                  className="ab-link-btn"
                  disabled={isAligning || probing}
                  onClick={() => filesInputRef.current?.click()}
                >
                  {t('ab.select_individual')}
                </button>
              )}
            </div>
          )}

          {/* Selected Audio File List & Credit Cost Estimate */}
          {tracks.length > 0 && !successResult && (
            <div className="ab-files-section">
              <div className="ab-files-header">
                <span>Selected Audio Files ({tracks.length})</span>
                <span>{totalMinutes.toFixed(1)} min · {formatAudioBytes(totalSizeBytes)}</span>
              </div>
              <div className="ab-files-list">
                {tracks.map((tr, idx) => (
                  <div key={`${tr.name}-${idx}`} className="ab-file-row">
                    <span className="ab-file-idx">{idx + 1}.</span>
                    <span className="ab-file-name" title={tr.name}>{tr.name}</span>
                    <span className="ab-file-dur">{formatDurationMinSec(tr.durationSec)}</span>
                    {!isAligning && (
                      <button
                        type="button"
                        className="ab-file-remove"
                        onClick={() => handleRemoveTrack(idx)}
                        title="Remove file"
                        aria-label={`Remove ${tr.name}`}
                      >
                        &times;
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="ab-cost-box">
                <div className="ab-cost-row">
                  <span>{t('ab.total_duration')}</span>
                  <strong>{totalMinutes.toFixed(1)} min</strong>
                </div>
                <div className="ab-cost-row">
                  <span>Compressed Offline Size (64 kbps AAC voice):</span>
                  <strong>~{formatAudioBytes(estCompressedBytes)} (from {formatAudioBytes(totalSizeBytes)})</strong>
                </div>
                <div className="ab-cost-row">
                  <span>{t('ab.est_cost')}</span>
                  <strong>${estimatedCostUsd.toFixed(2)}</strong>
                </div>
                <div className="ab-cost-row">
                  <span>{t('ab.your_balance')}</span>
                  <strong className={isSignedIn && !hasSufficientCredits ? 'ab-balance-low' : 'ab-balance-ok'}>
                    {!isSignedIn
                      ? t('ab.not_signed_in')
                      : loadingCredits && !creditInfo
                        ? '...'
                        : formatAiCreditUsd(currentBalanceUsd)}
                  </strong>
                </div>
              </div>

              {!isSignedIn ? (
                <div className="ab-warning-box">
                  <span>Sign in to align this audiobook using your AI Credits.</span>
                  <button
                    type="button"
                    className="ab-primary-btn"
                    onClick={() => {
                      if (onRequestSignIn) onRequestSignIn();
                    }}
                  >
                    Sign In
                  </button>
                </div>
              ) : !hasSufficientCredits ? (
                <div className="ab-warning-box">
                  <span>
                    You need at least <strong>${estimatedCostUsd.toFixed(2)}</strong> in AI Credits to align this audiobook
                    (current balance: <strong>{formatAiCreditUsd(currentBalanceUsd)}</strong>).
                  </span>
                  <button
                    type="button"
                    className="ab-purchase-btn"
                    onClick={() => {
                      if (onRequestPurchaseCredits) onRequestPurchaseCredits();
                    }}
                  >
                    Purchase AI Credits
                  </button>
                </div>
              ) : null}

              {isAligning && (
                <div className="ab-progress-wrap">
                  <div className="ab-progress-label">
                    <span>{progress.text || 'Aligning audiobook...'}</span>
                    <span>{progress.pct}%</span>
                  </div>
                  <div className="ab-progress-track">
                    <div className="ab-progress-fill" style={{ width: `${Math.max(4, progress.pct)}%` }} />
                  </div>
                </div>
              )}

              <div className="ab-footer-actions">
                <button
                  type="button"
                  className="ab-secondary-btn"
                  onClick={handleCancelOrClose}
                >
                  {isAligning ? t('ab.cancel_align') : t('ab.cancel')}
                </button>
                <button
                  type="button"
                  className="ab-align-btn"
                  disabled={isAligning || !isSignedIn || !hasSufficientCredits}
                  onClick={handleStartAlignment}
                >
                  {isAligning
                    ? `${progress.pct}%...`
                    : t('ab.align_btn', { cost: estimatedCostUsd.toFixed(2) })}
                </button>
              </div>
            </div>
          )}

          {errorMsg && <div className="ab-error-banner">{errorMsg}</div>}

          {successResult && (
            <div className="ab-success-box">
              <div className="ab-success-title">✓ Audiobook Integrated!</div>
              <p>
                Synced <strong>{successResult.sentenceCount.toLocaleString()}</strong> of{' '}
                {successResult.totalBookSentences.toLocaleString()} sentences across{' '}
                <strong>{successResult.trackCount}</strong> audio tracks ({successResult.totalSizeLabel}).
              </p>
              <p style={{ fontSize: '0.82rem', opacity: 0.85, marginTop: '6px' }}>
                Press <strong>Play</strong> in the reader to listen with live sentence highlighting and automatic page turns.
                Exporting as <code>.be</code> will include this synced audiobook for other devices.
              </p>
              <button type="button" className="ab-primary-btn" style={{ marginTop: '10px' }} onClick={onClose}>
                {t('ab.start_listening')}
              </button>
            </div>
          )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
