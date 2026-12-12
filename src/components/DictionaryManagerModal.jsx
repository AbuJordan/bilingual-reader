import React, { useState, useEffect, useRef } from 'react';
import {
  fetchDictionaryCatalog,
  getInstalledDictionaries,
  getActiveDictionaryIdForPair,
  setActiveDictionaryIdForPair,
  downloadAndInstallDictionary,
  removeInstalledDictionary,
  importLocalDictionaryFile,
  getPairKey,
  formatPairLabel,
  formatDictSize,
  normalizeLangCode,
  LANGUAGE_LABELS,
} from '../services/OfflineDictionaryService';
import { useI18n } from '../i18n';
import './DictionaryManagerModal.css';

export default function DictionaryManagerModal({
  isOpen,
  onClose,
  srcLang = 'de',
  tgtLang = 'en',
  promptReason = null, // null | 'first-open' | 'word-history'
  onDictionaryInstalled = null,
  onSkip = null,
}) {
  const { t } = useI18n();
  const normSrc = normalizeLangCode(srcLang || 'de');
  const normTgt = normalizeLangCode(tgtLang || 'en');
  const currentPairKey = getPairKey(normSrc, normTgt);
  const pairLabel = formatPairLabel(normSrc, normTgt);

  const [catalog, setCatalog] = useState(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [installed, setInstalled] = useState([]);
  const [activeDownloads, setActiveDownloads] = useState({}); // { [dictId]: { pct, text } }
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [isImportingLocal, setIsImportingLocal] = useState(false);
  const [importProgress, setImportProgress] = useState({ pct: 0, text: '' });
  const localFileInputRef = useRef(null);

  const refreshInstalled = async () => {
    const list = await getInstalledDictionaries();
    setInstalled(list || []);
  };

  useEffect(() => {
    if (!isOpen) return;
    setActionError('');
    setActionNotice('');
    refreshInstalled();

    let cancelled = false;
    setCatalogLoading(true);
    setCatalogError('');
    fetchDictionaryCatalog()
      .then((data) => {
        if (!cancelled) setCatalog(data);
      })
      .catch((err) => {
        if (!cancelled) setCatalogError(err?.message || 'Could not load dictionary catalog.');
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, srcLang, tgtLang]);

  if (!isOpen) return null;

  const installedIds = new Set(installed.map((d) => d.dictId));
  const activeIdForCurrent = getActiveDictionaryIdForPair(normSrc, normTgt);

  const allPacks = Array.isArray(catalog?.packs) ? catalog.packs : [];
  const isBilingualPair = Boolean(normSrc && normTgt && normSrc !== normTgt);

  const visiblePacks = isBilingualPair
    ? allPacks.filter((p) => {
        const pSrc = normalizeLangCode(p.src || '');
        const pTgt = normalizeLangCode(p.tgt || '');
        return pSrc !== pTgt && p.pairKey === currentPairKey;
      })
    : [];

  const installedForView = isBilingualPair
    ? installed.filter((d) => d.pairKey === currentPairKey && normalizeLangCode(d.srcLang) !== normalizeLangCode(d.tgtLang))
    : [];

  const handleDownload = async (pack) => {
    if (activeDownloads[pack.id]) return;
    setActionError('');
    setActionNotice('');
    setActiveDownloads((prev) => ({ ...prev, [pack.id]: { pct: 5, text: 'Starting download...' } }));
    try {
      const record = await downloadAndInstallDictionary(pack, (pct, text) => {
        setActiveDownloads((prev) => ({ ...prev, [pack.id]: { pct, text } }));
      });
      await refreshInstalled();
      setActionNotice(`✓ Installed ${record.name} (${record.entryCount.toLocaleString()} entries).`);
      if (onDictionaryInstalled) onDictionaryInstalled(record);
    } catch (err) {
      setActionError(`Failed to download ${pack.name}: ${err?.message || 'Network error'}`);
    } finally {
      setActiveDownloads((prev) => {
        const next = { ...prev };
        delete next[pack.id];
        return next;
      });
    }
  };

  const handleSetActive = async (dict) => {
    setActiveDictionaryIdForPair(dict.srcLang, dict.tgtLang, dict.dictId);
    await refreshInstalled();
    setActionNotice(`✓ Active dictionary for ${formatPairLabel(dict.srcLang, dict.tgtLang)}: ${dict.name}`);
    if (onDictionaryInstalled) onDictionaryInstalled(dict);
  };

  const handleRemove = async (dict) => {
    if (!window.confirm(`Remove offline dictionary "${dict.name}" from this device?`)) return;
    await removeInstalledDictionary(dict.dictId);
    await refreshInstalled();
    setActionNotice(`Removed ${dict.name}.`);
  };

  const handleLocalImport = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setActionError('');
    setActionNotice('');
    setIsImportingLocal(true);
    setImportProgress({ pct: 10, text: `Reading ${file.name}...` });
    try {
      const record = await importLocalDictionaryFile(
        file,
        { srcLang: normSrc, tgtLang: normTgt },
        (pct, text) => setImportProgress({ pct, text })
      );
      await refreshInstalled();
      setActionNotice(`✓ Imported "${record.name}" (${record.entryCount.toLocaleString()} entries) for ${pairLabel}.`);
      if (onDictionaryInstalled) onDictionaryInstalled(record);
    } catch (err) {
      setActionError(err?.message || 'Could not import dictionary file.');
    } finally {
      setIsImportingLocal(false);
      setImportProgress({ pct: 0, text: '' });
      if (localFileInputRef.current) localFileInputRef.current.value = '';
    }
  };

  const modalTitle =
    promptReason === 'first-open'
      ? `Select ${pairLabel} Dictionary`
      : promptReason === 'word-history'
        ? `Install ${pairLabel} Dictionary`
        : 'Offline Dictionaries';

  const modalSubtitle =
    promptReason === 'first-open'
      ? `First time opening a ${pairLabel} book. Download a free offline dictionary once for instant, zero-cost lookups on all your ${pairLabel} books.`
      : promptReason === 'word-history'
        ? `Select a free offline ${pairLabel} dictionary to automatically fill in definitions for your saved Word History.`
        : `Instant, 100% offline lookups with zero server or AI credit cost. Active pair: ${pairLabel}.`;

  return (
    <div className="dict-mgr-backdrop" onClick={() => onClose && onClose()}>
      <div className="dict-mgr-modal" onClick={(e) => e.stopPropagation()}>
        <div className="dict-mgr-header">
          <div>
            <h3>{modalTitle}</h3>
            <p className="dict-mgr-subtitle">{modalSubtitle}</p>
          </div>
          <button
            type="button"
            className="dict-mgr-close"
            onClick={() => onClose && onClose()}
            aria-label="Close"
          >
            &times;
          </button>
        </div>

        {actionError && <div className="dict-mgr-alert error">{actionError}</div>}
        {actionNotice && <div className="dict-mgr-alert success">{actionNotice}</div>}

        <div className="dict-mgr-body" data-scrollable="true">
          {/* Installed Dictionaries */}
          {installedForView.length > 0 && (
            <div className="dict-mgr-section">
              <div className="dict-mgr-section-title">{t('dict.installed_title')}</div>
              {installedForView.map((dict) => {
                const pairActive = getActiveDictionaryIdForPair(dict.srcLang, dict.tgtLang) || dict.dictId;
                const isActive = pairActive === dict.dictId;
                return (
                  <div key={dict.dictId} className={`dict-mgr-card installed ${isActive ? 'active' : ''}`}>
                    <div className="dict-mgr-card-info">
                      <div className="dict-mgr-card-title">
                        <span>{dict.name}</span>
                        {isActive && <span className="dict-mgr-badge active">{t('dict.active')}</span>}
                      </div>
                      <div className="dict-mgr-card-meta">
                        {formatPairLabel(dict.srcLang, dict.tgtLang)} · {(dict.entryCount || 0).toLocaleString()} entries · {formatDictSize(dict.sizeBytes)}
                      </div>
                    </div>
                    <div className="dict-mgr-card-actions">
                      {!isActive && (
                        <button type="button" className="dict-mgr-btn secondary" onClick={() => handleSetActive(dict)}>
                          {t('dict.use')}
                        </button>
                      )}
                      <button type="button" className="dict-mgr-btn danger" onClick={() => handleRemove(dict)}>
                        {t('dict.remove')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Downloadable Packs */}
          <div className="dict-mgr-section">
            <div className="dict-mgr-section-title">
              {t('dict.available_for', { pair: pairLabel })}
            </div>

            {catalogLoading ? (
              <div className="dict-mgr-empty">{t('dict.loading')}</div>
            ) : catalogError ? (
              <div className="dict-mgr-empty">
                <p>{catalogError}</p>
                <button
                  type="button"
                  className="dict-mgr-btn secondary"
                  onClick={() => {
                    setCatalogLoading(true);
                    setCatalogError('');
                    fetchDictionaryCatalog(true)
                      .then(setCatalog)
                      .catch((e) => setCatalogError(e?.message || 'Retry failed'))
                      .finally(() => setCatalogLoading(false));
                  }}
                >
                  {t('dict.retry')}
                </button>
              </div>
            ) : visiblePacks.length === 0 ? (
              <div className="dict-mgr-empty">
                No pre-built pack found for {pairLabel} yet. You can import your own .mobi / StarDict dictionary below.
              </div>
            ) : (
              visiblePacks.map((pack) => {
                const isInst = installedIds.has(pack.id);
                const dl = activeDownloads[pack.id];
                const isActive = isInst && activeIdForCurrent === pack.id;
                return (
                  <div key={pack.id} className={`dict-mgr-card ${isInst ? 'installed' : ''}`}>
                    <div className="dict-mgr-card-info">
                      <div className="dict-mgr-card-title">
                        <span>{pack.name}</span>
                        {pack.tier === 'full' && <span className="dict-mgr-badge full">Full</span>}
                        {pack.tier === 'lite' && <span className="dict-mgr-badge lite">Lite</span>}
                      </div>
                      <div className="dict-mgr-card-meta">
                        {formatPairLabel(pack.src, pack.tgt)} · {(pack.entryCount || 0).toLocaleString()} entries · {formatDictSize(pack.sizeBytes)} · {pack.source}
                      </div>
                      {dl && (
                        <div className="dict-mgr-progress">
                          <div className="dict-mgr-progress-bar">
                            <div className="dict-mgr-progress-fill" style={{ width: `${dl.pct}%` }} />
                          </div>
                          <span className="dict-mgr-progress-text">{dl.text}</span>
                        </div>
                      )}
                    </div>
                    <div className="dict-mgr-card-actions">
                      {isInst ? (
                        <span className="dict-mgr-installed-tag">{isActive ? `✓ ${t('dict.active')}` : `✓ ${t('dict.installed')}`}</span>
                      ) : (
                        <button
                          type="button"
                          className="dict-mgr-btn primary"
                          disabled={Boolean(dl)}
                          onClick={() => handleDownload(pack)}
                        >
                          {dl ? `${dl.pct}%` : t('dict.download')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Local Sideload Import */}
          <div className="dict-mgr-section dict-mgr-import-box">
            <div className="dict-mgr-section-title">{t('dict.import_title', { pair: pairLabel })}</div>
            <p className="dict-mgr-import-hint">
              Supports DRM-free Kindle <strong>.mobi / .prc</strong> (PalmDOC &amp; HuffCDIC), StarDict <strong>.zip</strong>, or <strong>.json.gz</strong> packs.
            </p>
            {isImportingLocal ? (
              <div className="dict-mgr-progress">
                <div className="dict-mgr-progress-bar">
                  <div className="dict-mgr-progress-fill" style={{ width: `${importProgress.pct}%` }} />
                </div>
                <span className="dict-mgr-progress-text">{importProgress.text}</span>
              </div>
            ) : (
              <div style={{ position: 'relative', display: 'inline-block' }}>
                <button
                  type="button"
                  className="dict-mgr-btn secondary"
                  onClick={() => localFileInputRef.current?.click()}
                >
                  {t('dict.import_btn')}
                </button>
                <input
                  ref={localFileInputRef}
                  type="file"
                  accept=".mobi,.prc,.azw,.zip,.json,.gz,.bedict,*/*"
                  onChange={handleLocalImport}
                  style={{ display: 'none' }}
                />
              </div>
            )}
          </div>
        </div>

        <div className="dict-mgr-footer">
          {promptReason === 'first-open' && (
            <button
              type="button"
              className="dict-mgr-btn ghost"
              onClick={() => {
                if (onSkip) onSkip();
                if (onClose) onClose();
              }}
            >
              Skip for now
            </button>
          )}
          <button
            type="button"
            className="dict-mgr-btn primary"
            onClick={() => onClose && onClose()}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
