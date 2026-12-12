import React from 'react';
import { isEinkActive } from '../../services/deviceDetection';
import { TTS_MODELS } from '../../reader/constants';
import { formatAudioBytes } from '../../services/TtsAudioCacheService';

/**
 * Persistent bottom Audio/TTS control bar with synced audiobook badge,
 * playback controls, speed dial, and relative chapter progress indicator.
 */
export default function TtsAudioBar({
  hasAudiobook,
  isAudiobookPlaying,
  onOpenTtsModelModal,
  ttsIndex,
  ttsState,
  chapterSentencesLength,
  handleTtsPrev,
  handleTtsPlayPause,
  stopTts,
  handleTtsNext,
  ttsPlaybackRate,
  setTtsPlaybackRate,
  isTtsSpeedOpen,
  setIsTtsSpeedOpen,
  audioRef,
  readingMode,
  chapterScrollPercent,
  chapterPageInfo,
  tr,
}) {
  return (
    <div className={`tts-control-bar ${isEinkActive() ? 'is-eink-bar' : ''}`}>
      {hasAudiobook && (
        <span
          className={`tts-audiobook-pill ${isAudiobookPlaying ? 'is-playing' : ''}`}
          title={isAudiobookPlaying ? 'Playing synced audiobook' : 'Synced audiobook attached'}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            fontSize: '0.7rem',
            fontWeight: 700,
            padding: '3px 7px',
            borderRadius: '2px',
            background: isAudiobookPlaying ? '#B44B2A' : '#EFECE4',
            color: isAudiobookPlaying ? '#FFFFFF' : '#18181B',
            border: `1px solid ${isAudiobookPlaying ? '#B44B2A' : '#18181B'}`,
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
            <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
          </svg>
          <span className="tts-audiobook-pill-label">
            {isAudiobookPlaying ? tr('reader.audiobook') : tr('reader.audio')}
          </span>
        </span>
      )}

      <button
        type="button"
        className="tts-gear-btn"
        onClick={onOpenTtsModelModal}
        title="TTS Model & Pricing"
        aria-label="TTS Model & Pricing"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>

      <div className="tts-buttons">
        <button
          className="tts-btn prev"
          onClick={handleTtsPrev}
          disabled={ttsIndex <= 0}
          title="Previous Sentence"
          aria-label="Previous Sentence"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="4" y="5" width="2.8" height="14" />
            <polygon points="20,5 9,12 20,19" />
          </svg>
        </button>

        <button
          className={`tts-btn play-pause ${ttsState === 'buffering' ? 'loading' : ''}`}
          onClick={() => handleTtsPlayPause(false)}
          title={ttsState === 'playing' ? 'Pause' : (hasAudiobook ? 'Play Synced Audiobook' : 'Play Chapter')}
          aria-label={ttsState === 'playing' ? 'Pause' : 'Play'}
        >
          {ttsState === 'playing' ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="6" y="5" width="4.5" height="14" rx="1" />
              <rect x="13.5" y="5" width="4.5" height="14" rx="1" />
            </svg>
          ) : ttsState === 'buffering' ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
          ) : (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" style={{ transform: 'translateX(1.5px)' }} aria-hidden="true">
              <path d="M7.5 5.25a1.25 1.25 0 0 1 1.9-.1l10.2 6.75a1.25 1.25 0 0 1 0 2.1l-10.2 6.75a1.25 1.25 0 0 1-1.9-1.05V5.25z" />
            </svg>
          )}
        </button>

        <button
          className="tts-btn stop"
          onClick={stopTts}
          disabled={ttsState === 'idle'}
          title="Stop Audio"
          aria-label="Stop Audio"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="5" y="5" width="14" height="14" rx="1.5" />
          </svg>
        </button>

        <button
          className="tts-btn next"
          onClick={handleTtsNext}
          disabled={ttsIndex >= chapterSentencesLength - 1}
          title="Next Sentence"
          aria-label="Next Sentence"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <polygon points="4,5 15,12 4,19" />
            <rect x="17.2" y="5" width="2.8" height="14" />
          </svg>
        </button>
      </div>

      <div className="tts-divider"></div>

      {/* Speed Dial / Rate Picker */}
      <div className="tts-speed-dial-container">
        <button
          className="tts-speed-btn"
          onClick={() => setIsTtsSpeedOpen((prev) => !prev)}
          title="Playback Speed"
        >
          {ttsPlaybackRate === 1 ? '1x' : `${Number(ttsPlaybackRate).toFixed(2)}x`}
        </button>

        {isTtsSpeedOpen && (
          <div className="tts-speed-menu glass-panel">
            {[0.75, 0.8, 0.85, 0.9, 0.95, 1.0, 1.25].map((rate) => (
              <button
                key={rate}
                className={`tts-speed-option ${ttsPlaybackRate === rate ? 'active' : ''}`}
                onClick={() => {
                  setTtsPlaybackRate(rate);
                  setIsTtsSpeedOpen(false);
                  if (audioRef.current) {
                    audioRef.current.playbackRate = rate;
                  }
                }}
              >
                {rate === 1 ? '1x' : `${rate.toFixed(2)}x`}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Relative chapter progress in bottom right corner (% in Continuous, page X/Y in Page Turn) */}
      <div className="tts-chapter-page-count" title="Chapter Progress">
        {readingMode === 'scrolled' ? (
          `${chapterScrollPercent}%`
        ) : (
          <>
            <span className="tts-page-word">page </span>
            {chapterPageInfo.current}/{chapterPageInfo.total}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * TTS Model & Pricing Picker Modal (launched from the gear icon on TtsAudioBar).
 */
export function TtsModelPickerModal({
  isOpen,
  onClose,
  audioCacheStats,
  ttsModel,
  onSelectTtsModel,
  tr,
}) {
  if (!isOpen) return null;

  return (
    <div className="dict-model-modal-backdrop" onClick={onClose}>
      <div className="dict-model-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>
            {tr('reader.modal_tts_title')}
          </h3>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'transparent', border: 'none', color: 'inherit', fontSize: '1.5rem', cursor: 'pointer', lineHeight: 1 }}
            aria-label="Close"
          >
            &times;
          </button>
        </div>
        <div style={{ fontSize: '0.76rem', opacity: 0.72, marginBottom: '12px' }}>
          Estimated cost per minute of spoken audio via OpenRouter (~1,200 audio output tokens/min). Previously played sentences are saved locally as MP3 and replay offline for $0.
          {audioCacheStats.bookClips > 0 && (
            <div style={{ marginTop: '6px', fontWeight: 700, opacity: 1 }}>
              Saved for this book: {audioCacheStats.bookClips} {audioCacheStats.bookClips === 1 ? 'sentence' : 'sentences'} ({formatAudioBytes(audioCacheStats.bookBytes)})
            </div>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {TTS_MODELS.map((m) => {
            const activeTtsId = ttsModel || 'openai/gpt-audio-mini';
            const isSelected = activeTtsId === m.id;
            return (
              <button
                key={m.id}
                type="button"
                className={`dict-model-option ${isSelected ? 'active' : ''}`}
                onClick={() => onSelectTtsModel(m.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '8px' }}>
                  <span style={{ fontWeight: 800, fontSize: '0.92rem' }}>{m.short}</span>
                  <span style={{ fontSize: '0.8rem', fontWeight: 700, color: isSelected ? '#2563eb' : 'inherit', opacity: isSelected ? 1 : 0.88 }}>
                    ~${m.estPerMin.toFixed(3)} / min
                  </span>
                </div>
                <div style={{ fontSize: '0.74rem', opacity: 0.75 }}>
                  {m.desc} · ${m.audioOutPerM.toFixed(0)}/1M audio out
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
