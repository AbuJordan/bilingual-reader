import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  getGroupedWordHistory,
  deleteWordHistoryEntries,
  buildCsvBlob,
  buildXlsxBlob,
  downloadOrShareBlob,
  exportToGoogleSheets,
  findWordHistoryPairsMissingDictionary,
  backfillWordHistoryDefinitionsForPair,
} from '../services/WordHistoryService';
import { formatPairLabel } from '../services/OfflineDictionaryService';
import DictionaryManagerModal from './DictionaryManagerModal';
import { useI18n } from '../i18n';
import './WordHistory.css';

const IS_NATIVE_APP = typeof Capacitor !== 'undefined' && Boolean(Capacitor.isNativePlatform?.());

function TriCheckbox({ checked, indeterminate, onChange, title }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = Boolean(indeterminate && !checked);
    }
  }, [indeterminate, checked]);

  return (
    <input
      ref={ref}
      type="checkbox"
      className="wh-cb"
      checked={Boolean(checked)}
      title={title}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        e.stopPropagation();
        onChange?.();
      }}
    />
  );
}

function getCheckState(ids, selectedSet) {
  if (!ids.length) return { checked: false, indeterminate: false };
  let count = 0;
  for (const id of ids) {
    if (selectedSet.has(id)) count++;
  }
  if (count === 0) return { checked: false, indeterminate: false };
  if (count === ids.length) return { checked: true, indeterminate: false };
  return { checked: false, indeterminate: true };
}

function formatShortDate(ts) {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return 'Today';
    const diffDays = Math.floor((now - d) / (1000 * 60 * 60 * 24));
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays}d ago`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch (_) {
    return '';
  }
}

export default function WordHistory({ backHandlerRef = null }) {
  const { t } = useI18n();
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeBookId, setActiveBookId] = useState(null);
  const [mobileInBook, setMobileInBook] = useState(false);
  const [selectedWordIds, setSelectedWordIds] = useState(() => new Set());
  const [expandedChapterIds, setExpandedChapterIds] = useState(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [includeMetaCols, setIncludeMetaCols] = useState(true);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [sheetResultUrl, setSheetResultUrl] = useState('');
  const [missingDictPairs, setMissingDictPairs] = useState([]);
  const [dictModalPair, setDictModalPair] = useState(null); // { srcLang, tgtLang }
  const hasAutoPromptedDictRef = useRef(false);
  const toastTimerRef = useRef(null);

  const showToast = (msg, linkUrl = '') => {
    setToastMsg(msg);
    setSheetResultUrl(linkUrl);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMsg('');
      setSheetResultUrl('');
    }, linkUrl ? 7000 : 3200);
  };

  const checkMissingDictionaries = async (autoPrompt = false) => {
    try {
      const missing = await findWordHistoryPairsMissingDictionary();
      setMissingDictPairs(missing);
      if (autoPrompt && !hasAutoPromptedDictRef.current && missing.length > 0) {
        hasAutoPromptedDictRef.current = true;
        setDictModalPair({ srcLang: missing[0].srcLang, tgtLang: missing[0].tgtLang });
      }
    } catch (_) {}
  };

  const loadHistory = async (autoPromptDict = false) => {
    try {
      const grouped = await getGroupedWordHistory();
      setBooks(grouped);
      setActiveBookId((prev) => {
        if (prev && grouped.some((b) => String(b.id) === String(prev))) return prev;
        const firstWithWords = grouped.find((b) => b.chapters.length > 0);
        return firstWithWords ? firstWithWords.id : (grouped[0]?.id ?? null);
      });
      await checkMissingDictionaries(autoPromptDict);
    } catch (err) {
      console.warn('Failed to load word history:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory(true);
    const onUpdated = () => loadHistory(false);
    window.addEventListener('beWordHistoryUpdated', onUpdated);
    window.addEventListener('beDictionariesUpdated', onUpdated);
    return () => {
      window.removeEventListener('beWordHistoryUpdated', onUpdated);
      window.removeEventListener('beDictionariesUpdated', onUpdated);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Support Android hardware back button within WordHistory modals & mobile drill-down
  const stateRef = useRef({ isPreviewOpen: false, isExportDialogOpen: false, mobileInBook: false, hasDictModal: false });
  useEffect(() => {
    stateRef.current = { isPreviewOpen, isExportDialogOpen, mobileInBook, hasDictModal: Boolean(dictModalPair) };
  }, [isPreviewOpen, isExportDialogOpen, mobileInBook, dictModalPair]);

  useEffect(() => {
    if (!backHandlerRef) return;
    backHandlerRef.current = () => {
      if (stateRef.current.hasDictModal) {
        setDictModalPair(null);
        return true;
      }
      if (stateRef.current.isExportDialogOpen) {
        setIsExportDialogOpen(false);
        return true;
      }
      if (stateRef.current.isPreviewOpen) {
        setIsPreviewOpen(false);
        return true;
      }
      if (stateRef.current.mobileInBook && window.innerWidth <= 820) {
        setMobileInBook(false);
        return true;
      }
      return false;
    };
    return () => {
      if (backHandlerRef) backHandlerRef.current = null;
    };
  }, [backHandlerRef]);

  const activeBook = useMemo(
    () => books.find((b) => String(b.id) === String(activeBookId)) || null,
    [books, activeBookId]
  );

  const allWordIds = useMemo(
    () => books.flatMap((b) => b.chapters.flatMap((ch) => ch.words.map((w) => w.id))),
    [books]
  );

  const selectedRows = useMemo(() => {
    const rows = [];
    books.forEach((book) => {
      book.chapters.forEach((ch) => {
        ch.words.forEach((w) => {
          if (selectedWordIds.has(w.id)) {
            rows.push({
              id: w.id,
              book: book.title,
              chapter: ch.title,
              word: w.word,
              definition: w.definition || '',
              sentence: w.sentence || '',
              translation: w.translation || '',
            });
          }
        });
      });
    });
    return rows;
  }, [books, selectedWordIds]);

  const toggleWordIds = (ids, forceSelect) => {
    setSelectedWordIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => {
        if (forceSelect) next.add(id);
        else next.delete(id);
      });
      return next;
    });
  };

  const handleToggleSingleWord = (id) => {
    setSelectedWordIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllLibrary = () => {
    setSelectedWordIds(new Set(allWordIds));
  };

  const handleClearSelection = () => {
    setSelectedWordIds(new Set());
  };

  const handleDeleteSelected = async () => {
    if (selectedWordIds.size === 0) return;
    const count = selectedWordIds.size;
    if (!window.confirm(`Remove ${count} selected ${count === 1 ? 'word' : 'words'} from your Word History?`)) {
      return;
    }
    const ids = Array.from(selectedWordIds);
    await deleteWordHistoryEntries(ids);
    setSelectedWordIds(new Set());
    await loadHistory();
    showToast(`Removed ${count} ${count === 1 ? 'word' : 'words'} from history.`);
  };

  const activeBookWordIds = useMemo(
    () => (activeBook ? activeBook.chapters.flatMap((ch) => ch.words.map((w) => w.id)) : []),
    [activeBook]
  );

  const activeBookState = useMemo(
    () => getCheckState(activeBookWordIds, selectedWordIds),
    [activeBookWordIds, selectedWordIds]
  );

  const allActiveChaptersExpanded = useMemo(
    () => Boolean(activeBook && activeBook.chapters.length > 0 && activeBook.chapters.every((ch) => expandedChapterIds.has(ch.id))),
    [activeBook, expandedChapterIds]
  );

  const handleToggleExpandAll = () => {
    if (!activeBook) return;
    setExpandedChapterIds((prev) => {
      const next = new Set(prev);
      if (allActiveChaptersExpanded) {
        activeBook.chapters.forEach((ch) => next.delete(ch.id));
      } else {
        activeBook.chapters.forEach((ch) => next.add(ch.id));
      }
      return next;
    });
  };

  const handleToggleChapterExpand = (chId) => {
    setExpandedChapterIds((prev) => {
      const next = new Set(prev);
      if (next.has(chId)) next.delete(chId);
      else next.add(chId);
      return next;
    });
  };

  const handleExportCsv = async () => {
    if (!selectedRows.length || isExporting) return;
    setIsExporting(true);
    try {
      const blob = buildCsvBlob(selectedRows, includeMetaCols);
      await downloadOrShareBlob(blob, 'bilingualedition-flashcards.csv');
      setIsExportDialogOpen(false);
      showToast(`Exported ${selectedRows.length} words to CSV!`);
    } catch (err) {
      showToast(err?.message || 'CSV export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportXlsx = async () => {
    if (!selectedRows.length || isExporting) return;
    setIsExporting(true);
    try {
      const blob = await buildXlsxBlob(selectedRows, includeMetaCols);
      await downloadOrShareBlob(blob, 'bilingualedition-flashcards.xlsx');
      setIsExportDialogOpen(false);
      showToast(`Exported ${selectedRows.length} words to Excel (.xlsx)!`);
    } catch (err) {
      showToast(err?.message || 'XLSX export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportGoogleSheets = async () => {
    if (!selectedRows.length || isExporting) return;
    setIsExporting(true);
    try {
      const title = activeBook && books.every((b) => String(b.id) === String(activeBook.id) || b.chapters.every((c) => c.words.every((w) => !selectedWordIds.has(w.id))))
        ? `${activeBook.title} — Word History`
        : 'BilingualEdition Word History';
      const result = await exportToGoogleSheets(selectedRows, includeMetaCols, title);
      setIsExportDialogOpen(false);
      showToast(`Saved "${result.name}" to Google Drive!`, result.url);
    } catch (err) {
      showToast(err?.message || 'Could not send to Google Sheets.');
    } finally {
      setIsExporting(false);
    }
  };

  const q = searchQuery.trim().toLowerCase();
  const exportHeaders = includeMetaCols
    ? ['Book', 'Chapter', 'Word', 'In-Context Definition', 'Example Sentence', 'Translation Sentence']
    : ['Word', 'In-Context Definition', 'Example Sentence', 'Translation Sentence'];

  return (
    <div className="wh-page-wrap">
      <section className="wh-page-banner">
        <div>
          <h1 className="wh-banner-title">{t('words.title')}</h1>
          <div className="wh-banner-sub">
            {t('words.subtitle')}
          </div>
        </div>
        <div className="wh-banner-actions">
          <button
            type="button"
            className="wh-btn"
            onClick={handleSelectAllLibrary}
            disabled={allWordIds.length === 0}
          >
            {t('words.select_all')}
          </button>
          <button
            type="button"
            className="wh-btn"
            onClick={handleClearSelection}
            disabled={selectedWordIds.size === 0}
          >
            {t('words.clear')}
          </button>
          {selectedWordIds.size > 0 && (
            <button
              type="button"
              className="wh-btn wh-btn-danger"
              onClick={handleDeleteSelected}
              title={t('words.delete_n', { count: selectedWordIds.size })}
            >
              {t('words.delete_n', { count: selectedWordIds.size })}
            </button>
          )}
        </div>
      </section>

      {missingDictPairs.length > 0 && (
        <div
          className="wh-dict-prompt-banner"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            padding: '10px 14px',
            marginBottom: '12px',
            borderRadius: '2px',
            background: '#EFECE4',
            border: '1px solid #18181B',
            color: '#18181B',
            fontSize: '0.84rem',
          }}
        >
          <span>
            Select a free offline <strong>{formatPairLabel(missingDictPairs[0].srcLang, missingDictPairs[0].tgtLang)}</strong> dictionary to automatically fill in accurate definitions for your saved words.
          </span>
          <button
            type="button"
            className="wh-btn wh-btn-primary"
            onClick={() => setDictModalPair({ srcLang: missingDictPairs[0].srcLang, tgtLang: missingDictPairs[0].tgtLang })}
          >
            {t('words.select_dict')}
          </button>
        </div>
      )}

      {loading ? (
        <div className="wh-panel wh-empty-pane">
          <h3>{t('words.loading')}</h3>
        </div>
      ) : books.length === 0 ? (
        <div className="wh-panel wh-empty-pane">
          <h3>{t('words.no_books')}</h3>
          <p>{t('words.no_books_desc')}</p>
        </div>
      ) : (
        <section className={`wh-workspace ${mobileInBook && activeBook ? 'mobile-in-book' : ''}`}>
          {/* Left / Primary Pane: Vertical List of Book Titles */}
          <div className="wh-panel wh-books-pane">
            <div className="wh-panel-header">
              <span className="wh-panel-header-title">{t('words.your_library')}</span>
              <span className="wh-panel-count">
                {books.length} {books.length === 1 ? 'book' : 'books'}
              </span>
            </div>
            <div className="wh-books-list">
              {books.map((book) => {
                const wordIds = book.chapters.flatMap((ch) => ch.words.map((w) => w.id));
                const st = getCheckState(wordIds, selectedWordIds);
                const isActive = activeBook && String(book.id) === String(activeBook.id);

                return (
                  <div
                    key={book.id}
                    className={`wh-book-row ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      setActiveBookId(book.id);
                      setMobileInBook(true);
                      setSearchQuery('');
                    }}
                  >
                    <TriCheckbox
                      checked={st.checked}
                      indeterminate={st.indeterminate}
                      title={`Select all chapters in ${book.title}`}
                      onChange={() => {
                        if (wordIds.length === 0) return;
                        toggleWordIds(wordIds, !st.checked);
                      }}
                    />
                    <div className="wh-book-swatch" style={{ background: book.color }}>
                      {book.abbr}
                    </div>
                    <div className="wh-book-meta">
                      <div className="wh-book-title" title={book.title}>
                        {book.title}
                      </div>
                      <div className="wh-book-sub">
                        {book.langPair && <span className="wh-lang-pill">{book.langPair}</span>}
                        <span>
                          {book.chapters.length} {book.chapters.length === 1 ? 'chapter' : 'chapters'}
                        </span>
                      </div>
                    </div>
                    <span className="wh-word-count-pill">{wordIds.length}</span>
                    <span className="wh-chevron">›</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right / Drill-Down Pane: Framed Selected Book + Search + Bold Chapters */}
          <div className="wh-panel wh-chapters-pane">
            {!activeBook ? (
              <div className="wh-empty-pane">
                <h3>{t('words.select_book')}</h3>
                <p>{t('words.select_book_sub')}</p>
              </div>
            ) : (
              <div>
                <div className="wh-chapters-top-area">
                  {/* Mobile Row 1: Back to Books + Expand All */}
                  <div className="wh-mobile-nav-row">
                    <button
                      type="button"
                      className="wh-back-books-btn"
                      onClick={() => setMobileInBook(false)}
                    >
                      ← {t('words.back_to_books')}
                    </button>
                    {activeBook.chapters.length > 0 && (
                      <button
                        type="button"
                        className="wh-btn wh-btn-accent-outline"
                        onClick={handleToggleExpandAll}
                      >
                        {allActiveChaptersExpanded ? t('words.collapse_all') : t('words.expand_all')}
                      </button>
                    )}
                  </div>

                  {/* Framed Selected Book Title Card */}
                  <div className="wh-selected-book-frame">
                    <TriCheckbox
                      checked={activeBookState.checked}
                      indeterminate={activeBookState.indeterminate}
                      title="Select all chapters in this book"
                      onChange={() => {
                        if (activeBookWordIds.length === 0) return;
                        toggleWordIds(activeBookWordIds, !activeBookState.checked);
                      }}
                    />
                    <div className="wh-book-swatch" style={{ background: activeBook.color }}>
                      {activeBook.abbr}
                    </div>
                    <div className="wh-selected-book-frame-info">
                      <div className="wh-selected-book-frame-title">{activeBook.title}</div>
                      <div className="wh-selected-book-frame-meta">
                        {activeBook.langPair && <span className="wh-lang-pill">{activeBook.langPair}</span>}
                        <span>
                          {activeBook.chapters.length}{' '}
                          {activeBook.chapters.length === 1 ? 'chapter' : 'chapters'}
                        </span>
                        <span>·</span>
                        <span>
                          {activeBookWordIds.length}{' '}
                          {activeBookWordIds.length === 1 ? 'word' : 'words'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Clean Search Field + Desktop Expand All Button */}
                  {activeBook.chapters.length > 0 && (
                    <div className="wh-chapters-controls-row">
                      <div className="wh-search-box">
                        <span className="wh-search-icon" aria-hidden="true">
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="11" cy="11" r="8" />
                            <line x1="21" y1="21" x2="16.65" y2="16.65" />
                          </svg>
                        </span>
                        <input
                          type="search"
                          className="wh-search-input"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder={t('words.search_placeholder')}
                        />
                      </div>
                      <button
                        type="button"
                        className="wh-btn wh-btn-accent-outline wh-desktop-expand-btn"
                        onClick={handleToggleExpandAll}
                      >
                        {allActiveChaptersExpanded ? t('words.collapse_all') : t('words.expand_all')}
                      </button>
                    </div>
                  )}
                </div>

                <div className="wh-chapters-scroll">
                  {activeBook.chapters.length === 0 ? (
                    <div className="wh-empty-pane">
                      <h3>{t('words.no_words_book')}</h3>
                      <p>While reading &ldquo;{activeBook.title}&rdquo;, long-press/right-click any word or tap the ★ star in the translation pop-up.</p>
                    </div>
                  ) : (() => {
                    const visibleChapters = activeBook.chapters
                      .map((ch) => {
                        const filteredWords = q
                          ? ch.words.filter(
                              (w) =>
                                (w.word || '').toLowerCase().includes(q) ||
                                (w.definition || '').toLowerCase().includes(q)
                            )
                          : ch.words;
                        return { ...ch, filteredWords };
                      })
                      .filter((ch) => !q || ch.filteredWords.length > 0);

                    if (visibleChapters.length === 0) {
                      return (
                        <div className="wh-empty-pane">
                          <h3>{t('words.no_matching')}</h3>
                          <p>No words in &ldquo;{activeBook.title}&rdquo; matched &ldquo;{searchQuery}&rdquo;.</p>
                        </div>
                      );
                    }

                    return visibleChapters.map((ch) => {
                      const chWordIds = ch.words.map((w) => w.id);
                      const chState = getCheckState(chWordIds, selectedWordIds);
                      const isExpanded = Boolean(q) || expandedChapterIds.has(ch.id);

                      return (
                        <div key={ch.id} className={`wh-chapter-group ${isExpanded ? 'expanded' : ''}`}>
                          <div
                            className="wh-chapter-header"
                            onClick={() => handleToggleChapterExpand(ch.id)}
                          >
                            <TriCheckbox
                              checked={chState.checked}
                              indeterminate={chState.indeterminate}
                              title="Select all words in this chapter"
                              onChange={() => toggleWordIds(chWordIds, !chState.checked)}
                            />
                            <span className="wh-chapter-caret">▸</span>
                            <div className={`wh-chapter-title ${activeBook.rtl ? 'wh-rtl' : ''}`}>
                              {ch.title}
                            </div>
                            <span className="wh-word-count-pill">
                              {ch.filteredWords.length} {ch.filteredWords.length === 1 ? 'word' : 'words'}
                            </span>
                          </div>

                          {isExpanded && (
                            <div className="wh-words-list">
                              {ch.filteredWords.map((w) => {
                                const isChecked = selectedWordIds.has(w.id);
                                return (
                                  <div
                                    key={w.id}
                                    className={`wh-word-row ${isChecked ? 'selected' : ''}`}
                                    onClick={() => handleToggleSingleWord(w.id)}
                                  >
                                    <input
                                      type="checkbox"
                                      className="wh-cb"
                                      checked={isChecked}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={() => handleToggleSingleWord(w.id)}
                                    />
                                    <div className="wh-word-main">
                                      <span className={`wh-word-term ${activeBook.rtl ? 'wh-rtl' : ''}`}>
                                        {w.word}
                                      </span>
                                      {Boolean(w.isStarred) && (
                                        <span className="wh-star-tag" title="Starred highlight in text">
                                          ★
                                        </span>
                                      )}
                                      {w.definition ? (
                                        <span className="wh-word-def">— {w.definition}</span>
                                      ) : (
                                        <span className="wh-word-def wh-muted-def">{t('words.saved_from_context')}</span>
                                      )}
                                    </div>
                                    <span className="wh-word-date">{formatShortDate(w.updatedAt || w.createdAt)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Sticky Bottom Bar with Single "Export for Flashcards" CTA */}
      <div className="wh-export-bar">
        <div className="wh-export-bar-inner">
          <span className="wh-export-count-badge">
            {t('words.selected_count', { count: selectedWordIds.size })}
          </span>
          <div className="wh-export-buttons">
            <button
              type="button"
              className="wh-btn"
              disabled={selectedWordIds.size === 0}
              onClick={() => setIsPreviewOpen(true)}
            >
              {t('words.preview_table')}
            </button>
            <button
              type="button"
              className="wh-btn wh-btn-primary"
              disabled={selectedWordIds.size === 0}
              onClick={() => setIsExportDialogOpen(true)}
            >
              {t('words.export')}
            </button>
          </div>
        </div>
      </div>

      {/* Preview Table Modal (Opaque sticky column header) */}
      {isPreviewOpen && (
        <div className="wh-modal-backdrop" onClick={() => setIsPreviewOpen(false)}>
          <div className="wh-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="wh-modal-head">
              <div>
                <strong>
                  {t('words.export_preview', { count: selectedRows.length })}
                </strong>
                <div className="wh-modal-head-sub">
                  Includes example &amp; translation sentences automatically in the exported file.
                </div>
              </div>
              <button type="button" className="wh-btn" onClick={() => setIsPreviewOpen(false)}>
                {t('words.close')}
              </button>
            </div>
            <div className="wh-preview-table-scroll">
              <table className="wh-preview-table">
                <thead>
                  <tr>
                    {exportHeaders.map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {selectedRows.map((r) => {
                    const vals = includeMetaCols
                      ? [r.book, r.chapter, r.word, r.definition, r.sentence, r.translation]
                      : [r.word, r.definition, r.sentence, r.translation];
                    const wordColIdx = includeMetaCols ? 2 : 0;
                    return (
                      <tr key={r.id}>
                        {vals.map((v, idx) => (
                          <td
                            key={idx}
                            style={
                              idx === wordColIdx
                                ? { color: '#B44B2A', fontWeight: 700, whiteSpace: 'nowrap' }
                                : undefined
                            }
                          >
                            {v}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Single "Export for Flashcards" Format Picker Dialog */}
      {isExportDialogOpen && (
        <div className="wh-modal-backdrop" onClick={() => setIsExportDialogOpen(false)}>
          <div className="wh-modal-card wh-modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="wh-modal-head">
              <div>
                <strong>{t('words.export')}</strong>
                <div className="wh-modal-head-sub">
                  {t('words.selected_count', { count: selectedRows.length })}
                </div>
              </div>
              <button type="button" className="wh-btn" onClick={() => setIsExportDialogOpen(false)}>
                {t('words.close')}
              </button>
            </div>
            <div className="wh-export-dialog-body">
              <label className="wh-export-option-row">
                <span>{t('words.include_meta')}</span>
                <input
                  type="checkbox"
                  className="wh-cb"
                  checked={includeMetaCols}
                  onChange={(e) => setIncludeMetaCols(e.target.checked)}
                />
              </label>

              <div className="wh-format-list">
                <button
                  type="button"
                  className="wh-format-card"
                  disabled={isExporting}
                  onClick={handleExportCsv}
                >
                  <span className="wh-format-icon csv">CSV</span>
                  <div className="wh-format-info">
                    <div className="wh-format-title">{t('words.download_csv')}</div>
                    <div className="wh-format-desc">
                      Universal UTF-8 format for Anki, Quizlet, and flashcard apps.
                    </div>
                  </div>
                  <span className="wh-chevron">›</span>
                </button>

                <button
                  type="button"
                  className="wh-format-card"
                  disabled={isExporting}
                  onClick={handleExportXlsx}
                >
                  <span className="wh-format-icon xlsx">XLSX</span>
                  <div className="wh-format-info">
                    <div className="wh-format-title">{t('words.download_xlsx')}</div>
                    <div className="wh-format-desc">
                      Modern formatted spreadsheet for Excel, Numbers, and Google Sheets import.
                    </div>
                  </div>
                  <span className="wh-chevron">›</span>
                </button>

                {!IS_NATIVE_APP && (
                  <button
                    type="button"
                    className="wh-format-card"
                    disabled={isExporting}
                    onClick={handleExportGoogleSheets}
                  >
                    <span className="wh-format-icon sheets">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <line x1="3" y1="9" x2="21" y2="9" />
                        <line x1="3" y1="15" x2="21" y2="15" />
                        <line x1="9" y1="9" x2="9" y2="21" />
                      </svg>
                    </span>
                    <div className="wh-format-info">
                      <div className="wh-format-title">
                        <span>{isExporting ? t('words.uploading_drive') : t('words.send_sheets')}</span>
                        <span className="wh-google-pill">Google Drive</span>
                      </div>
                      <div className="wh-format-desc">
                        Creates a native Google Sheet directly in your Google Drive.
                      </div>
                    </div>
                    <span className="wh-chevron">›</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <DictionaryManagerModal
        isOpen={Boolean(dictModalPair)}
        onClose={() => setDictModalPair(null)}
        srcLang={dictModalPair?.srcLang || 'de'}
        tgtLang={dictModalPair?.tgtLang || 'en'}
        promptReason="word-history"
        onDictionaryInstalled={async (dictRec) => {
          if (!dictRec) return;
          const res = await backfillWordHistoryDefinitionsForPair(dictRec.srcLang, dictRec.tgtLang);
          await loadHistory(false);
          if (res.updatedCount > 0) {
            showToast(`✓ Filled ${res.updatedCount} definitions from ${dictRec.name}`);
          } else {
            showToast(`✓ Installed ${dictRec.name}`);
          }
          setDictModalPair(null);
        }}
      />

      {toastMsg && (
        <div className="wh-toast" role="status">
          <span>{toastMsg}</span>
          {sheetResultUrl && (
            <a
              href={sheetResultUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="wh-toast-link"
            >
              Open Sheet ↗
            </a>
          )}
        </div>
      )}
    </div>
  );
}
