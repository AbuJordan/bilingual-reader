import React, { useState, useRef, useEffect } from 'react';
import JSZip from 'jszip';
import ePub from 'epubjs';
import { db, getAllBooks, saveBook, deleteBook, saveBookLocation } from '../db';
import { isEinkActive, shouldUseDeviceExplorer } from '../services/deviceDetection';
import { formatAiCreditUsd } from '../services/AiCreditService';
import {
  importAudioClipsFromZip,
  exportBookAsBeBundle,
  shareOrDownloadBeBundle,
  getAllBooksAudioStatsMap,
  detectEpubLanguagePair,
} from '../services/TtsAudioCacheService';
import {
  ensureDefaultSampleBookLoaded,
  ensureSampleEnFrDictionaryPreloaded,
  isSampleBookRecord,
  markSampleBookHandled,
  FULL_BOOK_URL,
  SAMPLE_START_HREF,
} from '../services/SampleLibraryService';
import { useI18n } from '../i18n';
import './Library.css';

const getCoverSrc = (cover) => {
  if (!cover) return null;
  if (typeof cover === 'string') return cover;
  try {
    if (cover instanceof Blob) {
      return URL.createObjectURL(cover);
    }
    if (cover instanceof ArrayBuffer || ArrayBuffer.isView(cover)) {
      const blob = new Blob([cover], { type: 'image/jpeg' });
      return URL.createObjectURL(blob);
    }
  } catch (e) {
    console.warn("Cover URL creation error:", e);
  }
  return null;
};

export default function Library({
  onBookSelect,
  onGenerateClick,
  isWebApp = false,
  isAuthenticated = false,
  aiCreditInfo = null,
  isSyncingAiCredit = false,
  isStartingCreditCheckout = false,
  onSyncAiCredit = null,
  onAddAiCredits = null,
  onOpenSignIn = null,
}) {
  const { t } = useI18n();
  const [books, setBooks] = useState([]);
  const [audioStatsMap, setAudioStatsMap] = useState({});
  const [exportingBookId, setExportingBookId] = useState(null);
  const [selectedBookId, setSelectedBookId] = useState(null);
  const longPressTimerRef = useRef(null);
  const longPressTriggeredRef = useRef(false);
  const lastLongPressTsRef = useRef(0);
  const lastTouchTsRef = useRef(0);
  const longPressStartPosRef = useRef({ x: 0, y: 0 });
  const [isSyncing, setIsSyncing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [importProgress, setImportProgress] = useState({ active: false, mode: 'auto', title: '', percent: 0, statusText: '' });
  const [autoScanProgress, setAutoScanProgress] = useState({ active: false, current: 0, total: 0, fileName: '' });
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounterRef = useRef(0);
  const langBackfillAttemptedRef = useRef(new Set());
  const sampleAutoCheckStartedRef = useRef(false);
  const fileInputRef = useRef(null);
  const isUploadingRef = useRef(false);

  const [isUrlModalOpen, setIsUrlModalOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [isEinkApp, setIsEinkApp] = useState(() => shouldUseDeviceExplorer());

  const checkNativeFilePermission = () => {
    try {
      if (typeof window !== 'undefined' && window.AndroidNativeFileBridge && typeof window.AndroidNativeFileBridge.isAllFilesPermissionGranted === 'function') {
        return Boolean(window.AndroidNativeFileBridge.isAllFilesPermissionGranted());
      }
    } catch (_) {}
    return true;
  };

  const [hasFilePermission, setHasFilePermission] = useState(() => checkNativeFilePermission());
  const [showPermissionPrompt, setShowPermissionPrompt] = useState(false);
  const permissionDismissedRef = useRef(false);
  const [isWifiTransferOpen, setIsWifiTransferOpen] = useState(false);
  const [wifiTransferUrl, setWifiTransferUrl] = useState('');
  const [wifiTransferError, setWifiTransferError] = useState('');
  const [wifiReceivedFiles, setWifiReceivedFiles] = useState([]);

  const hasNativeWifiTransfer =
    typeof window !== 'undefined' &&
    typeof window.AndroidNativeFileBridge?.startWifiTransferServer === 'function';

  const openWifiTransfer = () => {
    setIsExplorerOpen(false);
    setWifiTransferError('');
    setWifiReceivedFiles([]);
    setIsWifiTransferOpen(true);
    try {
      const raw = window.AndroidNativeFileBridge?.startWifiTransferServer?.();
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && parsed.ok && parsed.url) {
        setWifiTransferUrl(parsed.url);
      } else {
        setWifiTransferUrl('');
        setWifiTransferError(parsed?.error || 'Connect this device to Wi-Fi and try again.');
      }
    } catch (err) {
      setWifiTransferUrl('');
      setWifiTransferError(err?.message || 'Could not start local Wi-Fi transfer.');
    }
  };

  const closeWifiTransfer = () => {
    setIsWifiTransferOpen(false);
    setWifiTransferUrl('');
    setWifiTransferError('');
    try {
      window.AndroidNativeFileBridge?.stopWifiTransferServer?.();
    } catch (_) {}
  };

  useEffect(() => {
    const onWifiReceived = (e) => {
      const d = e?.detail;
      if (!d?.fileName) return;
      setWifiReceivedFiles((prev) => [
        { fileName: d.fileName, status: 'Importing...', size: d.size || 0 },
        ...prev.filter((item) => item.fileName !== d.fileName),
      ]);
    };
    const onWifiDone = (e) => {
      const d = e?.detail;
      if (!d?.fileName) return;
      setWifiReceivedFiles((prev) => {
        const rest = prev.filter((item) => item.fileName !== d.fileName);
        return [{ fileName: d.title || d.fileName, status: 'Added to Library', done: true }, ...rest];
      });
      loadBooks();
    };
    window.addEventListener('wifiTransferFileReceived', onWifiReceived);
    window.addEventListener('wifiTransferImportComplete', onWifiDone);
    return () => {
      window.removeEventListener('wifiTransferFileReceived', onWifiReceived);
      window.removeEventListener('wifiTransferImportComplete', onWifiDone);
      try { window.AndroidNativeFileBridge?.stopWifiTransferServer?.(); } catch (_) {}
    };
  }, []);

  useEffect(() => {
    const syncEink = () => {
      const eink = shouldUseDeviceExplorer();
      setIsEinkApp(eink);
      const granted = checkNativeFilePermission();
      setHasFilePermission(granted);
      if (eink && !granted && !permissionDismissedRef.current) {
        setShowPermissionPrompt(true);
      } else if (granted) {
        setShowPermissionPrompt(false);
      }
    };
    syncEink();
    const t = setTimeout(syncEink, 450);
    window.addEventListener('beEinkModeChanged', syncEink);
    return () => {
      clearTimeout(t);
      window.removeEventListener('beEinkModeChanged', syncEink);
    };
  }, []);

  useEffect(() => {
    loadBooks();

    // Auto-scan DCIM, Documents, and shared device folders for .zip / .epub files on startup
    import('../services/AutoImportService').then(({ scanFolderForZips }) => {
      scanFolderForZips(() => {
        loadBooks();
      }, (prog) => setAutoScanProgress(prog));
    }).catch(err => console.warn("Auto-scanner import warning:", err));

    const handleExternalLibraryRefresh = () => {
      loadBooks();
    };
    window.addEventListener('beLibraryUpdated', handleExternalLibraryRefresh);
    window.addEventListener('beAudioCacheUpdated', handleExternalLibraryRefresh);

    let unsub = null;
    let unsubProg = null;
    import('../services/AlignmentManager').then(({ alignmentManager }) => {
      unsub = alignmentManager.subscribe(() => {
        loadBooks();
      });
      unsubProg = alignmentManager.subscribeProgress((prog) => {
        setImportProgress(prog);
      });

      // Silent automatic background cloud sync (NO USER BUTTON CLICK REQUIRED)
      const backendUrl = 'https://bilingual-epub-generator-622300804783.us-central1.run.app';
      const secretKey = '_7Ubp5:vY7u~!EszL}4e';
      alignmentManager.syncJobsWithServer(backendUrl, secretKey).then(() => {
        loadBooks();
      }).catch(() => {});
    });

    return () => {
      if (unsub) unsub();
      if (unsubProg) unsubProg();
      window.removeEventListener('beLibraryUpdated', handleExternalLibraryRefresh);
      window.removeEventListener('beAudioCacheUpdated', handleExternalLibraryRefresh);
    };
  }, []);

  const backfillMissingLanguagePairs = async (storedBooks) => {
    const missing = (storedBooks || []).filter(
      (b) => !b.languagePair && !langBackfillAttemptedRef.current.has(b.id)
    );
    if (missing.length === 0) return;

    for (const bk of missing) {
      langBackfillAttemptedRef.current.add(bk.id);
      try {
        const fileRec = await db.files.get(bk.id);
        if (!fileRec || !fileRec.data) continue;
        const langInfo = await detectEpubLanguagePair(fileRec.data);
        if (langInfo && langInfo.languagePair) {
          await db.books.update(bk.id, {
            sourceLang: langInfo.sourceLang,
            targetLang: langInfo.targetLang,
            languagePair: langInfo.languagePair,
          });
          setBooks((prev) =>
            prev.map((item) =>
              item.id === bk.id
                ? {
                    ...item,
                    sourceLang: langInfo.sourceLang,
                    targetLang: langInfo.targetLang,
                    languagePair: langInfo.languagePair,
                  }
                : item
            )
          );
        }
      } catch (err) {
        console.warn('[Library] Language pair backfill warning:', err);
      }
    }
  };

  const loadBooks = async () => {
    const [storedBooks, stats] = await Promise.all([
      getAllBooks(),
      getAllBooksAudioStatsMap(),
    ]);
    setBooks(storedBooks);
    setAudioStatsMap(stats || {});
    backfillMissingLanguagePairs(storedBooks);

    if (!sampleAutoCheckStartedRef.current) {
      sampleAutoCheckStartedRef.current = true;
      ensureDefaultSampleBookLoaded(storedBooks, (pct, statusText) => {
        setImportProgress({
          active: true,
          mode: 'auto',
          title: 'The Murder of Roger Ackroyd (Sample)',
          percent: Math.min(100, Math.max(0, Math.round(pct))),
          statusText,
        });
      }).then(async (newSampleId) => {
        setImportProgress((prev) =>
          prev && prev.title === 'The Murder of Roger Ackroyd (Sample)'
            ? { active: false, mode: 'auto', title: '', percent: 0, statusText: '' }
            : prev
        );
        if (newSampleId) {
          const [refreshed, refreshedStats] = await Promise.all([
            getAllBooks(),
            getAllBooksAudioStatsMap(),
          ]);
          setBooks(refreshed);
          setAudioStatsMap(refreshedStats || {});
          backfillMissingLanguagePairs(refreshed);
        }
      }).catch(() => {});
    }
  };

  const yieldUiFrame = () => new Promise((resolve) => setTimeout(resolve, 20));

  const importBookFiles = async (rawFiles) => {
    const allFiles = Array.from(rawFiles || []);
    if (allFiles.length === 0) return;

    const supportedFiles = allFiles.filter((f) => {
      const n = String(f?.name || '').toLowerCase();
      return n.endsWith('.be') || n.endsWith('.zip') || n.endsWith('.epub');
    });

    if (supportedFiles.length === 0) {
      alert('Please select or drop a .be, .zip, or .epub book file.');
      return;
    }

    if (isUploadingRef.current) return;
    isUploadingRef.current = true;
    setIsUploading(true);

    const updateProgress = (title, percent, statusText) => {
      setImportProgress({
        active: true,
        mode: 'manual',
        title,
        percent: Math.min(100, Math.max(0, Math.round(percent))),
        statusText,
      });
    };

    try {
      for (let fileIdx = 0; fileIdx < supportedFiles.length; fileIdx++) {
        const file = supportedFiles[fileIdx];
        const fileNameLower = file.name.toLowerCase();
        const baseTitle = file.name.replace(/\.(be|zip|epub)$/i, '');
        const multiPrefix = supportedFiles.length > 1 ? `(${fileIdx + 1}/${supportedFiles.length}) ` : '';
        const displayTitle = `${multiPrefix}${baseTitle}`;

        updateProgress(displayTitle, 5, 'Reading book file...');
        await yieldUiFrame();

        if (fileNameLower.endsWith('.epub')) {
          const epubBuffer = await file.arrayBuffer();
          updateProgress(displayTitle, 30, 'Extracting EPUB metadata & cover...');
          await yieldUiFrame();

          const book = ePub(epubBuffer);
          const epubMetadata = await book.loaded.metadata;
          const coverUrl = await book.coverUrl();
          let coverBlob = null;
          if (coverUrl) {
            try {
              const coverResp = await fetch(coverUrl);
              coverBlob = await coverResp.blob();
            } catch (err) {}
          }

          updateProgress(epubMetadata.title || displayTitle, 58, 'Detecting book languages...');
          await yieldUiFrame();
          const langInfo = await detectEpubLanguagePair(epubBuffer);

          updateProgress(epubMetadata.title || displayTitle, 80, 'Saving book to library...');
          await yieldUiFrame();
          const metadata = {
            sourceFileName: file.name,
            title: epubMetadata.title || baseTitle,
            author: epubMetadata.creator || 'Unknown Author',
            hasLcp: false,
            cover: coverBlob,
            translationType: 'human',
            sourceLang: langInfo.sourceLang,
            targetLang: langInfo.targetLang,
            languagePair: langInfo.languagePair,
          };
          await saveBook(metadata, epubBuffer, null, null);
          updateProgress(metadata.title, 100, '✓ Book added to your Library!');
          await loadBooks();
          continue;
        }

        const zipData = await file.arrayBuffer();
        updateProgress(displayTitle, 16, 'Unzipping book bundle...');
        await yieldUiFrame();
        const zip = await JSZip.loadAsync(zipData);

        let epubBuffer = null;
        let mappingsDbBuffer = null;
        let lcplData = null;

        const epubFile = Object.values(zip.files).find((f) => !f.dir && f.name.endsWith('.epub'));
        const lcplFile = Object.values(zip.files).find((f) => !f.dir && f.name.endsWith('.lcpl'));

        if (!epubFile) {
          alert(`Could not find an .epub file inside "${file.name}".`);
          continue;
        }

        updateProgress(displayTitle, 28, 'Extracting EPUB & cover art...');
        await yieldUiFrame();
        epubBuffer = await epubFile.async('arraybuffer');

        const book = ePub(epubBuffer);
        const epubMetadata = await book.loaded.metadata;
        const resolvedTitle = `${multiPrefix}${epubMetadata.title || baseTitle}`;
        const coverUrl = await book.coverUrl();
        let coverBlob = null;

        if (coverUrl) {
          try {
            const coverResp = await fetch(coverUrl);
            coverBlob = await coverResp.blob();
          } catch (err) {
            console.warn('Could not fetch cover blob', err);
          }
        }

        updateProgress(resolvedTitle, 40, 'Detecting language pair...');
        await yieldUiFrame();
        const langInfo = await detectEpubLanguagePair(epubBuffer);

        updateProgress(resolvedTitle, 48, 'Loading word alignment database...');
        await yieldUiFrame();
        const dbFiles = Object.values(zip.files).filter((f) => !f.dir && f.name.endsWith('.db'));
        if (dbFiles.length > 0) {
          const chapterDbs = dbFiles.filter((f) => f.name.includes('_c'));
          if (chapterDbs.length > 0) {
            const chaptersMap = {};
            for (const cdb of chapterDbs) {
              const match = cdb.name.match(/_c(\d+)\.db$/);
              if (match) {
                const chKey = `c${match[1]}`;
                chaptersMap[chKey] = await cdb.async('arraybuffer');
              }
            }
            mappingsDbBuffer = {
              isSplit: true,
              chapters: chaptersMap,
            };
          } else {
            mappingsDbBuffer = await dbFiles[0].async('arraybuffer');
          }
        }
        if (lcplFile) {
          const lcplText = await lcplFile.async('text');
          lcplData = JSON.parse(lcplText);
        }

        // Check if book is machine-translated from OPF metadata inside the nested epub zip
        let isMachine = false;
        try {
          const epubZip = await JSZip.loadAsync(epubBuffer);
          const opfFile = Object.values(epubZip.files).find((f) => !f.dir && f.name.endsWith('.opf'));
          if (opfFile) {
            const opfText = await opfFile.async('text');
            isMachine = opfText.includes('ChSelect AI') || opfText.includes('machine-translation');
          }
        } catch (err) {
          console.warn('Could not check machine translation metadata from nested epub', err);
        }

        let manifestJson = null;
        const manifestEntry = Object.values(zip.files).find(
          (f) => !f.dir && /(^|\/)bilingual_manifest\.json$/i.test(f.name)
        );
        if (manifestEntry) {
          try {
            manifestJson = JSON.parse(await manifestEntry.async('text'));
          } catch (_) {}
        }

        const metadata = {
          sourceFileName: file.name,
          title: epubMetadata.title || baseTitle,
          author: epubMetadata.creator || 'Unknown Author',
          hasLcp: !!lcplData,
          cover: coverBlob,
          translationType: isMachine ? 'machine' : 'human',
          sourceLang: langInfo.sourceLang,
          targetLang: langInfo.targetLang,
          languagePair: langInfo.languagePair,
          isSample: Boolean(manifestJson?.isSample),
          sampleId: manifestJson?.sampleId || null,
          fullBookUrl: manifestJson?.isSample ? FULL_BOOK_URL : null,
        };

        updateProgress(resolvedTitle, 58, 'Saving book into Library...');
        await yieldUiFrame();
        const newBookId = await saveBook(metadata, epubBuffer, lcplData, mappingsDbBuffer);
        if (metadata.isSample) {
          try {
            await saveBookLocation(newBookId, { cfi: '', href: SAMPLE_START_HREF, pageIndex: 0 });
          } catch (_) {}
          ensureSampleEnFrDictionaryPreloaded().catch(() => {});
        }

        const hasEmbeddedAudio = Object.values(zip.files).some(
          (f) => !f.dir && /(^|\/)(audiobook\/sync\.json|audio\/manifest\.json)$/i.test(f.name)
        );
        if (hasEmbeddedAudio) {
          updateProgress(resolvedTitle, 64, 'Importing bundled audio tracks...');
          await yieldUiFrame();
          await importAudioClipsFromZip(newBookId, zip, (audioPct, statusMsg) => {
            const mappedPct = 64 + Math.round((Number(audioPct || 0) / 100) * 34);
            updateProgress(resolvedTitle, mappedPct, statusMsg || 'Importing bundled audio...');
          });
        } else {
          await importAudioClipsFromZip(newBookId, zip);
        }

        updateProgress(resolvedTitle, 100, '✓ Book added to your Library!');
        await loadBooks();
      }

      await new Promise((resolve) => setTimeout(resolve, 900));
    } catch (e) {
      console.error('Upload failed', e);
      alert('Failed to upload book bundle.');
    } finally {
      isUploadingRef.current = false;
      setIsUploading(false);
      setImportProgress({ active: false, mode: 'auto', title: '', percent: 0, statusText: '' });
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFileUpload = async (event) => {
    const files = event.target.files;
    if (!files || !files.length) return;
    await importBookFiles(files);
  };

  const hasDraggedFiles = (e) => {
    const types = e?.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes('Files');
  };

  const handleLibraryDragEnter = (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDraggingOver(true);
  };

  const handleLibraryDragOver = (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };

  const handleLibraryDragLeave = (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingOver(false);
    }
  };

  const handleLibraryDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingOver(false);
    const files = e?.dataTransfer?.files;
    if (files && files.length > 0) {
      await importBookFiles(files);
    }
  };

  const importBookFilesRef = useRef(importBookFiles);
  importBookFilesRef.current = importBookFiles;

  useEffect(() => {
    const onWinDragEnter = (e) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setIsDraggingOver(true);
    };
    const onWinDragOver = (e) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onWinDragLeave = (e) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) setIsDraggingOver(false);
    };
    const onWinDrop = (e) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current = 0;
      setIsDraggingOver(false);
      const files = e?.dataTransfer?.files;
      if (files && files.length > 0 && importBookFilesRef.current) {
        importBookFilesRef.current(files);
      }
    };
    window.addEventListener('dragenter', onWinDragEnter);
    window.addEventListener('dragover', onWinDragOver);
    window.addEventListener('dragleave', onWinDragLeave);
    window.addEventListener('drop', onWinDrop);
    return () => {
      window.removeEventListener('dragenter', onWinDragEnter);
      window.removeEventListener('dragover', onWinDragOver);
      window.removeEventListener('dragleave', onWinDragLeave);
      window.removeEventListener('drop', onWinDrop);
    };
  }, []);

  const handleDelete = async (e, id) => {
    e.stopPropagation();
    if (window.confirm("Are you sure you want to delete this book?")) {
      const targetBook = books.find((b) => b.id === id);
      if (isSampleBookRecord(targetBook)) {
        markSampleBookHandled('deleted');
      }
      await deleteBook(id);
      await loadBooks();
    }
  };

  useEffect(() => {
    if (selectedBookId === null) return;
    const onKeyDown = (ev) => {
      if (ev.key === "Escape") setSelectedBookId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedBookId]);

  const cancelBookLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const startBookLongPress = (bookId, clientX = 0, clientY = 0) => {
    cancelBookLongPress();
    longPressTriggeredRef.current = false;
    longPressStartPosRef.current = { x: clientX, y: clientY };
    longPressTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      lastLongPressTsRef.current = Date.now();
      setSelectedBookId((prev) => (prev === bookId ? null : bookId));
    }, 450);
  };

  const handleBookMoveCheck = (clientX, clientY) => {
    if (!longPressTimerRef.current) return;
    const dx = Math.abs(clientX - longPressStartPosRef.current.x);
    const dy = Math.abs(clientY - longPressStartPosRef.current.y);
    if (dx > 10 || dy > 10) cancelBookLongPress();
  };

  const handleExport = async (e, book) => {
    if (e && typeof e.stopPropagation === "function") e.stopPropagation();
    if (!book || exportingBookId) return;
    setExportingBookId(book.id);
    try {
      const bundle = await exportBookAsBeBundle(book.id, book);
      const outcome = await shareOrDownloadBeBundle(bundle.blob, bundle.filename, book.title || 'Bilingual Edition');
      if (outcome?.savedToDownloads) {
        const audioParts = [];
        if (bundle.audiobookTrackCount > 0) {
          audioParts.push(`${bundle.audiobookTrackCount} audiobook track${bundle.audiobookTrackCount === 1 ? '' : 's'}`);
        }
        if (bundle.audioCount > 0) {
          audioParts.push(`${bundle.audioCount} saved audio clips`);
        }
        const audioNote = audioParts.length > 0 ? ` (including ${audioParts.join(' & ')})` : '';
        alert(`✓ Saved "${bundle.filename}"${audioNote} to Download/BilingualEditions/`);
      }
      setSelectedBookId(null);
    } catch (err) {
      console.error("Export bundle error:", err);
      alert(`Failed to export book: ${err?.message || 'Unknown error'}`);
    } finally {
      setExportingBookId(null);
    }
  };

  const handleDeleteAll = async () => {
    if (books.length === 0) {
      alert("Your library is already empty.");
      return;
    }
    if (window.confirm("Are you sure you want to delete ALL books from your library shelf? This action cannot be undone.")) {
      const { deleteAllBooks } = await import('../db');
      await deleteAllBooks();
      await loadBooks();
    }
  };

  const [isExplorerOpen, setIsExplorerOpen] = useState(false);
  const [explorerCurrentPath, setExplorerCurrentPath] = useState('');
  const [explorerDirectory, setExplorerDirectory] = useState('ExternalStorage');
  const [explorerItems, setExplorerItems] = useState([]);
  const [explorerLoading, setExplorerLoading] = useState(false);
  const [explorerError, setExplorerError] = useState('');
  const [explorerShowAllFiles, setExplorerShowAllFiles] = useState(false);
  const [importingFileName, setImportingFileName] = useState('');
  const isExplorerOpenRef = useRef(false);
  const explorerCurrentPathRef = useRef('');

  useEffect(() => { isExplorerOpenRef.current = isExplorerOpen; }, [isExplorerOpen]);
  useEffect(() => {
    if (!isEinkApp) return;
    const prevBodyBg = document.body.style.backgroundColor;
    document.body.style.backgroundColor = '#ffffff';
    return () => { document.body.style.backgroundColor = prevBodyBg; };
  }, [isEinkApp]);
  useEffect(() => { explorerCurrentPathRef.current = explorerCurrentPath; }, [explorerCurrentPath]);

  const isBookFile = (name = '') => {
    const lower = name.toLowerCase();
    return lower.endsWith('.be') || lower.endsWith('.epub') || lower.endsWith('.zip');
  };

  const formatFileSize = (bytes) => {
    if (!bytes || typeof bytes !== 'number' || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const sortExplorerItems = (items) => {
    return items.sort((a, b) => {
      const aBook = a.type === 'file' && isBookFile(a.name);
      const bBook = b.type === 'file' && isBookFile(b.name);
      if (aBook && !bBook) return -1;
      if (!aBook && bBook) return 1;
      if (a.type === 'directory' && b.type !== 'directory') return -1;
      if (a.type !== 'directory' && b.type === 'directory') return 1;
      return a.name.localeCompare(b.name);
    });
  };

  const loadExplorerDirectory = async (path, dirName = 'ExternalStorage') => {
    setExplorerLoading(true);
    setExplorerError('');
    setExplorerCurrentPath(path);
    setExplorerDirectory(dirName);
    try {
      // 1. Try Native Java File Bridge if running inside Android App
      if (window.AndroidNativeFileBridge && typeof window.AndroidNativeFileBridge.listFolder === 'function') {
        const rawJson = window.AndroidNativeFileBridge.listFolder(path);
        const parsed = JSON.parse(rawJson || '[]');
        const items = sortExplorerItems(parsed.map(item => ({
          name: item.name,
          type: item.type === 'directory' ? 'directory' : 'file',
          size: item.size
        })));
        setExplorerItems(items);
        return items;
      }

      // 2. Web / Capacitor Fallback
      const { Filesystem, Directory } = await import('@capacitor/filesystem');
      try {
        await Filesystem.requestPermissions();
      } catch (pErr) {}

      const targetDir = Directory[dirName] || Directory.ExternalStorage;
      const res = await Filesystem.readdir({ path, directory: targetDir });

      if (res && Array.isArray(res.files)) {
        const items = sortExplorerItems(res.files.map(f => {
          const name = typeof f === 'string' ? f : f.name;
          let isDir = false;
          if (typeof f === 'object') {
            if (f.type === 'directory') isDir = true;
            else if (f.type === 'file') isDir = false;
            else if (f.size && f.size > 0) isDir = false;
            else isDir = !/\.[a-z0-9]{2,5}$/i.test(name);
          } else {
            isDir = !/\.[a-z0-9]{2,5}$/i.test(name);
          }
          return { name, type: isDir ? 'directory' : 'file', size: f?.size || 0, raw: f };
        }));
        setExplorerItems(items);
        return items;
      } else {
        setExplorerItems([]);
        return [];
      }
    } catch (err) {
      console.warn("Explorer read error:", err);
      setExplorerError(`Could not open folder "${path || 'All Storage'}".`);
      setExplorerItems([]);
      return [];
    } finally {
      setExplorerLoading(false);
    }
  };

  // Smart open: check zero-permission App Folder (USB) first, then common folders
  const openDeviceExplorer = async () => {
    const granted = checkNativeFilePermission();
    setHasFilePermission(granted);
    setIsExplorerOpen(true);
    setExplorerShowAllFiles(false);

    if (window.AndroidNativeFileBridge && typeof window.AndroidNativeFileBridge.listFolder === 'function') {
      const candidates = ['APP_FILES', 'Download', 'Books', 'Documents', 'DCIM'];
      for (const folder of candidates) {
        try {
          const raw = window.AndroidNativeFileBridge.listFolder(folder);
          const parsed = JSON.parse(raw || '[]');
          if (Array.isArray(parsed) && parsed.some(it => it.type !== 'directory' && isBookFile(it.name))) {
            await loadExplorerDirectory(folder, 'ExternalStorage');
            return;
          }
        } catch (_) {}
      }
      await loadExplorerDirectory('APP_FILES', 'ExternalStorage');
      return;
    }
    await loadExplorerDirectory('', 'ExternalStorage');
  };

  // Auto-refresh permission status & explorer contents when returning from Android Settings
  useEffect(() => {
    const handleResume = () => {
      const granted = checkNativeFilePermission();
      setHasFilePermission(granted);
      if (granted) {
        setShowPermissionPrompt(false);
        import('../services/AutoImportService').then(({ scanFolderForZips }) => {
          scanFolderForZips(() => loadBooks(), (prog) => setAutoScanProgress(prog));
        }).catch(() => {});
        if (isExplorerOpenRef.current) {
          loadExplorerDirectory(explorerCurrentPathRef.current, 'ExternalStorage');
        }
      }
    };
    const onVisChange = () => {
      if (document.visibilityState === 'visible') handleResume();
    };
    window.addEventListener('focus', handleResume);
    document.addEventListener('visibilitychange', onVisChange);
    let capListener = null;
    import('@capacitor/app').then(({ App }) => {
      App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) handleResume();
      }).then(handle => { capListener = handle; });
    }).catch(() => {});
    return () => {
      window.removeEventListener('focus', handleResume);
      document.removeEventListener('visibilitychange', onVisChange);
      if (capListener && typeof capListener.remove === 'function') capListener.remove();
    };
  }, []);

  const handleImportExplorerFile = async (itemName) => {
    if (isUploading) return;
    const fullPath = explorerCurrentPath ? `${explorerCurrentPath}/${itemName}` : itemName;
    {
      setImportingFileName(itemName);
      setIsUploading(true);
      try {
        let base64Str = null;

        if (window.AndroidNativeFileBridge && typeof window.AndroidNativeFileBridge.readFileBase64 === 'function') {
          const res = window.AndroidNativeFileBridge.readFileBase64(fullPath);
          if (res && res.startsWith('ERROR:')) {
            throw new Error(res);
          }
          base64Str = res;
        } else {
          const { Filesystem, Directory } = await import('@capacitor/filesystem');
          const fileContent = await Filesystem.readFile({
            path: fullPath,
            directory: Directory[explorerDirectory] || Directory.ExternalStorage
          });
          if (fileContent && fileContent.data) {
            base64Str = fileContent.data;
          }
        }

        if (base64Str) {
          const binaryStr = window.atob(base64Str);
          const len = binaryStr.length;
          const bytes = new Uint8Array(len);
          for (let i = 0; i < len; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
          }

          const { importLocalZipOrEpubBuffer } = await import('../services/AutoImportService');
          await importLocalZipOrEpubBuffer(bytes.buffer, itemName);
          await loadBooks();
          setIsExplorerOpen(false);
          alert(`✓ "${itemName}" successfully imported into your Library!`);
        }
      } catch (e) {
        console.error("Explorer file import error:", e);
        alert(`Failed to import "${itemName}". Error: ${e.message || 'Read error'}`);
      } finally {
        setIsUploading(false);
        setImportingFileName('');
      }
    }
  };

  const handleExplorerItemClick = async (item) => {
    if (item.type === 'directory') {
      const newPath = explorerCurrentPath ? `${explorerCurrentPath}/${item.name}` : item.name;
      loadExplorerDirectory(newPath, explorerDirectory);
    } else {
      handleImportExplorerFile(item.name);
    }
  };

  const handleExplorerGoUp = () => {
    if (!explorerCurrentPath || explorerCurrentPath === 'APP_FILES') return;
    const parts = explorerCurrentPath.split('/').filter(Boolean);
    parts.pop();
    const newPath = parts.join('/');
    loadExplorerDirectory(newPath, explorerDirectory);
  };

  const handleUrlImport = async (targetUrl) => {
    if (!targetUrl || !targetUrl.trim()) return;
    setIsUploading(true);
    setIsUrlModalOpen(false);

    try {
      let finalUrl = targetUrl.trim();
      if (finalUrl.includes('dropbox.com')) {
        finalUrl = finalUrl.replace('dl=0', 'dl=1');
      }
      const rawName = finalUrl.split('/').pop().split('?')[0] || 'imported_book.be';

      const resp = await fetch(finalUrl);
      if (!resp.ok) throw new Error(`HTTP error ${resp.status}`);
      const arrayBuffer = await resp.arrayBuffer();

      const { importLocalZipOrEpubBuffer } = await import('../services/AutoImportService');
      await importLocalZipOrEpubBuffer(arrayBuffer, rawName);
      await loadBooks();
      alert("✓ Book successfully imported from web link!");
    } catch (e) {
      console.error("URL Import failed", e);
      alert("Could not import book from link. Please make sure the URL points directly to a valid .be, .zip, or .epub file.");
    } finally {
      setIsUploading(false);
      setUrlInput('');
    }
  };

  return (
    <div
      className={`library-container ${isEinkApp ? 'eink-library' : ''} ${isDraggingOver ? 'drag-over-active' : ''}`}
    >
      {isDraggingOver && (
        <div className="library-drop-overlay" aria-live="polite">
          <div className="library-drop-overlay-card">
            <div className="library-drop-icon" aria-hidden="true">📚</div>
            <div className="library-drop-title">{t('library.drop_title')}</div>
            <div className="library-drop-subtitle">{t('library.drop_subtitle')}</div>
          </div>
        </div>
      )}
      <header
        className={`library-header ${isEinkApp ? '' : 'glass-panel library-header-web'}`}
        style={
          isEinkApp
            ? {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '14px 20px',
                gap: '12px',
                flexWrap: 'wrap',
                backgroundColor: '#ffffff',
                border: '2px solid #000000',
                borderRadius: '10px',
                boxShadow: 'none',
              }
            : {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                backgroundColor: '#EFECE4',
                border: '1px solid #18181B',
                borderRadius: '2px',
              }
        }
      >
        {(() => {
          const selectedBook = selectedBookId !== null ? books.find((b) => b.id === selectedBookId) : null;
          if (selectedBook) {
            const isExportingSelected = exportingBookId === selectedBook.id;
            return (
              <div className="library-selection-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                <button
                  type="button"
                  className="library-header-export-btn"
                  disabled={Boolean(exportingBookId)}
                  onClick={(e) => handleExport(e, selectedBook)}
                  title={`Export "${selectedBook.title || 'book'}"`}
                >
                  {isExportingSelected ? t('library.exporting') : t('library.export')}
                </button>
                <button
                  type="button"
                  className="library-header-deselect-btn"
                  onClick={() => setSelectedBookId(null)}
                  title="Cancel selection"
                  aria-label="Cancel selection"
                >
                  &times;
                </button>
              </div>
            );
          }
          return (
            <div
              className="library-banner-title"
              style={{
                fontFamily: isEinkApp ? 'inherit' : "'Newsreader', Georgia, serif",
                fontSize: isEinkApp ? '18px' : '1.35rem',
                fontWeight: isEinkApp ? 800 : 600,
                color: isEinkApp ? '#000000' : '#18181B',
                letterSpacing: '-0.01em',
                flexShrink: 0,
              }}
            >
              {t('library.title')}
            </div>
          );
        })()}

        {!isEinkApp ? (
          <div className="library-web-actions">
            <div className="library-pc-credits-bar" aria-label={t('credits.label')}>
              <span className="library-pc-credits-label">{t('credits.label')}:</span>
              {isAuthenticated ? (
                <>
                  <span className="library-pc-credits-val">
                    {aiCreditInfo && typeof aiCreditInfo.balance_usd === 'number'
                      ? formatAiCreditUsd(aiCreditInfo.balance_usd)
                      : '$0.00'}
                  </span>
                  <button
                    type="button"
                    className={`library-credits-sync-btn ${isSyncingAiCredit ? 'syncing' : ''}`}
                    onClick={() => onSyncAiCredit && onSyncAiCredit()}
                    disabled={isSyncingAiCredit}
                    title={t('credits.sync_title')}
                    aria-label={t('credits.sync_title')}
                  >
                    ↻
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="library-pc-signin-link"
                  onClick={() => onOpenSignIn && onOpenSignIn()}
                >
                  {t('credits.sign_in_short')}
                </button>
              )}
            </div>

            <button
              type="button"
              className="library-add-credits-btn"
              onClick={() => onAddAiCredits && onAddAiCredits()}
              disabled={isStartingCreditCheckout}
              title={isAuthenticated ? t('credits.add') : t('credits.sign_in_hint')}
            >
              <span>{isStartingCreditCheckout ? t('credits.opening') : t('credits.add')}</span>
            </button>

            <div className="library-upload-wrap" style={{ position: 'relative', display: 'inline-block' }}>
              <button
                type="button"
                className="btn upload-btn library-web-upload-btn"
                disabled={isUploading}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                <span className="upload-label-full">{isUploading ? t('library.importing') : t('library.upload_book')}</span>
                <span className="upload-label-short">{isUploading ? t('library.importing') : t('library.upload')}</span>
              </button>
              <input
                type="file"
                accept=".be,.zip,.epub,application/zip,application/epub+zip,application/x-zip-compressed,application/octet-stream,*/*"
                ref={fileInputRef}
                onChange={handleFileUpload}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: '100%',
                  opacity: 0,
                  cursor: 'pointer',
                  zIndex: 10,
                }}
              />
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
            {isEinkApp ? (
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={openDeviceExplorer}
                  disabled={isUploading}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '9px',
                    backgroundColor: '#ffffff',
                    color: '#000000',
                    border: '2.5px solid #000000',
                    boxShadow: '3px 3px 0px #000000',
                    borderRadius: '8px',
                    padding: '11px 18px',
                    fontWeight: 800,
                    fontSize: '15px',
                    letterSpacing: '0.01em',
                    cursor: 'pointer',
                    marginRight: hasNativeWifiTransfer ? '14px' : '0px',
                    marginBottom: '4px',
                  }}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#000000" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                  </svg>
                  <span>{isUploading ? t('library.importing') : t('library.device_explorer')}</span>
                </button>
                {hasNativeWifiTransfer && (
                  <button
                    type="button"
                    className="btn"
                    onClick={openWifiTransfer}
                    disabled={isUploading}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      backgroundColor: '#000000',
                      color: '#ffffff',
                      border: '2.5px solid #000000',
                      borderRadius: '8px',
                      padding: '11px 18px',
                      fontWeight: 800,
                      fontSize: '15px',
                      cursor: 'pointer',
                    }}
                  >
                    <span>{t('library.wifi_transfer')}</span>
                  </button>
                )}
              </>
            ) : (
              <div style={{ position: 'relative', display: 'inline-block' }}>
                <button
                  type="button"
                  className="btn upload-btn"
                  disabled={isUploading}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    backgroundColor: '#B44B2A',
                    color: '#FFFFFF',
                    border: '1px solid #B44B2A',
                    borderRadius: '8px',
                    padding: '9px 18px',
                    fontWeight: 600,
                    fontSize: '14px',
                    cursor: 'pointer',
                  }}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                  <span>{isUploading ? t('library.importing') : t('library.upload_book')}</span>
                </button>
                <input
                  type="file"
                  accept=".be,.zip,.epub,application/zip,application/epub+zip,application/x-zip-compressed,application/octet-stream,*/*"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '100%',
                    opacity: 0,
                    cursor: 'pointer',
                    zIndex: 10,
                  }}
                />
              </div>
            )}
          </div>
        )}
      </header>
      
      <main className="books-grid">
        {books.length === 0 ? (
          <div className="empty-state">
            <p>{t('library.empty_html')}</p>
          </div>
        ) : (
          books.map(book => {
            const bookAudio = audioStatsMap[String(book.id)];
            const hasSavedAudio = Boolean(bookAudio && bookAudio.clipCount > 0);
            const isSelected = selectedBookId === book.id;
            return (
              <div
                key={book.id}
                className={`book-card glass-panel ${isSelected ? 'selected' : ''}`}
                onMouseDown={(e) => {
                  if (Date.now() - lastTouchTsRef.current < 800) return;
                  if (e.button === 0) startBookLongPress(book.id, e.clientX, e.clientY);
                }}
                onMouseMove={(e) => handleBookMoveCheck(e.clientX, e.clientY)}
                onMouseUp={cancelBookLongPress}
                onMouseLeave={cancelBookLongPress}
                onTouchStart={(e) => {
                  lastTouchTsRef.current = Date.now();
                  const t = e.touches && e.touches[0];
                  startBookLongPress(book.id, t ? t.clientX : 0, t ? t.clientY : 0);
                }}
                onTouchMove={(e) => {
                  const t = e.touches && e.touches[0];
                  if (t) handleBookMoveCheck(t.clientX, t.clientY);
                }}
                onTouchEnd={() => {
                  lastTouchTsRef.current = Date.now();
                  cancelBookLongPress();
                }}
                onTouchCancel={cancelBookLongPress}
                onContextMenu={(e) => {
                  e.preventDefault();
                  cancelBookLongPress();
                  if (Date.now() - lastLongPressTsRef.current < 1000) {
                    return;
                  }
                  setSelectedBookId((prev) => (prev === book.id ? null : book.id));
                }}
                onClick={() => {
                  if (longPressTriggeredRef.current || Date.now() - lastLongPressTsRef.current < 800) {
                    longPressTriggeredRef.current = false;
                    return;
                  }
                  if (selectedBookId !== null) {
                    setSelectedBookId(isSelected ? null : book.id);
                    return;
                  }
                  onBookSelect(book.id);
                }}
              >
                <div className="book-cover">
                  {getCoverSrc(book.cover) ? (
                    <img 
                      src={getCoverSrc(book.cover)} 
                      alt={book.title} 
                      className="cover-img"
                    />
                  ) : (
                    <span className="cover-title">{book.title ? book.title.substring(0, 2) : "EP"}</span>
                  )}
                  {isSelected && <span className="book-selected-badge" aria-label="Selected">✓</span>}
                  {book.isSample && !isSelected && <span className="sample-book-badge">{t('library.sample')}</span>}
                  {book.hasLcp && <span className="lcp-badge">LCP</span>}
                  {book.translationType === 'machine' && !book.isSample && <span className="translation-type-badge">AI</span>}
                  {hasSavedAudio && (
                    <span
                      className="audio-cache-badge"
                      title="Synced audio available"
                      aria-label="Synced audio available"
                    >
                      <svg
                        width="19"
                        height="19"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                        <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                      </svg>
                    </span>
                  )}
                  {book.languagePair && (
                    <span
                      className="lang-pair-badge"
                      title={`Languages: ${book.languagePair}`}
                    >
                      {book.languagePair}
                    </span>
                  )}
                </div>
                <div className="book-info">
                  <h3 title={book.title}>{book.title}</h3>
                  <p>{book.author}</p>
                </div>
                <button className="delete-btn" title="Delete Book" onClick={(e) => handleDelete(e, book.id)} style={{ position: 'absolute', top: '8px', right: '8px', zIndex: 10 }}>
                  &times;
                </button>
              </div>
            );
          })
        )}
      </main>

      {/* Floating Glassmorphism Download Progress Modal */}
      {importProgress && importProgress.active && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          zIndex: 99999,
          backgroundColor: '#F7F5F0',
          backdropFilter: 'none',
          border: '1.5px solid #18181B',
          borderRadius: '2px',
          padding: '16px 20px',
          boxShadow: 'none',
          minWidth: '320px',
          maxWidth: '380px',
          color: '#18181B',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontWeight: 800, fontSize: '12px', color: '#B44B2A', letterSpacing: '0.5px' }}>
              {importProgress.mode === 'manual' ? '📚 IMPORTING BOOK' : '⚡ AUTO-IMPORTING BOOK'}
            </span>
            <span style={{ fontSize: '12px', color: '#B44B2A', fontWeight: 'bold', backgroundColor: '#EFECE4', padding: '2px 8px', borderRadius: '10px' }}>
              {importProgress.percent}%
            </span>
          </div>
          <div style={{ fontSize: '13px', fontWeight: 700, color: '#18181B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {importProgress.title}
          </div>
          <div style={{ fontSize: '11px', color: '#52525B' }}>
            {importProgress.statusText}
          </div>
          <div style={{ width: '100%', height: '6px', backgroundColor: '#EFECE4', border: '1px solid #D8D3C8', borderRadius: '2px', overflow: 'hidden' }}>
            <div style={{ width: `${importProgress.percent}%`, height: '100%', backgroundColor: '#B44B2A', transition: 'width 0.3s ease', boxShadow: 'none' }}></div>
          </div>
        </div>
      )}
      {/* Link Import Modal Overlay */}
      {isUrlModalOpen && (
        <div 
          onClick={() => setIsUrlModalOpen(false)}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(24, 24, 27, 0.56)',
            backdropFilter: 'none',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#F7F5F0',
              border: '1.5px solid #18181B',
              borderRadius: '2px',
              padding: '24px',
              maxWidth: '480px',
              width: '100%',
              boxShadow: 'none',
              color: '#18181B'
            }}
          >
            <h3 style={{ margin: '0 0 8px 0', color: '#B44B2A', display: 'flex', alignItems: 'center', gap: '8px' }}>
              🔗 Import Book from Link / URL
            </h3>
            <p style={{ fontSize: '13px', color: '#52525B', margin: '0 0 16px 0' }}>
              Paste a web download link to any <strong>.be</strong>, <strong>.zip</strong>, or <strong>.epub</strong> file (Google Drive share link, Dropbox link, or web URL).
            </p>
            <input 
              type="text" 
              placeholder="https://example.com/my_book.be"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              style={{
                width: '100%',
                padding: '12px 14px',
                borderRadius: '8px',
                border: '1px solid #18181B',
                backgroundColor: '#FFFFFF',
                color: '#18181B',
                fontSize: '14px',
                outline: 'none',
                marginBottom: '16px',
                boxSizing: 'border-box'
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button 
                onClick={() => setIsUrlModalOpen(false)}
                style={{
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: '1px solid #18181B',
                  backgroundColor: '#EFECE4',
                  color: '#52525B',
                  cursor: 'pointer',
                  fontWeight: 'bold'
                }}
              >
                Cancel
              </button>
              <button 
                onClick={() => handleUrlImport(urlInput)}
                disabled={!urlInput.trim()}
                style={{
                  padding: '8px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#B44B2A',
                  color: '#FFFFFF',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  opacity: !urlInput.trim() ? 0.5 : 1
                }}
              >
                Download & Import
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Auto-Import Loading Dialog */}
      {autoScanProgress.active && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            width: '100%',
            height: '100%',
            backgroundColor: 'rgba(0, 0, 0, 0.55)',
            zIndex: 100001,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div
            style={{
              backgroundColor: isEinkApp ? '#ffffff' : '#F7F5F0',
              fontFamily: isEinkApp ? 'inherit' : "'Newsreader', Georgia, serif",
                color: isEinkApp ? '#000000' : '#18181B',
              border: isEinkApp ? '3px solid #000000' : '1.5px solid #18181B',
              borderRadius: '2px',
              padding: '22px 24px',
              maxWidth: '420px',
              width: '100%',
              textAlign: 'left',
            }}
          >
            <div style={{ fontSize: '18px', fontWeight: 800, marginBottom: '8px' }}>
              Importing Books ({autoScanProgress.current} of {autoScanProgress.total})
            </div>
            <div style={{ fontSize: '14px', fontWeight: 600, marginBottom: '14px', wordBreak: 'break-word', lineHeight: 1.4 }}>
              Loading: <strong>{autoScanProgress.fileName}</strong>
            </div>
            <div
              style={{
                width: '100%',
                height: '10px',
                borderRadius: '5px',
                border: isEinkApp ? '1.5px solid #000000' : '1px solid #18181B',
                backgroundColor: isEinkApp ? '#ffffff' : '#EFECE4',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${autoScanProgress.total > 0 ? Math.round((autoScanProgress.current / autoScanProgress.total) * 100) : 0}%`,
                  height: '100%',
                  backgroundColor: isEinkApp ? '#000000' : '#B44B2A',
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* First-Open E-Ink File Permission Dialog */}
      {showPermissionPrompt && isEinkApp && !hasFilePermission && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            width: '100%',
            height: '100%',
            backgroundColor: 'rgba(0, 0, 0, 0.55)',
            zIndex: 100000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div
            style={{
              backgroundColor: '#ffffff',
              color: '#000000',
              border: '3px solid #000000',
              borderRadius: '2px',
              padding: '24px 22px',
              maxWidth: '460px',
              width: '100%',
              textAlign: 'left',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#000000" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                <line x1="12" y1="11" x2="12" y2="17" />
                <line x1="9" y1="14" x2="15" y2="14" />
              </svg>
              <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#000000' }}>
                Enable File Access
              </h2>
            </div>

            <p style={{ margin: '0 0 12px 0', fontSize: '15px', lineHeight: 1.5, color: '#000000', fontWeight: 500 }}>
              To find and import your .BE, EPUB, or ZIP books stored on this E-Ink reader, BilingualEdition needs permission to access your device files.
            </p>
            <p style={{ margin: '0 0 20px 0', fontSize: '14px', lineHeight: 1.5, color: '#000000' }}>
              Tap the button below to open System Settings, turn on <strong>All Files Access</strong>, then press Back to return to your Library.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <button
                type="button"
                onClick={() => {
                  if (window.AndroidNativeFileBridge && typeof window.AndroidNativeFileBridge.openAllFilesSettings === 'function') {
                    window.AndroidNativeFileBridge.openAllFilesSettings();
                  }
                }}
                style={{
                  width: '100%',
                  padding: '14px 18px',
                  backgroundColor: '#000000',
                  color: '#ffffff',
                  border: '2px solid #000000',
                  borderRadius: '8px',
                  fontSize: '16px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                Open File Permission Settings
              </button>
              <button
                type="button"
                onClick={() => {
                  permissionDismissedRef.current = true;
                  setShowPermissionPrompt(false);
                }}
                style={{
                  width: '100%',
                  padding: '11px 18px',
                  backgroundColor: '#ffffff',
                  color: '#000000',
                  border: '2px solid #000000',
                  borderRadius: '8px',
                  fontSize: '14px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Not Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Redesigned E-Ink Native Device Explorer Modal */}
      {isExplorerOpen && (() => {
        const visibleItems = explorerShowAllFiles
          ? explorerItems
          : explorerItems.filter(it => it.type === 'directory' || isBookFile(it.name));
        const bookCount = explorerItems.filter(it => it.type === 'file' && isBookFile(it.name)).length;
        const folderCount = explorerItems.filter(it => it.type === 'directory').length;
        const quickFolders = [
          { key: 'APP_FILES', label: 'App Folder (USB)' },
          { key: 'Download', label: 'Download' },
          { key: 'Books', label: 'Books' },
          { key: 'Documents', label: 'Documents' },
          { key: 'DCIM', label: 'DCIM' },
          { key: '', label: 'All Storage' },
        ];
        const breadcrumbText = explorerCurrentPath === 'APP_FILES'
          ? 'App Folder (Android/data/com.bilingualedition.reader/files)'
          : explorerCurrentPath?.startsWith('APP_FILES/')
            ? `App Folder / ${explorerCurrentPath.slice('APP_FILES/'.length).split('/').join(' / ')}`
            : explorerCurrentPath
              ? `Storage / ${explorerCurrentPath.split('/').join(' / ')}`
              : 'Storage (Root)';

        return (
          <div
            onClick={() => setIsExplorerOpen(false)}
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              width: '100%',
              height: '100%',
              backgroundColor: 'rgba(0, 0, 0, 0.55)',
              zIndex: 99999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '12px',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                backgroundColor: '#ffffff',
                color: '#000000',
                border: '2.5px solid #000000',
                borderRadius: '2px',
                maxWidth: '620px',
                width: '100%',
                height: '86vh',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
              }}
            >
              {/* Modal Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '2px solid #000000', backgroundColor: '#ffffff' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '19px', fontWeight: 800, color: '#000000' }}>
                    Device Explorer
                  </h3>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#000000', marginTop: '2px' }}>
                    {explorerLoading
                      ? 'Reading folder...'
                      : `${bookCount} ${bookCount === 1 ? 'book' : 'books'} · ${folderCount} ${folderCount === 1 ? 'folder' : 'folders'}`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsExplorerOpen(false)}
                  style={{
                    backgroundColor: '#ffffff',
                    color: '#000000',
                    border: '2px solid #000000',
                    borderRadius: '8px',
                    padding: '8px 14px',
                    fontSize: '14px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  Close
                </button>
              </div>

              {/* Permission Banner (if still disabled) */}
              {!hasFilePermission && window.AndroidNativeFileBridge && typeof window.AndroidNativeFileBridge.openAllFilesSettings === 'function' && (
                <div style={{ padding: '12px 18px', borderBottom: '2px solid #000000', backgroundColor: '#f3f4f6', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: '#000000', flex: 1, minWidth: '180px' }}>
                    File access permission is turned off. Enable it to view your books.
                  </div>
                  <button
                    type="button"
                    onClick={() => window.AndroidNativeFileBridge.openAllFilesSettings()}
                    style={{
                      padding: '9px 14px',
                      backgroundColor: '#000000',
                      color: '#ffffff',
                      border: '2px solid #000000',
                      borderRadius: '8px',
                      fontSize: '14px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    Enable Access
                  </button>
                </div>
              )}

              {/* Quick Folder Tabs */}
              <div style={{ display: 'flex', gap: '8px', padding: '10px 16px', borderBottom: '2px solid #000000', overflowX: 'auto', flexShrink: 0, backgroundColor: '#ffffff' }}>
                {quickFolders.map(tab => {
                  const isActive = explorerCurrentPath === tab.key;
                  return (
                    <button
                      key={tab.label}
                      type="button"
                      onClick={() => loadExplorerDirectory(tab.key, 'ExternalStorage')}
                      style={{
                        padding: '8px 14px',
                        borderRadius: '8px',
                        border: '2px solid #000000',
                        backgroundColor: isActive ? '#000000' : '#ffffff',
                        color: isActive ? '#ffffff' : '#000000',
                        fontSize: '14px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Breadcrumb + Up + Filter Bar */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '8px 16px', borderBottom: '1.5px solid #000000', backgroundColor: '#f8f9fa', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                  {explorerCurrentPath && (
                    <button
                      type="button"
                      onClick={handleExplorerGoUp}
                      style={{
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: '1.5px solid #000000',
                        backgroundColor: '#ffffff',
                        color: '#000000',
                        fontSize: '13px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      ← Up
                    </button>
                  )}
                  <span style={{ fontSize: '13px', fontWeight: 700, color: '#000000', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {breadcrumbText}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={() => setExplorerShowAllFiles(prev => !prev)}
                    style={{
                      padding: '5px 10px',
                      borderRadius: '6px',
                      border: '1.5px solid #000000',
                      backgroundColor: explorerShowAllFiles ? '#000000' : '#ffffff',
                      color: explorerShowAllFiles ? '#ffffff' : '#000000',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {explorerShowAllFiles ? 'All Files' : 'Books & Folders'}
                  </button>
                  <button
                    type="button"
                    onClick={() => loadExplorerDirectory(explorerCurrentPath, 'ExternalStorage')}
                    style={{
                      padding: '5px 10px',
                      borderRadius: '6px',
                      border: '1.5px solid #000000',
                      backgroundColor: '#ffffff',
                      color: '#000000',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Refresh
                  </button>
                </div>
              </div>

              {explorerError && (
                <div style={{ padding: '10px 16px', borderBottom: '1.5px solid #000000', backgroundColor: '#ffffff', color: '#000000', fontSize: '14px', fontWeight: 700 }}>
                  {explorerError}
                </div>
              )}

              {/* File & Folder List */}
              <div style={{ flex: 1, overflowY: 'auto', backgroundColor: '#ffffff' }}>
                {explorerLoading ? (
                  <div style={{ textAlign: 'center', padding: '48px 20px', fontSize: '16px', fontWeight: 700, color: '#000000' }}>
                    Loading folder...
                  </div>
                ) : visibleItems.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '40px 24px', color: '#000000' }}>
                    <div style={{ fontSize: '16px', fontWeight: 800, marginBottom: '10px' }}>
                      No books found in {explorerCurrentPath === 'APP_FILES' ? 'App Folder (USB)' : (explorerCurrentPath || 'this folder')}
                    </div>
                    <div style={{ fontSize: '14px', lineHeight: 1.5, maxWidth: '460px', margin: '0 auto 16px auto' }}>
                      Plug your device into a PC via USB and copy <strong>.be</strong>, <strong>.epub</strong>, or <strong>.zip</strong> files into:<br />
                      <code style={{ display: 'inline-block', marginTop: '6px', padding: '4px 8px', background: '#f3f4f6', border: '1px solid #000', fontSize: '12px', wordBreak: 'break-all' }}>
                        Android\data\com.bilingualedition.reader\files\
                      </code>
                    </div>
                    {hasNativeWifiTransfer && (
                      <button
                        type="button"
                        onClick={openWifiTransfer}
                        style={{
                          padding: '10px 18px',
                          backgroundColor: '#000000',
                          color: '#ffffff',
                          border: '2px solid #000000',
                          borderRadius: '8px',
                          fontSize: '14px',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        Or Transfer Wirelessly Over Local Wi-Fi
                      </button>
                    )}
                  </div>
                ) : (
                  visibleItems.map((item, idx) => {
                    const isDir = item.type === 'directory';
                    const isBook = !isDir && isBookFile(item.name);
                    const ext = !isDir && item.name.includes('.') ? item.name.split('.').pop().toUpperCase() : '';
                    const sizeStr = formatFileSize(item.size);
                    const isThisImporting = importingFileName === item.name;

                    return (
                      <div
                        key={`${item.name}-${idx}`}
                        onClick={() => isDir ? handleExplorerItemClick(item) : handleImportExplorerFile(item.name)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '12px',
                          padding: '13px 18px',
                          minHeight: '58px',
                          borderBottom: '1.5px solid #000000',
                          backgroundColor: '#ffffff',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0, flex: 1 }}>
                          {isDir ? (
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#000000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                            </svg>
                          ) : (
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#000000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                            </svg>
                          )}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontSize: '15px',
                                fontWeight: isBook || isDir ? 800 : 600,
                                color: '#000000',
                                lineHeight: 1.3,
                                wordBreak: 'break-word',
                              }}
                            >
                              {item.name}
                            </div>
                            {!isDir && (ext || sizeStr) && (
                              <div style={{ fontSize: '12px', fontWeight: 600, color: '#000000', marginTop: '3px' }}>
                                {[ext, sizeStr].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>

                        {isDir ? (
                          <span style={{ fontSize: '20px', fontWeight: 800, color: '#000000', flexShrink: 0, paddingLeft: '6px' }}>
                            ›
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isUploading}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleImportExplorerFile(item.name);
                            }}
                            style={{
                              padding: '8px 16px',
                              borderRadius: '8px',
                              border: '2px solid #000000',
                              backgroundColor: isBook ? '#000000' : '#ffffff',
                              color: isBook ? '#ffffff' : '#000000',
                              fontSize: '14px',
                              fontWeight: 800,
                              cursor: isUploading ? 'wait' : 'pointer',
                              flexShrink: 0,
                            }}
                          >
                            {isThisImporting ? 'Importing...' : 'Import'}
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Local Wi-Fi Book Transfer Modal (100% Home Network Only — Zero Cloud, Zero Storage Permissions) */}
      {isWifiTransferOpen && (
        <div
          onClick={closeWifiTransfer}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            width: '100vw',
            height: '100vh',
            boxSizing: 'border-box',
            backgroundColor: 'rgba(24, 24, 27, 0.58)',
            zIndex: 100000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#ffffff',
              color: '#000000',
              border: '2.5px solid #000000',
              borderRadius: '2px',
              maxWidth: '520px',
              width: '100%',
              maxHeight: '85vh',
              overflowY: 'auto',
              boxSizing: 'border-box',
              padding: '20px 18px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', paddingBottom: '12px', borderBottom: '2px solid #000000' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '19px', fontWeight: 800 }}>{t('wifi.title')}</h3>
                <div style={{ fontSize: '12px', fontWeight: 700, marginTop: '2px' }}>{t('wifi.subtitle')}</div>
              </div>
              <button
                type="button"
                onClick={closeWifiTransfer}
                style={{
                  backgroundColor: '#ffffff',
                  color: '#000000',
                  border: '2px solid #000000',
                  borderRadius: '8px',
                  padding: '6px 14px',
                  fontSize: '14px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {t('wifi.done')}
              </button>
            </div>

            {wifiTransferError ? (
              <div style={{ padding: '14px', border: '2px solid #000000', backgroundColor: '#f3f4f6', fontSize: '14px', fontWeight: 700, marginBottom: '14px' }}>
                {wifiTransferError}
              </div>
            ) : (
              <>
                <p style={{ fontSize: '14px', lineHeight: 1.5, margin: '0 0 12px 0' }}>
                  1. Connect your PC or phone to the <strong>same Wi-Fi network</strong> as this device.<br />
                  2. Open this address in your browser and drop your <strong>.be</strong>, <strong>.epub</strong>, or <strong>.zip</strong> books:
                </p>
                <div
                  style={{
                    padding: '16px 14px',
                    backgroundColor: '#f3f4f6',
                    border: '2px solid #000000',
                    borderRadius: '8px',
                    textAlign: 'center',
                    fontFamily: 'monospace',
                    fontSize: '20px',
                    fontWeight: 800,
                    letterSpacing: '0.02em',
                    wordBreak: 'break-all',
                    marginBottom: '14px',
                  }}
                >
                  {wifiTransferUrl || t('wifi.starting')}
                </div>
                <div style={{ fontSize: '13px', fontWeight: 700, marginBottom: '10px' }}>
                  {t('wifi.keep_open')}
                </div>
              </>
            )}

            {wifiReceivedFiles.length > 0 && (
              <div style={{ marginTop: '12px', borderTop: '1.5px solid #000000', paddingTop: '10px', maxHeight: '160px', overflowY: 'auto' }}>
                <div style={{ fontSize: '13px', fontWeight: 800, marginBottom: '6px' }}>{t('wifi.received')}</div>
                {wifiReceivedFiles.map((f, idx) => (
                  <div key={`${f.fileName}-${idx}`} style={{ fontSize: '13px', padding: '5px 0', borderBottom: '1px solid #d1d5db', display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                    <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.fileName}</span>
                    <span style={{ fontWeight: 800, flexShrink: 0 }}>{f.done ? t('wifi.added') : f.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
