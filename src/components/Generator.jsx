import React, { useState, useRef } from 'react';
import JSZip from 'jszip';
import ePub from 'epubjs';
import { saveBook } from '../db';
import './Generator.css';

export default function Generator({ onBack, onImportComplete }) {
  // File inputs
  const [sourceFile, setSourceFile] = useState(null);
  const [translationFile, setTranslationFile] = useState(null);

  // Settings
  const [machineTranslation, setMachineTranslation] = useState(false);
  const [splitDb, setSplitDb] = useState(true);
  const [targetLanguage, setTargetLanguage] = useState('de');
  const [openrouterKey, setOpenrouterKey] = useState('');
  const [openrouterModel, setOpenrouterModel] = useState('google/gemini-3.5-flash-lite');
  const [customModel, setCustomModel] = useState('');
  
  // Deployment Settings
  const [backendUrl, setBackendUrl] = useState('https://bilingual-epub-generator-622300804783.us-central1.run.app');
  const [secretKey, setSecretKey] = useState('_7Ubp5:vY7u~!EszL}4e');

  // Alignment data
  const [sourceData, setSourceData] = useState(null);
  const [translationData, setTranslationData] = useState(null);
  const [draggedIndex, setDraggedIndex] = useState(null);

  // Processing state
  const [step, setStep] = useState('upload'); // 'upload', 'align', 'processing', 'success', 'error'
  const [progressMsg, setProgressMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [zipDownloadUrl, setZipDownloadUrl] = useState(null);
  const [zipFileName, setZipFileName] = useState('');
  const [createdBookId, setCreatedBookId] = useState(null);

  const fileInputSrcRef = useRef(null);
  const fileInputTransRef = useRef(null);

  // Parse files for alignment matrix
  const handleGenerateMatrix = async () => {
    if (!sourceFile || (!machineTranslation && !translationFile)) {
      alert("Please select the required EPUB files.");
      return;
    }

    setStep('processing');
    setProgressMsg("Uploading books to Cloud Run for parsing...");
    setErrorMsg('');

    try {
      const formData = new FormData();
      formData.append('source_epub', sourceFile);
      if (machineTranslation) {
        formData.append('machine_translation', 'true');
        formData.append('target_language', targetLanguage);
      } else {
        formData.append('translation_epub', translationFile);
      }

      const headers = {};
      if (secretKey) {
        headers['Authorization'] = `Bearer ${secretKey}`;
      }

      const response = await fetch(`${backendUrl}/process-both`, {
        method: 'POST',
        headers: headers,
        body: formData
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(errText || `Failed to process files (Status: ${response.status})`);
      }

      const data = await response.json();
      
      // Initialize chapter selection states
      const srcChapters = (data.source.chapters || []).map(ch => ({ ...ch, selected: true }));
      const transChapters = (data.translation.chapters || []).map(ch => ({ ...ch, selected: true }));

      setSourceData({ ...data.source, chapters: srcChapters });
      setTranslationData({ ...data.translation, chapters: transChapters });
      setStep('align');
    } catch (err) {
      console.error(err);
      setErrorMsg(err.message || "Failed to generate alignment matrix.");
      setStep('error');
    }
  };

  // Toggle selection state
  const handleToggleSelect = (type, index) => {
    if (type === 'source') {
      const updated = [...sourceData.chapters];
      updated[index].selected = !updated[index].selected;
      setSourceData({ ...sourceData, chapters: updated });
    } else {
      const updated = [...translationData.chapters];
      updated[index].selected = !updated[index].selected;
      setTranslationData({ ...translationData, chapters: updated });
    }
  };

  // Drag and Drop ordering functions
  const handleDragStart = (e, index) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e) => {
    e.preventDefault();
  };

  const handleDrop = (e, index) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === index) return;

    const list = [...translationData.chapters];
    const [moved] = list.splice(draggedIndex, 1);
    list.splice(index, 0, moved);
    setTranslationData({ ...translationData, chapters: list });
    setDraggedIndex(null);
  };

  const handleDeselectAll = () => {
    setSourceData({
      ...sourceData,
      chapters: sourceData.chapters.map(ch => ({ ...ch, selected: false }))
    });
    setTranslationData({
      ...translationData,
      chapters: translationData.chapters.map(ch => ({ ...ch, selected: false }))
    });
  };

  const handleRemoveRed = () => {
    setSourceData({
      ...sourceData,
      chapters: sourceData.chapters.filter(ch => ch.selected)
    });
    setTranslationData({
      ...translationData,
      chapters: translationData.chapters.filter(ch => ch.selected)
    });
  };

  // Compile final alignment
  const handleProcessChapters = async () => {
    const selectedSrc = sourceData.chapters.filter(ch => ch.selected);
    const selectedTrans = translationData.chapters.filter(ch => ch.selected);

    if (machineTranslation) {
      if (!openrouterKey.trim()) {
        alert("OpenRouter API Key is required for machine translation.");
        return;
      }
    } else {
      if (selectedSrc.length !== selectedTrans.length) {
        alert(`Mismatch: You have selected ${selectedSrc.length} source chapters and ${selectedTrans.length} translation chapters. They must match 1-to-1.`);
        return;
      }
    }

    // Keep step as 'select-chapters' so UI selection view remains active
    setProgressMsg("Aligning text segments and compiling bilingual EPUB...");
    setErrorMsg('');

    try {
      const formData = new FormData();
      formData.append('source_epub', sourceFile);
      if (machineTranslation) {
        formData.append('machine_translation', 'true');
        formData.append('openrouter_key', openrouterKey.trim());
        formData.append('openrouter_model', openrouterModel === 'custom' ? customModel.trim() : openrouterModel);
        formData.append('target_language', targetLanguage);
      } else {
        formData.append('translation_epub', translationFile);
      }

      formData.append('split_db', splitDb ? 'true' : 'false');

      // Build sequential alignment config
      const alignmentConfig = [];
      const pairCount = Math.min(selectedSrc.length, selectedTrans.length);
      for (let i = 0; i < pairCount; i++) {
        alignmentConfig.push({
          source: selectedSrc[i],
          translation: selectedTrans[i],
          status: 'aligned'
        });
      }
      formData.append('alignment', JSON.stringify(alignmentConfig));

      const headers = {};
      if (secretKey) {
        headers['Authorization'] = `Bearer ${secretKey}`;
      }

      // Attach FCM Push token to formData BEFORE posting to server
      try {
        const { alignmentManager } = await import('../services/AlignmentManager');
        const fcmToken = await alignmentManager.getFcmToken();
        if (fcmToken) {
          formData.append('fcm_token', fcmToken);
        }
      } catch (aErr) {}

      const response = await fetch(`${backendUrl}/process-chapters`, {
        method: 'POST',
        headers: headers,
        body: formData
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(errText || `Server alignment failed (Status: ${response.status})`);
      }

      const resData = await response.json();
      const jobId = resData.job_id;
      console.log(`✓ Job submitted successfully. Job ID: ${jobId}`);

      // Register job in AlignmentManager for background tracking
      try {
        const { alignmentManager } = await import('../services/AlignmentManager');
        alignmentManager.addJob({
          jobId,
          title: sourceFile ? sourceFile.name.replace('.epub', '') : 'Aligned Book',
          status: 'processing'
        });
      } catch (aErr) {}

      // Keep chapter selection view active, notify user, and return cleanly
      setStep('align');
      alert("The alignment job has been sent. It will load in your library when it's complete.");
      return;

      const pollJob = () => {
        return new Promise((resolve, reject) => {
          let pollCount = 0;
          const pollInterval = setInterval(async () => {
            try {
              pollCount++;
              const statusRes = await fetch(`${backendUrl}/job-status/${jobId}`, {
                headers: headers
              });
              
              if (statusRes.status === 404) {
                console.warn(`Job ${jobId} status closed on server (404). Stopping polling.`);
                clearInterval(pollInterval);
                resolve({ status: 'completed', download_url: `/download/${jobId}` });
                return;
              }

              if (!statusRes.ok) {
                console.warn(`Polling response ${statusRes.status}`);
                if (pollCount > 60) {
                  clearInterval(pollInterval);
                  reject(new Error(`Polling timed out after 8 minutes.`));
                }
                return;
              }
              
              const statusData = await statusRes.json();
              if (statusData.status === "processing") {
                setProgressMsg(statusData.message || `Aligning segments (${statusData.progress || 15}%)...`);
              } else if (statusData.status === "completed") {
                clearInterval(pollInterval);
                resolve(statusData);
              } else if (statusData.status === "failed") {
                clearInterval(pollInterval);
                reject(new Error(statusData.message || "Alignment failed on the server."));
              }
            } catch (err) {
              console.error("Error polling job status:", err);
            }
          }, 8000);
        });
      };

      const jobResult = await pollJob();
      setProgressMsg("Bilingual bundle compiled! Fetching download...");

      const downloadUrl = `${backendUrl}${jobResult.download_url}`;
      const zipResp = await fetch(downloadUrl, { headers: headers });
      if (!zipResp.ok) {
        throw new Error(`Failed to download aligned bundle from server (Status: ${zipResp.status})`);
      }
      const zipBlob = await zipResp.blob();
      const zip = await JSZip.loadAsync(zipBlob);

      // Extract files from bundle zip
      const epubFile = Object.values(zip.files).find(f => f.name.endsWith('.epub'));
      const dbFiles = Object.values(zip.files).filter(f => f.name.endsWith('.db'));
      const lcplFile = Object.values(zip.files).find(f => f.name.endsWith('.lcpl'));

      if (!epubFile) {
        throw new Error("Could not find generated EPUB inside the aligned bundle.");
      }

      const epubBuffer = await epubFile.async('arraybuffer');
      let mappingsDbBuffer = null;
      let lcplData = null;

      if (dbFiles.length > 0) {
        const chapterDbs = dbFiles.filter(f => f.name.includes('_c'));
        if (chapterDbs.length > 0) {
          const chaptersMap = {};
          for (const cdb of chapterDbs) {
            const match = cdb.name.match(/_c(\d+)\.db$/);
            if (match) {
              chaptersMap[`c${match[1]}`] = await cdb.async('arraybuffer');
            }
          }
          mappingsDbBuffer = { isSplit: true, chapters: chaptersMap };
        } else {
          mappingsDbBuffer = await dbFiles[0].async('arraybuffer');
        }
      }

      if (lcplFile) {
        const lcplText = await lcplFile.async('text');
        lcplData = JSON.parse(lcplText);
      }

      // Metadata & Cover Extraction from ORIGINAL sourceFile (guarantees intact cover)
      let title = sourceFile.name.replace('.epub', ' (Bilingual)');
      let author = 'Unknown Author';
      let coverDataUrl = null;

      // Primary cover search: Original sourceFile EPUB selected by user
      if (sourceFile) {
        try {
          const srcZip = await JSZip.loadAsync(sourceFile);
          const opfEntry = Object.values(srcZip.files).find(f => f.name.endsWith('.opf'));
          if (opfEntry) {
            const opfText = await opfEntry.async('text');
            const titleMatch = opfText.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i);
            if (titleMatch && titleMatch[1]) title = titleMatch[1].trim();

            const creatorMatch = opfText.match(/<dc:creator[^>]*>([^<]+)<\/dc:creator>/i);
            if (creatorMatch && creatorMatch[1]) author = creatorMatch[1].trim();
          }

          const imageFiles = Object.values(srcZip.files).filter(f => !f.dir && /\.(jpg|jpeg|png|webp|gif)$/i.test(f.name));
          if (imageFiles.length > 0) {
            imageFiles.sort((a, b) => {
              const aCover = a.name.toLowerCase().includes('cover');
              const bCover = b.name.toLowerCase().includes('cover');
              if (aCover && !bCover) return -1;
              if (!aCover && bCover) return 1;
              return 0;
            });
            const targetEntry = imageFiles[0];
            const base64Str = await targetEntry.async('base64');
            const ext = targetEntry.name.split('.').pop().toLowerCase();
            const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
            coverDataUrl = `data:${mime};base64,${base64Str}`;
            console.log(`✓ Cover image extracted from original sourceFile (${targetEntry.name}, base64 length: ${base64Str.length})`);
          }
        } catch (srcCoverErr) {
          console.warn("sourceFile cover extraction warning:", srcCoverErr);
        }
      }

      // Fallback cover search: Generated EPUB archive
      if (!coverDataUrl) {
        try {
          const epubZip = await JSZip.loadAsync(epubBuffer);
          const coverEntry = Object.values(epubZip.files).find(f => 
            !f.dir && /\.(jpg|jpeg|png|webp|gif)$/i.test(f.name)
          );
          if (coverEntry) {
            const coverBase64 = await coverEntry.async('base64');
            const ext = coverEntry.name.split('.').pop().toLowerCase();
            const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
            coverDataUrl = `data:${mime};base64,${coverBase64}`;
          }
        } catch (extractErr) {
          console.warn("epubBuffer cover extraction warning:", extractErr);
        }
      }

      const finalMetadata = {
        title,
        author,
        hasLcp: !!lcplData,
        cover: coverDataUrl,
        translationType: machineTranslation ? 'machine' : 'human'
      };

      setProgressMsg("Saving book to library...");
      const bookId = await saveBook(finalMetadata, epubBuffer, lcplData, mappingsDbBuffer);
      console.log(`✓ Book saved to IndexedDB library with ID: ${bookId}`);

      // Save 2nd backup copy to public Download & Documents folders
      try {
        const fileBase = sourceFile.name.replace('.epub', '');
        const backupFileName = `aligned_${fileBase}_bundle.zip`;

        // Method 1: Trigger Download Manager Stream (Saves directly to public /Download/ folder)
        try {
          const blobUrl = window.URL.createObjectURL(zipBlob);
          const dlAnchor = document.createElement('a');
          dlAnchor.href = blobUrl;
          dlAnchor.download = backupFileName;
          dlAnchor.style.display = 'none';
          document.body.appendChild(dlAnchor);
          dlAnchor.click();
          setTimeout(() => {
            document.body.removeChild(dlAnchor);
            window.URL.revokeObjectURL(blobUrl);
          }, 1000);
          console.log(`✓ Triggered Download Manager stream for ${backupFileName}`);
        } catch (dlErr) {
          console.warn("Download Manager stream warning:", dlErr);
        }

        // Method 2: Native Capacitor Filesystem Writer
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        try {
          await Filesystem.requestPermissions();
        } catch (pErr) {}

        const base64Data = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result.split(',')[1]);
          reader.readAsDataURL(zipBlob);
        });

        // Write to public Download folder
        try {
          await Filesystem.writeFile({
            path: `Download/${backupFileName}`,
            data: base64Data,
            directory: Directory.ExternalStorage,
            recursive: true
          });
          console.log(`✓ Saved backup copy to Download/${backupFileName}`);
        } catch (e1) {
          try {
            await Filesystem.writeFile({
              path: `Documents/${backupFileName}`,
              data: base64Data,
              directory: Directory.ExternalStorage,
              recursive: true
            });
            console.log(`✓ Saved backup copy to Documents/${backupFileName}`);
          } catch (e2) {
            try {
              await Filesystem.writeFile({
                path: backupFileName,
                data: base64Data,
                directory: Directory.Documents,
                recursive: true
              });
              console.log(`✓ Saved backup copy to Documents directory`);
            } catch (e3) {}
          }
        }
      } catch (e) {
        console.warn("Filesystem backup copy warning:", e);
      }

      // Send download confirmation ACK to server for zero-retention purging
      try {
        if (jobId) {
          await fetch(`${backendUrl}/api/alignment/confirm-receipt`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ job_id: jobId, status: 'success' })
          });
          console.log(`✓ Sent download receipt confirmation ACK for job ${jobId}`);
        }
      } catch (e) {
        console.warn("Receipt confirmation warning:", e);
      }

      // Trigger Native Android OS Local Notification (visible from any app or home screen)
      (async () => {
        try {
          const { LocalNotifications } = await import('@capacitor/local-notifications');
          await LocalNotifications.createChannel({
            id: 'bilingual_notifications',
            name: 'Bilingual Reader Notifications',
            description: 'Notifications for completed book alignments',
            importance: 5,
            visibility: 1,
            sound: null,
            vibration: true
          });
          await LocalNotifications.requestPermissions();
          await LocalNotifications.schedule({
            notifications: [
              {
                title: "Alignment Complete! 📚",
                body: `"${finalMetadata.title}" has been aligned and added to your library shelf.`,
                id: Math.floor(Math.random() * 100000) + 1,
                channelId: 'bilingual_notifications',
                schedule: { at: new Date(Date.now() + 500) }
              }
            ]
          });
          console.log("✓ Native Android notification scheduled successfully.");
        } catch (notifErr) {
          console.warn("Native LocalNotification warning:", notifErr);
          if (typeof Notification !== "undefined" && Notification.permission === "granted") {
            new Notification("Alignment Complete! 📚", {
              body: `"${finalMetadata.title}" has been aligned and added to your library shelf.`
            });
          }
        }
      })();

      // Automatically transition to opening the book in the Reader (or Library)
      const resetForm = () => {
        setStep('upload');
        setSourceFile(null);
        setTranslationFile(null);
        setSourceData(null);
        setTranslationData(null);
        setProgressMsg('');
        setErrorMsg('');
      };

      if (onImportComplete) {
        resetForm();
        onImportComplete(bookId);
      } else {
        setStep('success');
      }

    } catch (err) {
      console.error(err);
      setErrorMsg(err.message || "Failed to compile bilingual book.");
      setStep('error');
    }
  };

  return (
    <div className="generator-container">
      <header className="generator-header glass-panel">
        <button className="btn back-btn" onClick={onBack}>&larr; Back to Library</button>
        <h1>Generate Bilingual EPUB</h1>
      </header>

      <main className="generator-main">
        {step === 'upload' && (
          <div className="upload-view glass-panel">
            <h2>Select E-books for Alignment</h2>
            
            <div className="input-grid">
              <div className="upload-box" onClick={() => fileInputSrcRef.current.click()}>
                <span className="box-icon">📖</span>
                <h3>Source Book</h3>
                <p>{sourceFile ? sourceFile.name : "Select raw EPUB file (Original)"}</p>
                <input 
                  type="file" 
                  ref={fileInputSrcRef} 
                  accept=".epub" 
                  style={{ display: 'none' }}
                  onChange={(e) => setSourceFile(e.target.files[0])}
                />
              </div>

              {!machineTranslation && (
                <div className="upload-box" onClick={() => fileInputTransRef.current.click()}>
                  <span className="box-icon">🌐</span>
                  <h3>Translation Book</h3>
                  <p>{translationFile ? translationFile.name : "Select translated EPUB file"}</p>
                  <input 
                    type="file" 
                    ref={fileInputTransRef} 
                    accept=".epub" 
                    style={{ display: 'none' }}
                    onChange={(e) => setTranslationFile(e.target.files[0])}
                  />
                </div>
              )}
            </div>

            <div className="settings-section">
              <div className="toggle-row">
                <input 
                  type="checkbox" 
                  id="mt-toggle" 
                  checked={machineTranslation} 
                  onChange={(e) => setMachineTranslation(e.target.checked)}
                />
                <label htmlFor="mt-toggle">Translate using OpenRouter AI (No translation file required)</label>
              </div>

              <div className="toggle-row">
                <input 
                  type="checkbox" 
                  id="split-db" 
                  checked={splitDb} 
                  onChange={(e) => setSplitDb(e.target.checked)}
                />
                <label htmlFor="split-db">Split database per chapter (Recommended for 2GB e-ink devices)</label>
              </div>

              {machineTranslation && (
                <div className="mt-subpanel">
                  <div className="input-field">
                    <label>Target Language:</label>
                    <select value={targetLanguage} onChange={(e) => setTargetLanguage(e.target.value)}>
                      <option value="de">German</option>
                      <option value="fr">French</option>
                      <option value="ar">Arabic</option>
                      <option value="es">Spanish</option>
                      <option value="en">English</option>
                    </select>
                  </div>

                  <div className="input-field">
                    <label>OpenRouter API Key:</label>
                    <input 
                      type="password" 
                      placeholder="sk-or-v1-..." 
                      value={openrouterKey} 
                      onChange={(e) => setOpenrouterKey(e.target.value)}
                    />
                  </div>

                  <div className="input-field">
                    <label>Translation Model:</label>
                    <select value={openrouterModel} onChange={(e) => setOpenrouterModel(e.target.value)}>
                      <option value="google/gemini-2.5-flash-lite">google/gemini-2.5-flash-lite</option>
                      <option value="google/gemini-3.5-flash-lite">google/gemini-3.5-flash-lite</option>
                      <option value="google/gemini-3.7-flash">google/gemini-3.7-flash</option>
                      <option value="meta-llama/llama-3.3-70b-instruct">meta-llama/llama-3.3-70b-instruct</option>
                      <option value="qwen/qwen-2.5-72b-instruct">qwen/qwen-2.5-72b-instruct</option>
                      <option value="deepseek/deepseek-chat">deepseek/deepseek-chat</option>
                      <option value="custom">-- Custom model --</option>
                    </select>
                  </div>

                  {openrouterModel === 'custom' && (
                    <div className="input-field">
                      <label>Custom Model Name:</label>
                      <input 
                        type="text" 
                        placeholder="e.g. meta-llama/llama-3.1-405b" 
                        value={customModel} 
                        onChange={(e) => setCustomModel(e.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            <button 
              className="btn action-btn" 
              onClick={handleGenerateMatrix}
              disabled={!sourceFile || (!machineTranslation && !translationFile)}
            >
              Parse Books & Align Chapters &rarr;
            </button>
          </div>
        )}

        {step === 'align' && (
          <div className="align-view glass-panel">
            <h2>Verify Chapter Alignments</h2>
            <p className="subtitle">Drag chapters on the right to reorder. Toggle selection (green = align, red = skip).</p>

            <div className="alignment-actions">
              <button className="btn warning-btn" onClick={handleDeselectAll}>Deselect All</button>
              <button className="btn warning-btn" onClick={handleRemoveRed}>Remove Skipped</button>
            </div>

            <div className="matrix-columns">
              <div className="matrix-col">
                <h3>Source Book Chapters ({sourceData.chapters.length})</h3>
                <div className="chapter-list">
                  {sourceData.chapters.map((ch, idx) => (
                    <div 
                      key={ch.id} 
                      className={`chapter-card ${ch.selected ? 'active' : 'inactive'}`}
                      onClick={() => handleToggleSelect('source', idx)}
                    >
                      <h4>{ch.title || `Chapter ${idx + 1}`}</h4>
                      <span className="slug">{ch.slug}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="matrix-col">
                <h3>Translation Book Chapters ({translationData.chapters.length})</h3>
                <div className="chapter-list">
                  {translationData.chapters.map((ch, idx) => (
                    <div 
                      key={ch.id} 
                      className={`chapter-card draggable ${ch.selected ? 'active' : 'inactive'}`}
                      draggable
                      onDragStart={(e) => handleDragStart(e, idx)}
                      onDragOver={handleDragOver}
                      onDrop={(e) => handleDrop(e, idx)}
                      onClick={() => handleToggleSelect('translation', idx)}
                    >
                      <h4>{ch.title || `Chapter ${idx + 1}`}</h4>
                      <span className="slug">{ch.slug}</span>
                      <span className="drag-handle">☰</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <button className="btn action-btn compile-btn" onClick={handleProcessChapters}>
              Compile & Download Bilingual Book &rarr;
            </button>
          </div>
        )}

        {step === 'processing' && (
          <div className="loading-view glass-panel">
            <div className="spinner"></div>
            <h2>Processing Alignment</h2>
            <p className="progress-msg">{progressMsg}</p>
            <p className="info-text">Note: Alignment includes SentenceTransformer embedding calculations and tokenization and can take a few minutes for large books.</p>
          </div>
        )}

        {step === 'success' && (
          <div className="success-view glass-panel">
            <span className="success-icon">✓</span>
            <h2>Alignment Complete!</h2>
            <p>Your bilingual e-book has been compiled and saved to your browser's IndexedDB library.</p>
            
            <div className="success-actions" style={{ display: 'flex', gap: '15px', justifyContent: 'center', marginTop: '25px', marginBottom: '10px', flexWrap: 'wrap' }}>
              {zipDownloadUrl && (
                <a 
                  href={zipDownloadUrl} 
                  download={zipFileName}
                  className="btn action-btn" 
                  style={{ background: '#B44B2A', color: '#FFFFFF', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 'bold' }}
                >
                  💾 Download ZIP Bundle
                </a>
              )}
              <button 
                className="btn action-btn" 
                onClick={() => onImportComplete(createdBookId)}
                style={{ background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', color: 'white', display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 'bold' }}
              >
                📖 Open in Reader
              </button>
              <button 
                className="btn action-btn" 
                onClick={() => {
                  setStep('upload');
                  setSourceFile(null);
                  setTranslationFile(null);
                  setSourceData(null);
                  setTranslationData(null);
                  setProgressMsg('');
                  setErrorMsg('');
                }}
                style={{ background: 'rgba(255, 255, 255, 0.1)', color: 'white', border: '1px solid rgba(255, 255, 255, 0.2)', display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 'bold' }}
              >
                ➕ Start New Alignment
              </button>
            </div>
          </div>
        )}

        {step === 'error' && (
          <div className="error-view glass-panel">
            <span className="error-icon">⚠️</span>
            <h2>Alignment Failed</h2>
            <p className="error-msg">{errorMsg}</p>
            <button className="btn action-btn" onClick={() => setStep('upload')}>&larr; Try Again</button>
          </div>
        )}
      </main>
    </div>
  );
}
