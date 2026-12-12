import React from 'react';
import { isEinkActive } from '../../services/deviceDetection';
import { TRANSLATION_MODELS, getEffectiveTransOrder } from '../../reader/constants';
import { extractWordFromTransCard } from '../../reader/languageUtils';

/**
 * Floating Translation Popup Card (Human Translation / AI Literal / Source Explanation / Footnote)
 * with swipe gesture switching, star-to-save toggle, and long-press/right-click word lookup inside translation text.
 */
export default function FloatingTranslationCard({
  floatingTranslation,
  setFloatingTranslation,
  readerSettings,
  isMachineTranslated,
  cardContentRef,
  lastCardHeight,
  lastCardWidth,
  transCardSwipedRef,
  transCardTouchStartRef,
  transCardLongPressTimerRef,
  transCardLongPressTriggeredRef,
  handleCardSwipe,
  handleTranslationWordLookup,
  handleToggleStarWord,
  handleExplainFetch,
  fetchMachineTranslation,
}) {
  if (!floatingTranslation) return null;

  return (
    <div
      className={`floating-trans-card ${floatingTranslation.isLongSentence ? 'long-sentence-mode' : ''} ${isEinkActive() ? 'is-eink-card' : ''}`}
      data-theme={readerSettings.theme}
      style={{
        left: `${floatingTranslation.x}px`,
        top: `${floatingTranslation.y}px`,
        position: 'fixed',
        transform: floatingTranslation.isAbove ? 'translateY(-100%)' : 'none',
        zIndex: 3000,
        width: floatingTranslation.cardWidth ? `${floatingTranslation.cardWidth}px` : 'auto',
        minWidth: '200px',
        maxWidth: 'min(500px, 90vw)',
        maxHeight: floatingTranslation.isLongSentence ? 'calc(100vh / 3)' : '40vh',
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        transCardSwipedRef.current = false;
        floatingTranslation.startX = e.clientX;
      }}
      onMouseUp={(e) => {
        e.stopPropagation();
        const diff = e.clientX - (floatingTranslation.startX || 0);
        if (Math.abs(diff) > 50) {
          transCardSwipedRef.current = true;
          handleCardSwipe(diff);
        }
      }}
      onTouchStart={(e) => {
        e.stopPropagation();
        const touch = e.touches[0];
        floatingTranslation.startX = touch.pageX;
        transCardTouchStartRef.current = { x: touch.clientX, y: touch.clientY };
        transCardLongPressTriggeredRef.current = false;
        transCardSwipedRef.current = false;
        if (transCardLongPressTimerRef.current) {
          clearTimeout(transCardLongPressTimerRef.current);
        }
        const touchTarget = e.target;
        const cx = touch.clientX;
        const cy = touch.clientY;
        if (touchTarget && touchTarget.closest && touchTarget.closest('.trans-card-content') && floatingTranslation.mode !== 'footnote') {
          transCardLongPressTimerRef.current = setTimeout(() => {
            const tappedWord = extractWordFromTransCard(cx, cy, touchTarget);
            if (tappedWord) {
              transCardLongPressTriggeredRef.current = true;
              handleTranslationWordLookup(tappedWord);
            }
          }, 500);
        }
      }}
      onTouchMove={(e) => {
        e.stopPropagation();
        if (transCardLongPressTimerRef.current && e.touches[0]) {
          const dx = Math.abs(e.touches[0].clientX - transCardTouchStartRef.current.x);
          const dy = Math.abs(e.touches[0].clientY - transCardTouchStartRef.current.y);
          if (dx > 12 || dy > 12) {
            clearTimeout(transCardLongPressTimerRef.current);
            transCardLongPressTimerRef.current = null;
          }
        }
      }}
      onTouchEnd={(e) => {
        e.stopPropagation();
        if (transCardLongPressTimerRef.current) {
          clearTimeout(transCardLongPressTimerRef.current);
          transCardLongPressTimerRef.current = null;
        }
        if (transCardLongPressTriggeredRef.current) {
          return;
        }
        const diff = e.changedTouches[0].pageX - (floatingTranslation.startX || 0);
        if (Math.abs(diff) > 50) {
          transCardSwipedRef.current = true;
          handleCardSwipe(diff);
        }
      }}
      onClick={() => {
        if (transCardLongPressTriggeredRef.current) {
          transCardLongPressTriggeredRef.current = false;
          return;
        }
        if (transCardSwipedRef.current) {
          transCardSwipedRef.current = false;
          return;
        }
        setFloatingTranslation(null);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (floatingTranslation.mode === 'footnote') return;
        const tappedWord = extractWordFromTransCard(e.clientX, e.clientY, e.target);
        if (tappedWord) {
          handleTranslationWordLookup(tappedWord);
        }
      }}
    >
      <div
        className="trans-card-content"
        ref={cardContentRef}
        style={{
          minHeight: (!floatingTranslation.machineHtml && floatingTranslation.mode === 'machine') ? `${lastCardHeight}px` : 'auto',
          minWidth: (!floatingTranslation.machineHtml && floatingTranslation.mode === 'machine') ? `${lastCardWidth}px` : 'auto',
        }}
      >
        {floatingTranslation.mode === 'footnote' ? (
          <div
            className="trans-text footnote-text"
            style={{
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              userSelect: 'text',
              fontSize: '0.98rem',
              lineHeight: '1.55',
            }}
          >
            {floatingTranslation.html}
          </div>
        ) : floatingTranslation.mode === 'human' ? (
          <div className="trans-text" dangerouslySetInnerHTML={{ __html: floatingTranslation.html }}></div>
        ) : floatingTranslation.mode === 'explain' ? (
          <div className="trans-text">
            {floatingTranslation.explainHtml ? (
              <div dangerouslySetInnerHTML={{ __html: floatingTranslation.explainHtml }}></div>
            ) : (
              <div className="loading-dots">Asking Gemini...</div>
            )}
          </div>
        ) : (
          <div className="trans-text">
            {floatingTranslation.machineHtml ? (
              <div dangerouslySetInnerHTML={{ __html: floatingTranslation.machineHtml }}></div>
            ) : (
              <div className="loading-dots">Asking OpenRouter...</div>
            )}
          </div>
        )}
      </div>

      <div className="trans-card-footer">
        {floatingTranslation.mode === 'footnote' ? (
          <>
            <div className="trans-dots" style={{ visibility: 'hidden' }}></div>
            <div className="trans-mode-label-container">
              <span className="footnote-badge">Original</span>
              <span className="trans-mode-label footnote-label">📖 Footnote</span>
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              className={`trans-star-btn ${floatingTranslation.isStarred ? 'starred' : ''}`}
              title={floatingTranslation.isStarred ? 'Remove highlight star' : 'Star word (keep highlighted & save to Word History)'}
              aria-label={floatingTranslation.isStarred ? 'Remove star' : 'Star word'}
              onClick={(e) => {
                e.stopPropagation();
                handleToggleStarWord(floatingTranslation);
              }}
            >
              {floatingTranslation.isStarred ? '★' : '☆'}
            </button>
            <div className="trans-dots">
              {getEffectiveTransOrder(
                readerSettings.transSlideOrder,
                Boolean(isMachineTranslated || floatingTranslation.isAi)
              ).map((slideId) => (
                <span
                  key={slideId}
                  className={`dot ${floatingTranslation.mode === slideId ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (slideId === floatingTranslation.mode) return;
                    if (slideId === 'explain') handleExplainFetch(floatingTranslation);
                    else if (slideId === 'machine') fetchMachineTranslation(floatingTranslation);
                    setFloatingTranslation((prev) => (prev ? { ...prev, mode: slideId } : null));
                  }}
                ></span>
              ))}
            </div>
            <div className="trans-mode-label-container">
              <span className="trans-mode-label">
                {floatingTranslation.mode === 'human'
                  ? (isMachineTranslated || floatingTranslation.isAi
                      ? 'AI Translation'
                      : 'Professional Human Translation')
                  : floatingTranslation.mode === 'machine'
                    ? `AI Translation (${TRANSLATION_MODELS.find(m => m.id === (readerSettings.translationModel || 'google/gemini-2.5-flash-lite'))?.short || 'Gemini 2.5 Flash Lite'})`
                    : 'Source Language Explanation'}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
