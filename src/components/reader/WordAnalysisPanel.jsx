import React, { useEffect, useRef } from 'react';
import {
  DEFAULT_DICT_SLIDES,
  DICT_SLIDE_LABELS,
  DICT_TAB_SHORT_LABELS,
  normalizeSlideOrder,
} from '../../reader/constants';
import { getLangName } from '../../reader/languageUtils';
import { formatPairLabel } from '../../services/OfflineDictionaryService';
import { hasAiAccess } from '../../services/AiCreditService';
import { isEinkActive } from '../../services/deviceDetection';
import { requestEinkRepaint } from '../../services/PlatformBridge';

function createTabRenderers({
  dictionaryData,
  bookLanguage,
  targetLanguage,
  dictPanelMode,
  dictFollowUps,
  isDictLoading,
  activeByokKey,
  concordanceIsReversed,
  activeLemma,
  concordanceOverride,
  selectedWordId,
  setConcordanceOverride,
  concordanceRows,
  mappedTargetWords,
  handleConcordanceClick,
  resetDictionaryToPlaceholder,
  handleExamplesFetch,
  handleFullExplanationFetch,
  handleInflectionsFetch,
  translationStats,
  activeTranslationFilter,
  handleTranslationFilterClick,
  availableInflections,
  activeInflectionFilter,
  handleInflectionFilterClick,
  displayedExamples,
  speakWord,
  selectDictTab,
  setDictManagerReason,
  setIsDictManagerOpen,
  tr,
}) {
  const renderDictFollowUpThread = (panelKey) => {
    const thread = dictFollowUps[panelKey] || [];
    if (thread.length === 0) return null;
    return (
      <div className="dict-followup-thread">
        {thread.map((item) => (
          <div key={item.id} className="dict-followup-item">
            <div className="dict-followup-q">{item.question}</div>
            <div className="dict-followup-a">
              {item.loading ? (
                <span>Thinking...</span>
              ) : (
                <div dangerouslySetInnerHTML={{ __html: item.answer }} />
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderOfflineDictView = () => {
    const offline = dictionaryData?.offlineDict;
    const srcL = (dictionaryData?.from || bookLanguage || 'de').toLowerCase();
    const tgtL = (dictionaryData?.to || targetLanguage || 'en').toLowerCase();
    const pairLabel = formatPairLabel(srcL, tgtL);

    if (offline?.loading) {
      return <div className="dict-loader">{tr('reader.wa_searching_dict')}</div>;
    }

    if (!offline || !offline.installed) {
      return (
        <div className="offline-dict-empty">
          <div className="offline-dict-empty-icon">📖</div>
          <h4>{tr('reader.wa_no_dict_title', { pair: pairLabel })}</h4>
          <p>{tr('reader.wa_no_dict_desc', { pair: pairLabel })}</p>
          <div className="offline-dict-empty-actions">
            <button
              type="button"
              className="offline-dict-primary-btn"
              onClick={() => {
                setDictManagerReason(null);
                setIsDictManagerOpen(true);
              }}
            >
              {tr('reader.wa_download_dict')}
            </button>
            <button
              type="button"
              className="offline-dict-secondary-btn"
              onClick={() => selectDictTab('explain')}
            >
              {tr('reader.wa_open_ai')}
            </button>
          </div>
        </div>
      );
    }

    if (!offline.found || !Array.isArray(offline.entries) || offline.entries.length === 0) {
      return (
        <div className="offline-dict-empty">
          <div className="offline-dict-headword-row" style={{ justifyContent: 'center', marginBottom: '8px' }}>
            <span className="source-word">{dictionaryData.word}</span>
            <button className="speak-btn" onClick={() => speakWord(dictionaryData.word, dictionaryData.from)}>🔊</button>
          </div>
          <p>
            {tr('reader.wa_not_found_in')} <strong>{offline.dict?.name || tr('reader.wa_your_offline_dict')}</strong>.
          </p>
          <div className="offline-dict-empty-actions">
            <button type="button" className="offline-dict-primary-btn" onClick={() => selectDictTab('explain')}>
              {tr('reader.wa_ask_ai')}
            </button>
            <button type="button" className="offline-dict-secondary-btn" onClick={() => selectDictTab('dict')}>
              {tr('reader.wa_check_examples')}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="offline-dict-content">
        {offline.entries.map((entry, entryIdx) => (
          <div key={`${entry.headword}-${entryIdx}`} className="offline-dict-entry">
            <div className="offline-dict-headword-row">
              <span className="source-word">{entry.headword}</span>
              <button className="speak-btn" onClick={() => speakWord(entry.headword, dictionaryData.from)}>🔊</button>
              {entry.ipa && <span className="offline-dict-ipa">/{entry.ipa.replace(/^\/|\/$/g, '')}/</span>}
              {entry.matchedViaInflection && (
                <span className="offline-dict-inflection-tag">{tr('reader.wa_form_of')} {entry.headword}</span>
              )}
            </div>
            <div className="offline-dict-senses">
              {(entry.senses || []).map((sense, sIdx) => {
                const pos = Array.isArray(sense) ? sense[0] : (sense.pos || '');
                const glosses = Array.isArray(sense) ? (sense[1] || []) : (sense.glosses || []);
                return (
                  <div key={sIdx} className="offline-dict-pos-group">
                    {pos && <span className="offline-dict-pos-badge">{pos}</span>}
                    <ol className="offline-dict-gloss-list">
                      {glosses.map((g, gIdx) => (
                        <li key={gIdx}>{g}</li>
                      ))}
                    </ol>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        <div className="offline-dict-source-footer">
          <span>{offline.dict?.name} · {tr('reader.wa_offline')}</span>
          <button
            type="button"
            className="offline-dict-change-link"
            onClick={() => {
              setDictManagerReason(null);
              setIsDictManagerOpen(true);
            }}
          >
            {tr('reader.wa_manage')}
          </button>
        </div>
        {renderDictFollowUpThread('localdict')}
      </div>
    );
  };

  const renderConcordanceView = (closeOnSelect = false) => (
    <div className="concordance-pane" style={{ height: '100%', overflowY: 'auto', padding: '10px 15px' }}>
      <div className="concordance-view">
        <div className="concordance-header" style={{ marginBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <h4 style={{ margin: '0 0 4px 0' }}>
              {concordanceIsReversed ? `${tr('reader.wa_reverse_concord')} ` : `${tr('reader.wa_lemma_context')} `}
              <code className="lemma-tag">{activeLemma || dictionaryData.word}</code>
            </h4>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span
                style={{
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  padding: '2px 7px',
                  borderRadius: '999px',
                  background: concordanceIsReversed ? 'rgba(139, 92, 246, 0.14)' : 'rgba(59, 130, 246, 0.12)',
                  color: concordanceIsReversed ? '#7c3aed' : 'var(--color-primary)',
                  border: `1px solid ${concordanceIsReversed ? 'rgba(139, 92, 246, 0.3)' : 'rgba(180, 75, 42, 0.22)'}`,
                }}
              >
                {concordanceIsReversed
                  ? `${targetLanguage.toUpperCase()} → ${bookLanguage.toUpperCase()}`
                  : `${bookLanguage.toUpperCase()} → ${targetLanguage.toUpperCase()}`}
              </span>
              {concordanceOverride && selectedWordId && (
                <button
                  type="button"
                  onClick={() => setConcordanceOverride(null)}
                  title="Return to currently selected word in book"
                  style={{
                    fontSize: '0.68rem',
                    fontWeight: 600,
                    padding: '2px 7px',
                    borderRadius: '6px',
                    background: 'transparent',
                    color: 'inherit',
                    border: '1px solid var(--glass-border)',
                    cursor: 'pointer',
                    opacity: 0.85,
                  }}
                >
                  {tr('reader.wa_reset')}
                </button>
              )}
            </div>
          </div>
          <span className="concordance-count" style={{ fontSize: '0.78rem', opacity: 0.7 }}>
            {tr('reader.wa_occurrences_found', { count: concordanceRows.length })}
          </span>
          {mappedTargetWords.length > 0 && (
            <div className="mapped-translations-list" style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
              <span style={{ fontSize: '0.72rem', opacity: 0.7, fontWeight: 'bold' }}>
                {concordanceIsReversed ? tr('reader.wa_source_words') : tr('reader.wa_translations')}
              </span>
              {mappedTargetWords.map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="translation-pill"
                  onClick={() => {
                    const tokens = String(item.word || '').trim().split(/\s+/).filter(Boolean);
                    const LEADING_STOPWORDS = new Set([
                      'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'for', 'by', 'with', 'from',
                      'and', 'or', 'but', 'my', 'your', 'his', 'her', 'its', 'our', 'their',
                      'this', 'that', 'these', 'those', 'is', 'are', 'was', 'were', 'be',
                    ]);
                    const targetToken =
                      (tokens.length > 1
                        ? tokens.find((t) => !LEADING_STOPWORDS.has(t.toLowerCase()))
                        : null) ||
                      tokens[0] ||
                      item.word;
                    setConcordanceOverride({
                      lemma: targetToken.toLowerCase(),
                      isSource: concordanceIsReversed,
                      displayWord: targetToken,
                    });
                  }}
                  style={{
                    fontSize: '0.68rem',
                    padding: '3px 9px',
                    borderRadius: '12px',
                    background: concordanceIsReversed ? 'rgba(139, 92, 246, 0.1)' : 'rgba(59, 130, 246, 0.08)',
                    border: `1px solid ${concordanceIsReversed ? 'rgba(139, 92, 246, 0.25)' : 'rgba(59, 130, 246, 0.2)'}`,
                    color: concordanceIsReversed ? '#7c3aed' : 'var(--color-primary)',
                    fontWeight: '600',
                    cursor: 'pointer',
                  }}
                  title={
                    concordanceIsReversed
                      ? `${item.count} occurrences — click to inspect this source word`
                      : `${item.count} occurrences — click to reverse concordance for "${item.word}"`
                  }
                >
                  {item.word} <span style={{ opacity: 0.65, fontSize: '0.62rem', fontWeight: 'normal' }}>({item.count})</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="concordance-list-scroll">
          {concordanceRows.length === 0 ? (
            <div className="concordance-empty" style={{ textAlign: 'center', padding: '30px 15px', color: 'var(--text-muted)' }}>
              {tr('reader.wa_concord_empty')}
            </div>
          ) : (
            concordanceRows.map((row, idx) => {
              const isRowSource = row.id.startsWith('s_');
              return (
                <div
                  key={idx}
                  className={`concordance-row ${row.isActive ? 'active' : ''}`}
                  onClick={() => {
                    handleConcordanceClick(row.id);
                    if (closeOnSelect) resetDictionaryToPlaceholder();
                  }}
                  title="Click to jump to this word in the reader"
                  style={{ padding: '10px', marginBottom: '8px', borderRadius: '8px', border: '1px solid var(--glass-border)', background: 'rgba(0,0,0,0.02)' }}
                >
                  <span className="chapter-badge" style={{ float: 'right', fontSize: '0.65rem', padding: '2px 6px', borderRadius: '4px', backgroundColor: 'rgba(0,0,0,0.15)', border: '1px solid var(--glass-border)', opacity: 0.8, color: 'var(--color-primary)', fontWeight: 'bold' }}>
                    Ch. {row.chapterIndex + 1}
                  </span>
                  <div className="concordance-context source-context">
                    <span className="lang-label" style={{ fontWeight: 'bold', marginRight: '6px', fontSize: '0.75rem', opacity: 0.7 }}>
                      {isRowSource ? bookLanguage.toUpperCase() : targetLanguage.toUpperCase()}:
                    </span>
                    ... {row.before} <span className="concordance-mark">{row.word}</span> {row.after} ...
                  </div>
                  {row.targetWord && (
                    <div className="concordance-context target-context" style={{ marginTop: '6px', borderTop: '1px dashed var(--glass-border)', paddingTop: '6px', opacity: 0.85 }}>
                      <span className="lang-label" style={{ fontWeight: 'bold', marginRight: '6px', fontSize: '0.75rem', color: 'var(--color-primary)' }}>
                        {isRowSource ? targetLanguage.toUpperCase() : bookLanguage.toUpperCase()}:
                      </span>
                      ... {row.targetBefore} <span className="concordance-mark target-mark" style={{ backgroundColor: 'rgba(180, 75, 42, 0.14)', borderColor: 'rgba(59, 130, 246, 0.3)' }}>{row.targetWord}</span> {row.targetAfter} ...
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
        {renderDictFollowUpThread('concordance')}
      </div>
    </div>
  );

  const renderExamplesView = () => {
    if (isDictLoading || dictionaryData.isExamplesLoading) {
      return <div className="dict-loader">{tr('reader.wa_loading_examples')}</div>;
    }
    if (!dictionaryData.examplesLoaded && (!dictionaryData.examples || dictionaryData.examples.length === 0)) {
      return (
        <div className="dict-loader" onClick={() => handleExamplesFetch()} style={{ cursor: 'pointer', padding: '24px' }}>
          {tr('reader.wa_tap_examples')}
        </div>
      );
    }
    if (dictionaryData.error) {
      return (
        <div className="dict-error" style={{ padding: '24px', textAlign: 'center' }}>
          <div style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '8px' }}>{dictionaryData.error}</div>
          <div style={{ fontSize: '0.85rem', opacity: 0.8, marginBottom: '16px' }}>
            {tr('reader.wa_no_examples_for', { word: dictionaryData.word })}
          </div>
          <button
            className="btn"
            onClick={() => selectDictTab('explain')}
            style={{ background: 'var(--color-primary, #3b82f6)', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}
          >
            {tr('reader.wa_open_ai')}
          </button>
        </div>
      );
    }
    return (
      <div className="dict-scroll-area">
        <div className="dict-section">
          <div className="definition-line">
            <span className="source-word">{dictionaryData.word}</span>
            <button className="speak-btn" onClick={() => speakWord(dictionaryData.word, dictionaryData.from)}>
              🔊
            </button>
            <span className="gloss-arrow">&rarr;</span>
            <span className="main-translation">{translationStats.mostFrequent || dictionaryData.definition}</span>
          </div>
          {dictionaryData.alternatives && dictionaryData.alternatives.length > 0 && (
            <div className="alternatives">
              <span>{dictionaryData.alternatives.join(', ')}</span>
            </div>
          )}
          {translationStats.list.length > 0 && (
            <div className="translation-filter-bar">
              <span className="filter-label">{tr('reader.wa_translations')}</span>
              <button
                className={`translation-pill ${activeTranslationFilter === 'All' ? 'active' : ''}`}
                onClick={() => handleTranslationFilterClick('All')}
              >
                {tr('reader.wa_all')}
              </button>
              {translationStats.list.map(([trWord, count]) => (
                <button
                  key={trWord}
                  className={`translation-pill ${activeTranslationFilter === trWord ? 'active' : ''}`}
                  onClick={() => handleTranslationFilterClick(trWord)}
                >
                  {trWord} ({count})
                </button>
              ))}
            </div>
          )}
          {availableInflections.length > 0 && (
            <div className="inflection-filter-bar">
              <span className="filter-label">{tr('reader.wa_inflections')}</span>
              <button
                className={`inflection-pill ${activeInflectionFilter === 'All' ? 'active' : ''}`}
                onClick={() => handleInflectionFilterClick('All')}
              >
                {tr('reader.wa_all')}
              </button>
              {availableInflections.map((inf) => (
                <button
                  key={inf}
                  className={`inflection-pill ${activeInflectionFilter === inf ? 'active' : ''}`}
                  onClick={() => handleInflectionFilterClick(inf)}
                >
                  {inf}
                </button>
              ))}
            </div>
          )}
        </div>

        {displayedExamples && displayedExamples.length > 0 && (
          <div className="dict-section examples-section">
            <h4>{tr('reader.wa_example_sentences', { count: displayedExamples.length })}</h4>
            {displayedExamples.map((ex, i) => (
              <div key={i} className="example-pair">
                <p className="ex-src" dangerouslySetInnerHTML={{ __html: ex.source }}></p>
                <p className="ex-trg" dangerouslySetInnerHTML={{ __html: ex.target }}></p>
              </div>
            ))}
          </div>
        )}
        {renderDictFollowUpThread('dict')}
      </div>
    );
  };

  const renderComparisonBlocks = (comparisons, isAppending, appendingModelLabel, contentClassName) => (
    <>
      {Array.isArray(comparisons) && comparisons.map((cmp, idx) => (
        <div
          key={`cmp-${idx}-${cmp.modelLabel || ''}`}
          className="ai-model-comparison-block"
          style={{
            marginTop: '14px',
            paddingTop: '12px',
            borderTop: '1.5px dashed rgba(128, 128, 128, 0.35)',
          }}
        >
          <div
            style={{
              display: 'inline-block',
              fontSize: '0.72rem',
              fontWeight: 700,
              letterSpacing: '0.03em',
              textTransform: 'uppercase',
              padding: '2px 8px',
              borderRadius: '999px',
              background: 'rgba(180, 75, 42, 0.12)',
              color: '#B44B2A',
              marginBottom: '8px',
            }}
          >
            {cmp.modelLabel}
          </div>
          <div className={contentClassName} dangerouslySetInnerHTML={{ __html: cmp.html }}></div>
        </div>
      ))}
      {isAppending && (
        <div
          className="dict-loader"
          style={{
            marginTop: '12px',
            paddingTop: '10px',
            borderTop: '1.5px dashed rgba(128, 128, 128, 0.35)',
          }}
        >
          {appendingModelLabel ? `Generating with ${appendingModelLabel}...` : tr('reader.wa_loading_context')}
        </div>
      )}
    </>
  );

  const renderAiContextView = () => (
    <>
      {dictionaryData.isFullExplanationLoading ? (
        <div className="dict-loader">{tr('reader.wa_loading_context')}</div>
      ) : dictionaryData.fullExplanation ? (
        <>
          <div className="llm-explanation-content" dangerouslySetInnerHTML={{ __html: dictionaryData.fullExplanation }}></div>
          {renderComparisonBlocks(
            dictionaryData.fullExplanationComparisons,
            dictionaryData.isFullExplanationAppending,
            dictionaryData.fullExplanationAppendingModel,
            'llm-explanation-content'
          )}
        </>
      ) : (
        <div className="dict-loader" onClick={() => handleFullExplanationFetch()} style={{ cursor: 'pointer', padding: '20px' }}>
          {hasAiAccess(activeByokKey) ? (
            <>
              {tr('reader.wa_load_context')}<br />
              <span style={{ fontSize: '0.82rem', opacity: 0.85, textDecoration: 'underline' }}>{tr('reader.wa_uses_credit')}</span>
            </>
          ) : (
            <>
              {tr('reader.wa_signin_context')}<br />
              <span style={{ fontSize: '0.82rem', opacity: 0.85, textDecoration: 'underline' }}>{tr('reader.wa_includes_free')}</span>
            </>
          )}
        </div>
      )}
      {renderDictFollowUpThread('explain')}
    </>
  );

  const renderInflectionsView = () => (
    <>
      {dictionaryData.isInflectionsLoading ? (
        <div className="dict-loader">{tr('reader.wa_compiling_inflect')}</div>
      ) : dictionaryData.inflections ? (
        <>
          <div className="inflections-table-wrapper" dangerouslySetInnerHTML={{ __html: dictionaryData.inflections }}></div>
          {renderComparisonBlocks(
            dictionaryData.inflectionsComparisons,
            dictionaryData.isInflectionsAppending,
            dictionaryData.inflectionsAppendingModel,
            'inflections-table-wrapper'
          )}
        </>
      ) : (
        <div className="dict-loader" onClick={() => handleInflectionsFetch()} style={{ cursor: 'pointer', padding: '20px' }}>
          {hasAiAccess(activeByokKey) ? (
            <>
              {tr('reader.wa_load_inflect')}<br />
              <span style={{ fontSize: '0.82rem', opacity: 0.85, textDecoration: 'underline' }}>{tr('reader.wa_uses_credit')}</span>
            </>
          ) : (
            <>
              {tr('reader.wa_signin_inflect')}<br />
              <span style={{ fontSize: '0.82rem', opacity: 0.85, textDecoration: 'underline' }}>{tr('reader.wa_includes_free')}</span>
            </>
          )}
        </div>
      )}
      {renderDictFollowUpThread('inflect')}
    </>
  );

  return {
    renderOfflineDictView,
    renderConcordanceView,
    renderExamplesView,
    renderAiContextView,
    renderInflectionsView,
  };
}

/**
 * Desktop Permanent Right Split-Pane Sidebar (PC only: Upper Dict/AI Context + Lower Examples/Concord./Inflect).
 */
export function DesktopWordAnalysisSidebar(props) {
  const {
    sidebarWidth,
    startSidebarResize,
    desktopTopTab,
    setDesktopTopTab,
    desktopLlmTab,
    setDesktopLlmTab,
    setDictPanelMode,
    dictionaryData,
    setDictManagerReason,
    setIsDictManagerOpen,
    setIsDictModelModalOpen,
    handleFullExplanationFetch,
    handleExamplesFetch,
    handleInflectionsFetch,
    dictFollowUpInput,
    setDictFollowUpInput,
    isDictFollowUpLoading,
    handleDictFollowUpSubmit,
    tr,
  } = props;

  const {
    renderOfflineDictView,
    renderConcordanceView,
    renderExamplesView,
    renderAiContextView,
    renderInflectionsView,
  } = createTabRenderers(props);

  return (
    <>
      <div className="desktop-sidebar-resizer" onMouseDown={startSidebarResize}></div>
      <div
        className="desktop-sidebar glass-panel desktop-sidebar-split"
        style={{
          width: `${sidebarWidth}px`,
          minWidth: `${sidebarWidth}px`,
          maxWidth: `${sidebarWidth}px`,
        }}
      >
        {/* Upper Pane: Dictionary + AI Context */}
        <div className="desktop-sidebar-pane desktop-split-pane desktop-top-pane">
          <div className="wa-tabs-bar desktop-pane-tabs-bar" role="tablist" aria-label="Dictionary and AI Context Tabs">
            <div className="wa-tab-group is-dict-tab">
              <button
                type="button"
                role="tab"
                aria-selected={desktopTopTab === 'localdict'}
                className={`wa-tab-btn ${desktopTopTab === 'localdict' ? 'active' : ''}`}
                onClick={() => setDesktopTopTab('localdict')}
              >
                {tr('reader.tab_dict')}
              </button>
              <button
                type="button"
                className="wa-dict-gear-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setDictManagerReason(null);
                  setIsDictManagerOpen(true);
                }}
                title="Download or Manage Offline Dictionaries"
                aria-label="Download or Manage Offline Dictionaries"
              >
                ⚙
              </button>
            </div>
            <div className="wa-tab-group">
              <button
                type="button"
                role="tab"
                data-wa-tab="explain"
                aria-selected={desktopTopTab === 'explain'}
                className={`wa-tab-btn ${desktopTopTab === 'explain' ? 'active' : ''}`}
                onClick={() => {
                  setDesktopTopTab('explain');
                  setDictPanelMode('explain');
                  handleFullExplanationFetch();
                }}
              >
                {tr('reader.tab_ai')}
              </button>
            </div>
          </div>

          <div className="pane-content-scroll">
            {dictionaryData.isPlaceholder ? (
              <div className="placeholder-pane-message">
                <span className="placeholder-icon">📖</span>
                <h4>{tr('reader.wa_placeholder_top_title')}</h4>
                <p>{tr('reader.wa_placeholder_top_desc')}</p>
                <button
                  type="button"
                  className="offline-dict-secondary-btn"
                  style={{ marginTop: '10px' }}
                  onClick={() => {
                    setDictManagerReason(null);
                    setIsDictManagerOpen(true);
                  }}
                >
                  {tr('reader.wa_manage_dicts')}
                </button>
              </div>
            ) : desktopTopTab === 'localdict' ? (
              renderOfflineDictView()
            ) : (
              <div style={{ padding: '12px 15px' }}>{renderAiContextView()}</div>
            )}
          </div>

          {!dictionaryData.isPlaceholder && (
            <form className="dict-followup-bar" onSubmit={handleDictFollowUpSubmit}>
              <button
                type="button"
                className="dict-model-gear-btn"
                onClick={() => setIsDictModelModalOpen(true)}
                title="AI Model & Reasoning Settings"
                aria-label="AI Model & Reasoning Settings"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="4" y1="6" x2="20" y2="6" />
                  <circle cx="9" cy="6" r="2.2" fill="currentColor" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <circle cx="15" cy="12" r="2.2" fill="currentColor" />
                  <line x1="4" y1="18" x2="20" y2="18" />
                  <circle cx="10" cy="18" r="2.2" fill="currentColor" />
                </svg>
              </button>
              <input
                type="text"
                className="dict-followup-input"
                value={dictFollowUpInput}
                onChange={(e) => setDictFollowUpInput(e.target.value)}
                placeholder={tr('reader.wa_ask_placeholder', { word: dictionaryData.word || tr('reader.wa_this_word') })}
                enterKeyHint="send"
                autoComplete="off"
                disabled={isDictFollowUpLoading}
              />
              <button
                type="submit"
                className="dict-followup-send"
                disabled={isDictFollowUpLoading || !dictFollowUpInput.trim()}
              >
                {isDictFollowUpLoading ? '...' : tr('reader.wa_ask_btn')}
              </button>
            </form>
          )}
        </div>

        {/* Lower Pane: Examples + Concordance + Inflections */}
        <div className="desktop-sidebar-pane desktop-split-pane desktop-bottom-pane">
          <div className="wa-tabs-bar desktop-pane-tabs-bar" role="tablist" aria-label="Examples, Concordance, and Inflections Tabs">
            <div className="wa-tab-group">
              <button
                type="button"
                role="tab"
                data-wa-tab="dict"
                aria-selected={desktopLlmTab === 'dict'}
                className={`wa-tab-btn ${desktopLlmTab === 'dict' ? 'active' : ''}`}
                onClick={() => {
                  setDesktopLlmTab('dict');
                  setDictPanelMode('dict');
                  handleExamplesFetch();
                }}
              >
                {tr('reader.tab_examples')}
              </button>
            </div>
            <div className="wa-tab-group">
              <button
                type="button"
                role="tab"
                aria-selected={desktopLlmTab === 'concordance'}
                className={`wa-tab-btn ${desktopLlmTab === 'concordance' ? 'active' : ''}`}
                onClick={() => {
                  setDesktopLlmTab('concordance');
                  setDictPanelMode('concordance');
                }}
              >
                {tr('reader.tab_concord')}
              </button>
            </div>
            <div className="wa-tab-group">
              <button
                type="button"
                role="tab"
                data-wa-tab="inflect"
                aria-selected={desktopLlmTab === 'inflect'}
                className={`wa-tab-btn ${desktopLlmTab === 'inflect' ? 'active' : ''}`}
                onClick={() => {
                  setDesktopLlmTab('inflect');
                  setDictPanelMode('inflect');
                  handleInflectionsFetch();
                }}
              >
                {tr('reader.tab_inflect')}
              </button>
            </div>
          </div>

          <div className="pane-content-scroll">
            {dictionaryData.isPlaceholder ? (
              <div className="placeholder-pane-message">
                <span className="placeholder-icon">🔍</span>
                <h4>{tr('reader.wa_placeholder_bot_title')}</h4>
                <p>{tr('reader.wa_placeholder_bot_desc')}</p>
              </div>
            ) : desktopLlmTab === 'dict' ? (
              <div style={{ padding: '10px 15px' }}>{renderExamplesView()}</div>
            ) : desktopLlmTab === 'inflect' ? (
              <div style={{ padding: '12px 15px' }}>{renderInflectionsView()}</div>
            ) : (
              renderConcordanceView(false)
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * Mobile & E-Ink Slide-Up Word Analysis Curtain (all 5 swipeable tabs + suggested prompts + follow-up bar).
 */
export function MobileWordAnalysisCurtain(props) {
  const {
    dictionaryData,
    readerSettings,
    bookLanguage,
    targetLanguage,
    dictPanelMode,
    animateDictSwipe,
    showMobileConcordance,
    resetDictionaryToPlaceholder,
    selectDictTab,
    setDictManagerReason,
    setIsDictManagerOpen,
    setIsDictModelModalOpen,
    handleDictSwipeStart,
    handleDictSwipeEnd,
    dictFollowUpInput,
    setDictFollowUpInput,
    isDictFollowUpLoading,
    handleDictFollowUpSubmit,
    tr,
  } = props;

  const panelRef = useRef(null);
  const einkMode = isEinkActive();
  const explanationComparisonCount = Array.isArray(dictionaryData?.fullExplanationComparisons)
    ? dictionaryData.fullExplanationComparisons.length
    : 0;
  const inflectionComparisonCount = Array.isArray(dictionaryData?.inflectionsComparisons)
    ? dictionaryData.inflectionsComparisons.length
    : 0;

  // On Android E-Ink devices, async LLM responses that update text inside a
  // GPU-transformed slider (.dict-panel-slider) can stall without triggering an
  // EPD framebuffer refresh until the user taps a button. Force a lightweight
  // compositor dirty + native WebView invalidate whenever async AI content lands.
  useEffect(() => {
    if (!einkMode || !dictionaryData || dictionaryData.isPlaceholder) return undefined;
    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    let timer = 0;
    raf1 = window.requestAnimationFrame(() => {
      if (cancelled) return;
      raf2 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        const panelEl = panelRef.current;
        if (panelEl) {
          panelEl.style.opacity = '0.999';
          void panelEl.offsetHeight;
          timer = window.setTimeout(() => {
            if (cancelled) return;
            if (panelRef.current) {
              panelRef.current.style.opacity = '';
              void panelRef.current.offsetHeight;
            }
            requestEinkRepaint();
          }, 32);
        } else {
          requestEinkRepaint();
        }
      });
    });
    return () => {
      cancelled = true;
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (timer) window.clearTimeout(timer);
      if (panelRef.current) panelRef.current.style.opacity = '';
    };
  }, [
    einkMode,
    dictionaryData?.isPlaceholder,
    dictionaryData?.word,
    dictionaryData?.fullExplanation,
    dictionaryData?.isFullExplanationLoading,
    explanationComparisonCount,
    dictionaryData?.inflections,
    dictionaryData?.isInflectionsLoading,
    inflectionComparisonCount,
    dictionaryData?.examplesLoaded,
    dictPanelMode,
    isDictFollowUpLoading,
  ]);

  if (!dictionaryData || dictionaryData.isPlaceholder) return null;

  const orderedDictSlides = normalizeSlideOrder(readerSettings.dictSlideOrder, DEFAULT_DICT_SLIDES);
  const {
    renderOfflineDictView,
    renderConcordanceView,
    renderExamplesView,
    renderAiContextView,
    renderInflectionsView,
  } = createTabRenderers(props);

  const localizedShort = {
    dict: tr('reader.tab_examples'),
    concordance: tr('reader.tab_concord'),
    localdict: tr('reader.tab_dict'),
    explain: tr('reader.tab_ai'),
    inflect: tr('reader.tab_inflect'),
  };

  const activeSlideIndex = Math.max(0, orderedDictSlides.indexOf(dictPanelMode));
  const slideCount = orderedDictSlides.length || 5;
  const slideWidthPct = 100 / slideCount;

  const renderDictSlide = (slideId) => {
    if (slideId === 'localdict') {
      return (
        <div key="localdict" className="dict-slide-view localdict" style={{ width: `${slideWidthPct}%`, flex: `0 0 ${slideWidthPct}%` }}>
          {renderOfflineDictView()}
        </div>
      );
    }
    if (slideId === 'concordance') {
      return (
        <div key="concordance" className="dict-slide-view concordance" style={{ width: `${slideWidthPct}%`, flex: `0 0 ${slideWidthPct}%` }}>
          {renderConcordanceView(true)}
        </div>
      );
    }
    if (slideId === 'explain') {
      return (
        <div key="explain" className="dict-slide-view explain" style={{ width: `${slideWidthPct}%`, flex: `0 0 ${slideWidthPct}%` }}>
          {renderAiContextView()}
        </div>
      );
    }
    if (slideId === 'inflect') {
      return (
        <div key="inflect" className="dict-slide-view inflect" style={{ width: `${slideWidthPct}%`, flex: `0 0 ${slideWidthPct}%` }}>
          {renderInflectionsView()}
        </div>
      );
    }
    return (
      <div key="dict" className="dict-slide-view dict" style={{ width: `${slideWidthPct}%`, flex: `0 0 ${slideWidthPct}%` }}>
        {renderExamplesView()}
      </div>
    );
  };

  return (
    <div ref={panelRef} className="dict-panel glass-panel">
      <div className="dict-top-bar">
        <button type="button" className="close-dict" onClick={resetDictionaryToPlaceholder} aria-label="Close">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        <span className="dict-mobile-word-title">{dictionaryData.word}</span>
        <span style={{ width: '34px', flexShrink: 0 }} aria-hidden="true"></span>
      </div>

      <div className="wa-tabs-bar" role="tablist" aria-label="Word Analysis Tabs">
        {orderedDictSlides.map((slideId) => {
          const isActive = dictPanelMode === slideId;
          const label = localizedShort[slideId] || DICT_TAB_SHORT_LABELS[slideId] || DICT_SLIDE_LABELS[slideId] || slideId;
          return (
            <div key={slideId} className={`wa-tab-group ${slideId === 'localdict' ? 'is-dict-tab' : ''}`}>
              <button
                type="button"
                role="tab"
                data-wa-tab={slideId}
                aria-selected={isActive}
                className={`wa-tab-btn ${isActive ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  selectDictTab(slideId);
                }}
                title={DICT_SLIDE_LABELS[slideId] || label}
              >
                {label}
              </button>
              {slideId === 'localdict' && (
                <button
                  type="button"
                  className="wa-dict-gear-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDictManagerReason(null);
                    setIsDictManagerOpen(true);
                  }}
                  title="Download or Manage Offline Dictionaries"
                  aria-label="Download or Manage Offline Dictionaries"
                >
                  ⚙
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div
        className="dict-content"
        onTouchStart={handleDictSwipeStart}
        onTouchEnd={handleDictSwipeEnd}
        onMouseDown={handleDictSwipeStart}
        onMouseUp={handleDictSwipeEnd}
      >
        <div
          className={`dict-panel-slider ${animateDictSwipe && !einkMode ? 'animate-swipe' : ''}`}
          style={{
            width: `${slideCount * 100}%`,
            transform: `translateX(-${activeSlideIndex * slideWidthPct}%)`,
          }}
        >
          {orderedDictSlides.map(renderDictSlide)}
        </div>
      </div>

      {!showMobileConcordance && (dictPanelMode === 'explain' || dictPanelMode === 'dict') && (
        <div className="dict-suggested-prompts">
          {dictPanelMode === 'explain' ? (
            <button
              type="button"
              className="dict-suggested-chip"
              disabled={isDictFollowUpLoading}
              onClick={() => {
                const srcL = getLangName(dictionaryData.from || bookLanguage);
                const trgL = getLangName(dictionaryData.to || targetLanguage);
                const detailedPrompt = `Provide a thorough morphological and etymological root analysis of the ${srcL} word "${dictionaryData.word}" (explained in ${trgL}). Break down its root, prefixes, suffixes, or compound components (with the meaning of each part), explain how those parts combine to produce its meaning in this sentence, and list 5-6 closely related words from the same root or word family with their ${trgL} translations and brief usage notes.`;
                handleDictFollowUpSubmit(null, 'Root analysis with other related words', detailedPrompt);
              }}
            >
              Root analysis &amp; related words
            </button>
          ) : (
            <button
              type="button"
              className="dict-suggested-chip"
              disabled={isDictFollowUpLoading}
              onClick={() => {
                const srcL = getLangName(dictionaryData.from || bookLanguage);
                const trgL = getLangName(dictionaryData.to || targetLanguage);
                const detailedPrompt = `Give 5 more fresh, natural example sentences in ${srcL} using the word "${dictionaryData.word}" (do not repeat any examples already shown). For each example, provide the ${srcL} sentence with <b>${dictionaryData.word}</b> (or its inflected form) bolded, followed by its natural ${trgL} translation with the matching translated word bolded.`;
                handleDictFollowUpSubmit(null, 'Show me more examples', detailedPrompt);
              }}
            >
              Show more example sentences
            </button>
          )}
        </div>
      )}

      <form className="dict-followup-bar" onSubmit={handleDictFollowUpSubmit}>
        <button
          type="button"
          className="dict-model-gear-btn"
          onClick={() => setIsDictModelModalOpen(true)}
          title="AI Model & Reasoning Settings"
          aria-label="AI Model & Reasoning Settings"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="4" y1="6" x2="20" y2="6" />
            <circle cx="9" cy="6" r="2.2" fill="currentColor" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <circle cx="15" cy="12" r="2.2" fill="currentColor" />
            <line x1="4" y1="18" x2="20" y2="18" />
            <circle cx="10" cy="18" r="2.2" fill="currentColor" />
          </svg>
        </button>
        <input
          type="text"
          className="dict-followup-input"
          value={dictFollowUpInput}
          onChange={(e) => setDictFollowUpInput(e.target.value)}
          placeholder={tr('reader.wa_ask_placeholder', { word: dictionaryData.word || tr('reader.wa_this_word') })}
          enterKeyHint="send"
          autoComplete="off"
          disabled={isDictFollowUpLoading}
        />
        <button
          type="submit"
          className="dict-followup-send"
          disabled={isDictFollowUpLoading || !dictFollowUpInput.trim()}
        >
          {isDictFollowUpLoading ? '...' : tr('reader.wa_ask_btn')}
        </button>
      </form>
    </div>
  );
}
