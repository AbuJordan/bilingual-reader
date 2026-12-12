import React from 'react';
import {
  IS_NATIVE_APP,
  isEinkActive,
  setEinkModePreference,
  detectNativeEinkHardware,
} from '../../services/deviceDetection';
import {
  DEFAULT_TRANS_SLIDES,
  DEFAULT_DICT_SLIDES,
  TRANS_SLIDE_LABELS,
  DICT_SLIDE_LABELS,
  TRANSLATION_MODELS,
  normalizeSlideOrder,
} from '../../reader/constants';
import {
  formatAudioBytes,
  connectLocalAudioFolder,
} from '../../services/TtsAudioCacheService';

/**
 * Full Reader Settings Modal (Typography, Theme, Inline Bilingual, BYOK API Key & Model,
 * Chinese Variant, Slide/Tab Reordering, E-Ink Mode, Reading Mode, Audiobook, Saved Audio, Layout).
 */
export default function ReaderSettingsModal({
  isOpen,
  onClose,
  readerSettings,
  setReaderSettings,
  updateSetting,
  fontOptions,
  showApiKey,
  setShowApiKey,
  readClipboardTextSafe,
  setDebugMsg,
  isChineseBook,
  isRtl,
  einkModePref,
  setEinkModePref,
  hasAudiobook,
  onOpenAudiobookModal,
  localAudioFolder,
  audioCacheStats,
  isConnectingFolder,
  setIsConnectingFolder,
  refreshLocalFolderStatus,
  tr,
}) {
  if (!isOpen) return null;

  return (
    <div className="settings-panel-overlay" onClick={onClose}>
      <div className="settings-panel glass-panel" onClick={(e) => e.stopPropagation()}>
        <div className="settings-header">
          <h3>{tr('reader.reader_settings')}</h3>
          <button className="close-settings" onClick={onClose}>&times;</button>
        </div>

        <div className="settings-content">
          {/* Font Size Control (Arrow Stepper on E-Ink; Range Slider on Standard Devices) */}
          <div className="settings-section">
            <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h4>{tr('reader.font_size')}</h4>
              <span className="value-tag" style={{ fontSize: '0.85rem', fontWeight: 'bold', color: isEinkActive() ? '#111111' : 'var(--color-primary)' }}>
                {Math.round(((readerSettings.fontSize || 100) / 100) * 12)} pt
              </span>
            </div>
            {isEinkActive() ? (
              <div className="eink-font-stepper" role="group" aria-label="Font size controls">
                <button
                  type="button"
                  className="eink-font-arrow-btn"
                  disabled={(readerSettings.fontSize || 100) <= 50}
                  onClick={() => updateSetting('fontSize', Math.max(50, (readerSettings.fontSize || 100) - 5))}
                  aria-label="Decrease font size"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                  <span>{tr('reader.smaller')}</span>
                </button>
                <span className="eink-font-stepper-val">
                  {Math.round(((readerSettings.fontSize || 100) / 100) * 12)} pt
                </span>
                <button
                  type="button"
                  className="eink-font-arrow-btn"
                  disabled={(readerSettings.fontSize || 100) >= 125}
                  onClick={() => updateSetting('fontSize', Math.min(125, (readerSettings.fontSize || 100) + 5))}
                  aria-label="Increase font size"
                >
                  <span>{tr('reader.larger')}</span>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              </div>
            ) : (
              <input
                type="range"
                min="50"
                max="125"
                value={Math.min(125, readerSettings.fontSize || 100)}
                className="range-slider"
                onChange={(e) => updateSetting('fontSize', parseInt(e.target.value))}
              />
            )}
          </div>

          {/* Theme Selector */}
          <div className="settings-section">
            <h4>{tr('reader.theme')}</h4>
            <div className="theme-picker">
              {['light', 'sepia', 'dark', 'obsidian'].map((t) => (
                <button
                  key={t}
                  className={`theme-btn ${t} ${readerSettings.theme === t ? 'active' : ''}`}
                  onClick={() => updateSetting('theme', t)}
                  title={t}
                >
                  A
                </button>
              ))}
            </div>
          </div>

          {/* Font Selector */}
          <div className="settings-section">
            <h4>{tr('reader.font')}</h4>
            <div className="font-picker">
              {fontOptions.map((f) => (
                <button
                  key={f.name}
                  className={`font-btn ${readerSettings.fontFamily === f.value ? 'active' : ''}`}
                  style={{ fontFamily: f.value }}
                  onClick={() => updateSetting('fontFamily', f.value)}
                  title={f.name}
                >
                  {f.name}
                </button>
              ))}
            </div>
          </div>

          {/* Inline Bilingual Toggle */}
          <div className="settings-section row">
            <div className="settings-label">
              <h4>{tr('reader.inline_bilingual')}</h4>
              <p>{tr('reader.inline_bilingual_desc')}</p>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={readerSettings.isBilingual}
                onChange={(e) => updateSetting('isBilingual', e.target.checked)}
              />
              <span className="slider round"></span>
            </label>
          </div>

          {/* OpenRouter API Key Settings */}
          <div className="settings-section">
            <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <div className="settings-label">
                <h4 style={{ margin: 0 }}>OpenRouter API Key</h4>
                <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                  {readerSettings.openrouterApiKey
                    ? `Key active (${readerSettings.openrouterApiKey.slice(0, 10)}...${readerSettings.openrouterApiKey.slice(-4)})`
                    : 'Stored locally in browser / app'}
                </p>
              </div>
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn-api-action"
                  onClick={() => setShowApiKey((prev) => !prev)}
                  title={showApiKey ? 'Hide Key' : 'Show Key'}
                  style={{ fontSize: '0.78rem', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer' }}
                >
                  {showApiKey ? '🙈 Hide' : '👁️ Show'}
                </button>
                <button
                  type="button"
                  className="btn-api-action paste"
                  onClick={async () => {
                    const pasted = await readClipboardTextSafe();
                    if (pasted) {
                      updateSetting('openrouterApiKey', pasted);
                      setDebugMsg('OpenRouter API Key pasted!');
                    } else {
                      setDebugMsg('Clipboard empty — copy your key first or long-press the field to Paste.');
                    }
                  }}
                  title="Paste API Key from Clipboard"
                >
                  📋 Paste
                </button>
                {readerSettings.openrouterApiKey && (
                  <button
                    type="button"
                    className="btn-api-action clear"
                    onClick={() => updateSetting('openrouterApiKey', '')}
                    title="Clear API Key"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
            <input
              type={showApiKey ? 'text' : 'password'}
              inputMode="none"
              value={readerSettings.openrouterApiKey || ''}
              onChange={(e) => updateSetting('openrouterApiKey', e.target.value.trim())}
              onPaste={(e) => {
                const pasted = e.clipboardData?.getData('text')?.trim();
                if (pasted) {
                  e.preventDefault();
                  updateSetting('openrouterApiKey', pasted);
                  setDebugMsg('OpenRouter API Key pasted!');
                }
              }}
              className="settings-api-input"
              placeholder="Tap Paste (or long-press here) to insert sk-or-v1-..."
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck="false"
            />
          </div>

          {/* AI Translation Model Selector */}
          <div className="settings-section">
            <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <div className="settings-label">
                <h4 style={{ margin: 0 }}>AI Machine Translation Model</h4>
                <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                  OpenRouter model for swipe-left sentence translations
                </p>
              </div>
            </div>
            <select
              value={readerSettings.translationModel || 'google/gemini-2.5-flash-lite'}
              onChange={(e) => {
                updateSetting('translationModel', e.target.value);
                updateSetting('aiModelUserSet', true);
              }}
              style={{
                width: '100%',
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid var(--glass-border)',
                background: 'var(--bg-glass-input)',
                color: 'var(--text-primary)',
                fontSize: '0.85rem',
                outline: 'none',
                fontWeight: '500',
              }}
            >
              {TRANSLATION_MODELS.map((m) => (
                <option key={m.id} value={m.id} style={{ background: '#1e1e2e', color: '#ffffff' }}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          {/* Chinese Character Variant Selector (Chinese books only) */}
          {isChineseBook && (
            <div className="settings-section">
              <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <div className="settings-label">
                  <h4 style={{ margin: 0 }}>Chinese Character Variant</h4>
                  <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                    Convert text on-the-fly between Simplified &amp; Traditional Chinese
                  </p>
                </div>
              </div>
              <select
                value={readerSettings.chineseVariant || 'original'}
                onChange={(e) => updateSetting('chineseVariant', e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--glass-border)',
                  background: 'var(--bg-glass-input)',
                  color: 'var(--text-primary)',
                  fontSize: '0.85rem',
                  outline: 'none',
                  fontWeight: '500',
                }}
              >
                <option value="original" style={{ background: '#1e1e2e', color: '#ffffff' }}>Original (As in EPUB)</option>
                <option value="s2t" style={{ background: '#1e1e2e', color: '#ffffff' }}>Simplified ➔ Traditional (简体 ➔ 繁體 s2t)</option>
                <option value="t2s" style={{ background: '#1e1e2e', color: '#ffffff' }}>Traditional ➔ Simplified (繁體 ➔ 简体 t2s)</option>
              </select>
            </div>
          )}

          {/* Translation Window Defaults & Swipe Order */}
          <div className="settings-section">
            <div className="settings-label">
              <h4 style={{ margin: 0 }}>Translation Pop-Up Order &amp; Default</h4>
              <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                Reorder Left / Center / Right swipe panels and choose which opens first
              </p>
            </div>
            <div className="swipe-order-list">
              {normalizeSlideOrder(readerSettings.transSlideOrder, DEFAULT_TRANS_SLIDES).map((slideId, idx, arr) => {
                const posLabel = idx === 0 ? 'Left' : (idx === 1 ? 'Center' : 'Right');
                const isDef = (readerSettings.transDefaultSlide || 'human') === slideId;
                const moveSlide = (delta) => {
                  const next = [...arr];
                  const swapIdx = idx + delta;
                  if (swapIdx < 0 || swapIdx >= next.length) return;
                  [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
                  updateSetting('transSlideOrder', next);
                };
                return (
                  <div key={slideId} className={`swipe-order-row ${isDef ? 'is-default' : ''}`}>
                    <div className="swipe-order-left">
                      <span className="swipe-order-pos">{posLabel}</span>
                      <span className="swipe-order-name">
                        {({ original: tr('reader.slide_original'), machine: tr('reader.slide_ai') })[slideId] || TRANS_SLIDE_LABELS[slideId] || slideId}
                      </span>
                    </div>
                    <div className="swipe-order-actions">
                      <button type="button" className="swipe-move-btn" disabled={idx === 0} onClick={() => moveSlide(-1)} title="Move earlier">↑</button>
                      <button type="button" className="swipe-move-btn" disabled={idx === arr.length - 1} onClick={() => moveSlide(1)} title="Move later">↓</button>
                      <button
                        type="button"
                        className={`swipe-default-btn ${isDef ? 'active' : ''}`}
                        onClick={() => updateSetting('transDefaultSlide', slideId)}
                      >
                        {isDef ? tr('reader.default_badge') : tr('reader.set_default')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Word Analysis Curtain Defaults & Swipe Order */}
          <div className="settings-section">
            <div className="settings-label">
              <h4 style={{ margin: 0 }}>Word Analysis Tabs &amp; Default</h4>
              <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                {tr('reader.settings_wa_desc')}
              </p>
            </div>
            <div className="swipe-order-list">
              {normalizeSlideOrder(readerSettings.dictSlideOrder, DEFAULT_DICT_SLIDES).map((slideId, idx, arr) => {
                const posLabel = idx === Math.floor(arr.length / 2) ? `#${idx + 1} · Center` : `Tab ${idx + 1}`;
                const isDef = (readerSettings.dictDefaultSlide || 'localdict') === slideId;
                const moveSlide = (delta) => {
                  const next = [...arr];
                  const swapIdx = idx + delta;
                  if (swapIdx < 0 || swapIdx >= next.length) return;
                  [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
                  updateSetting('dictSlideOrder', next);
                  updateSetting('dictSlideOrderUserSet', true);
                };
                return (
                  <div key={slideId} className={`swipe-order-row ${isDef ? 'is-default' : ''}`}>
                    <div className="swipe-order-left">
                      <span className="swipe-order-pos">{posLabel}</span>
                      <span className="swipe-order-name">
                        {({ localdict: tr('reader.slide_dict'), dict: tr('reader.slide_examples'), concordance: tr('reader.slide_concord'), explain: tr('reader.slide_explain'), inflect: tr('reader.slide_inflect') })[slideId] || DICT_SLIDE_LABELS[slideId] || slideId}
                      </span>
                    </div>
                    <div className="swipe-order-actions">
                      <button type="button" className="swipe-move-btn" disabled={idx === 0} onClick={() => moveSlide(-1)} title="Move earlier">↑</button>
                      <button type="button" className="swipe-move-btn" disabled={idx === arr.length - 1} onClick={() => moveSlide(1)} title="Move later">↓</button>
                      <button
                        type="button"
                        className={`swipe-default-btn ${isDef ? 'active' : ''}`}
                        onClick={() => {
                          updateSetting('dictDefaultSlide', slideId);
                          updateSetting('dictSlideOrderUserSet', true);
                        }}
                      >
                        {isDef ? tr('reader.default_badge') : tr('reader.set_default')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* RTL Indicator Badge */}
          {isRtl && (
            <div className="settings-section" style={{ backgroundColor: 'rgba(0, 242, 254, 0.08)', border: '1px solid rgba(0, 242, 254, 0.25)', borderRadius: '8px', padding: '10px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#B44B2A', fontWeight: 'bold', fontSize: '13px' }}>
                <span>↔️ Right-to-Left (RTL) Mode Active</span>
              </div>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                Page turn controls, arrow keys, and tap navigation are mirrored for RTL layout.
              </p>
            </div>
          )}

          {/* E-Ink Device Mode (Android Universal App) */}
          {IS_NATIVE_APP && (
            <div className="settings-section">
              <div className="settings-label">
                <h4 style={{ margin: 0 }}>E-Ink Device Mode</h4>
                <p style={{ fontSize: '0.72rem', opacity: 0.7, margin: '2px 0 0 0' }}>
                  Auto-detected: {detectNativeEinkHardware() ? 'E-Ink Device' : 'Standard Android'}
                </p>
              </div>
              <div className="mode-picker" style={{ marginTop: '8px' }}>
                {[
                  { name: 'Auto', value: 'auto' },
                  { name: 'On', value: 'on' },
                  { name: 'Off', value: 'off' },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`mode-btn ${einkModePref === opt.value ? 'active' : ''}`}
                    onClick={() => {
                      const nextPref = setEinkModePreference(opt.value);
                      setEinkModePref(nextPref);
                      const nowEink = nextPref === 'on' ? true : (nextPref === 'off' ? false : detectNativeEinkHardware());
                      setReaderSettings((prev) =>
                        prev.readingModeUserSet
                          ? prev
                          : { ...prev, readingMode: nowEink ? 'paginated' : 'scrolled' }
                      );
                    }}
                  >
                    {opt.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Reading Mode */}
          <div className="settings-section">
            <h4>{tr('reader.nav_mode')}</h4>
            <div className="mode-picker">
              {[
                { name: tr('reader.continuous'), value: 'scrolled' },
                { name: tr('reader.page_turn'), value: 'paginated' },
              ].map((m) => (
                <button
                  key={m.value}
                  className={`mode-btn ${readerSettings.readingMode === m.value ? 'active' : ''}`}
                  onClick={() => setReaderSettings((prev) => ({ ...prev, readingMode: m.value, readingModeUserSet: true }))}
                >
                  {m.name}
                </button>
              ))}
            </div>
          </div>

          {/* Audiobook Integration Section */}
          <div className="settings-section">
            <div className="settings-label">
              <h4 style={{ margin: 0 }}>{tr('reader.human_audiobook')}</h4>
              <p style={{ fontSize: '0.72rem', opacity: 0.75, margin: '2px 0 0 0' }}>
                {hasAudiobook
                  ? 'Synced audiobook is attached to this book and saved offline for playback & .be export.'
                  : 'Attach DRM-free audiobook files (.mp3, .m4b, .m4a) to sync human narration sentence-by-sentence.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAudiobookModal}
              style={{
                marginTop: '8px',
                width: '100%',
                padding: '10px 14px',
                borderRadius: '10px',
                border: '1px solid rgba(16, 185, 129, 0.45)',
                background: 'rgba(16, 185, 129, 0.14)',
                color: 'inherit',
                fontSize: '0.86rem',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              🎧 {hasAudiobook ? tr('reader.replace_audiobook_files') : tr('reader.add_audiobook_files')}
            </button>
          </div>

          {/* Saved Audio Storage Section */}
          <div className="settings-section">
            <div className="settings-label">
              <h4 style={{ margin: 0 }}>{tr('reader.saved_audio')}</h4>
              <p style={{ fontSize: '0.72rem', opacity: 0.75, margin: '2px 0 0 0' }}>
                Paid TTS narration &amp; synced audiobooks are preserved offline for free replay and portable Library Export.
              </p>
            </div>
            <div
              style={{
                marginTop: '8px',
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid var(--glass-border)',
                background: 'var(--bg-glass-input)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                fontSize: '0.8rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ opacity: 0.8 }}>{tr('reader.storage_location')}</span>
                <strong>
                  {localAudioFolder.isNative
                    ? 'Device Files'
                    : localAudioFolder.connected
                      ? `Folder: ${localAudioFolder.folderName}`
                      : localAudioFolder.needsReconnect
                        ? `Reconnect: ${localAudioFolder.folderName}`
                        : 'Browser Storage'}
                </strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ opacity: 0.8 }}>{tr('reader.this_book')}</span>
                <strong>
                  {audioCacheStats.bookClips} {audioCacheStats.bookClips === 1 ? 'sentence' : 'sentences'} ({formatAudioBytes(audioCacheStats.bookBytes)})
                </strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ opacity: 0.8 }}>{tr('reader.all_books_total')}</span>
                <strong>
                  {audioCacheStats.totalClips} {audioCacheStats.totalClips === 1 ? 'sentence' : 'sentences'} ({formatAudioBytes(audioCacheStats.totalBytes)})
                </strong>
              </div>
              {localAudioFolder.supported && (
                <button
                  type="button"
                  disabled={isConnectingFolder}
                  onClick={async () => {
                    setIsConnectingFolder(true);
                    try {
                      await connectLocalAudioFolder({ pickNew: localAudioFolder.connected });
                      await refreshLocalFolderStatus();
                    } catch (_) {} finally {
                      setIsConnectingFolder(false);
                    }
                  }}
                  style={{
                    marginTop: '4px',
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: '1px solid rgba(56, 189, 248, 0.45)',
                    background: 'rgba(56, 189, 248, 0.14)',
                    color: 'inherit',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: isConnectingFolder ? 'wait' : 'pointer',
                  }}
                >
                  📁 {isConnectingFolder
                    ? 'Connecting...'
                    : localAudioFolder.connected
                      ? `Change Local Folder (${localAudioFolder.folderName})`
                      : localAudioFolder.needsReconnect
                        ? `Reconnect Folder (${localAudioFolder.folderName})`
                        : 'Connect Local Storage Folder'}
                </button>
              )}
            </div>
          </div>

          {/* Layout Controls */}
          <div className="settings-section grid">
            <div className="layout-control">
              <h4>{tr('reader.margins')}</h4>
              <div className="control-group">
                <button onClick={() => updateSetting('margin', Math.max(0, Number(readerSettings.margin) - 5))}>-</button>
                <span>{readerSettings.margin}px</span>
                <button onClick={() => updateSetting('margin', Math.min(200, Number(readerSettings.margin) + 5))}>+</button>
              </div>
            </div>
            <div className="layout-control">
              <h4>{tr('reader.para_spacing')}</h4>
              <div className="control-group">
                <button onClick={() => updateSetting('paragraphSpacing', Number(Math.max(0, parseFloat(readerSettings.paragraphSpacing) - 0.2).toFixed(1)))}>-</button>
                <span>{readerSettings.paragraphSpacing}</span>
                <button onClick={() => updateSetting('paragraphSpacing', Number(Math.min(5, parseFloat(readerSettings.paragraphSpacing) + 0.2).toFixed(1)))}>+</button>
              </div>
            </div>
            <div className="layout-control">
              <h4>{tr('reader.line_spacing')}</h4>
              <div className="control-group">
                <button onClick={() => updateSetting('lineHeight', Number(Math.max(1, parseFloat(readerSettings.lineHeight) - 0.1).toFixed(1)))}>-</button>
                <span>{readerSettings.lineHeight}</span>
                <button onClick={() => updateSetting('lineHeight', Number(Math.min(3, parseFloat(readerSettings.lineHeight) + 0.1).toFixed(1)))}>+</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
