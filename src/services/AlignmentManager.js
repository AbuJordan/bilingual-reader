/**
 * AlignmentManager.js
 * Persistent background alignment manager that handles:
 * - Persistent Job Sync & localStorage state across tab switches / app restarts
 * - Polling active jobs with exponential backoff & 404 auto-stop
 * - Auto-importing completed alignments into IndexedDB Library & Documents
 */

import { saveBook } from '../db';
import JSZip from 'jszip';

const JOBS_STORAGE_KEY = 'bilingual_active_jobs';

const PROHIBITED_JOB_IDS = new Set([
  "job_20260801_195429_source",
  "job_20260801_200710_Potter_Peter_Rabbit_en_decrypted",
  "job_20260801_202731_Potter_Peter_Rabbit_en_decrypted",
  "job_20260801_213437_Potter_Peter_Rabbit_en_decrypted",
  "job_20260802_144109_Potter_Peter_Rabbit_de_decrypted",
  "job_20260802_145415_Harry_Potter_und_der_Orden_des_-_J_K_Rowling",
  "job_20260802_172425_Harry_Potter_und_der_Orden_des_-_J_K_Rowling",
  "job_20260802_180752_Harry_Potter_and_the_Order_of_t_-_J_K_Rowling",
  "job_20260802_185951_Harry_Potter_and_the_Order_of_t_-_J_K_Rowling",
  "job_20260802_192033_Harry_Potter_und_der_Orden_des_-_J_K_Rowling",
  "job_20260802_200917_Potter_Peter_Rabbit_de_decrypted",
  "job_20260802_205005_Potter_Peter_Rabbit_de_decrypted"
]);

class AlignmentManager {
  constructor() {
    this.listeners = new Set();
    this.progressListeners = new Set();
    this.activeJobs = this.loadSavedJobs();
    this.importProgress = { active: false, title: '', percent: 0, statusText: '' };
  }

  subscribeProgress(listener) {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  notifyProgress(progress) {
    this.importProgress = { ...this.importProgress, ...progress };
    for (const listener of this.progressListeners) {
      try {
        listener(this.importProgress);
      } catch (e) {}
    }
  }

  loadSavedJobs() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(JOBS_STORAGE_KEY);
        const jobs = raw ? JSON.parse(raw) : [];
        const validJobs = jobs.filter(j => j && j.jobId && !PROHIBITED_JOB_IDS.has(j.jobId));
        return validJobs.map(j => ({ ...j, importing: false }));
      }
    } catch (e) {}
    return [];
  }

  saveJobs() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify(this.activeJobs));
      }
    } catch (e) {}
    this.notifyListeners();
  }

  async getFcmToken() {
    return null;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notifyListeners() {
    for (const listener of this.listeners) {
      try {
        listener(this.activeJobs);
      } catch (e) {}
    }
  }

  getJobs() {
    return this.activeJobs;
  }

  addJob(jobData) {
    const existingIdx = this.activeJobs.findIndex(j => j.jobId === jobData.jobId);
    if (existingIdx >= 0) {
      this.activeJobs[existingIdx] = { ...this.activeJobs[existingIdx], ...jobData };
    } else {
      this.activeJobs.push({
        ...jobData,
        dateCreated: new Date().toISOString(),
        status: jobData.status || 'processing'
      });
    }
    this.saveJobs();
  }

  updateJob(jobId, patch) {
    const job = this.activeJobs.find(j => j.jobId === jobId);
    if (job) {
      Object.assign(job, patch);
      this.saveJobs();
    }
  }

  removeJob(jobId) {
    this.activeJobs = this.activeJobs.filter(j => j.jobId !== jobId);
    this.saveJobs();
  }

  async syncJobsWithServer(backendUrl, secretKey) {
    const authHeaders = secretKey ? { 'Authorization': `Bearer ${secretKey}` } : {};
    try {
      const { clearImportedUrls } = await import('./AutoImportService');
      clearImportedUrls();
    } catch (cErr) {}

    // 1. Sync ONLY active jobs explicitly initiated by the user in this app
    for (const job of [...this.activeJobs]) {
      if (!job.jobId || PROHIBITED_JOB_IDS.has(job.jobId)) {
        continue;
      }

      if (job.status === 'processing') {
        try {
          const res = await fetch(`${backendUrl}/job-status/${job.jobId}`, { headers: authHeaders });
          if (res.ok) {
            const data = await res.json();
            if (data.status === 'completed') {
              const rawUrl = data.download_url ? (data.download_url.startsWith('http') ? data.download_url : `${backendUrl}${data.download_url}`) : null;
              const downloadUrl = rawUrl ? encodeURI(decodeURI(rawUrl)) : null;
              this.updateJob(job.jobId, {
                status: 'completed',
                downloadUrl: downloadUrl
              });
              if (downloadUrl) {
                this.autoImportJob(job.jobId, downloadUrl, job.title);
              }
            } else if (data.status === 'failed') {
              this.updateJob(job.jobId, {
                status: 'failed',
                error: data.message || 'Alignment failed on server'
              });
            }
          }
        } catch (err) {
          console.warn(`[SyncJobs] Poll check for ${job.jobId} error:`, err);
        }
      } else if (job.status === 'completed' && job.downloadUrl && !job.imported) {
        this.autoImportJob(job.jobId, encodeURI(decodeURI(job.downloadUrl)), job.title);
      }
    }
    return 0;
  }

  async autoImportJob(jobId, downloadUrl, defaultTitle, force = false) {
    let job = this.activeJobs.find(j => j.jobId === jobId);
    if (!job) {
      this.addJob({ jobId, title: defaultTitle, status: 'completed', downloadUrl });
      job = this.activeJobs.find(j => j.jobId === jobId);
    }
    if (job && job.importing && !force) return null;
    this.updateJob(jobId, { importing: true });

    this.notifyProgress({ active: true, title: defaultTitle || 'Bilingual Book', percent: 10, statusText: 'Connecting to Cloud Engine...' });

    try {
      const { importAlignedZipBundle } = await import('./AutoImportService');
      const bookId = await importAlignedZipBundle(
        downloadUrl, 
        defaultTitle || 'Bilingual Book', 
        jobId, 
        null,
        (percent, statusText) => {
          this.notifyProgress({ active: true, title: defaultTitle || 'Bilingual Book', percent, statusText });
        }
      );
      console.log(`✓ Auto-imported completed background job '${jobId}' into Library with book ID: ${bookId}`);
      this.updateJob(jobId, { imported: true, bookId: bookId, importing: false });
      this.removeJob(jobId);
      this.notifyProgress({ active: true, title: defaultTitle || 'Bilingual Book', percent: 100, statusText: '✓ Saved to Library & Documents folder!' });
      setTimeout(() => {
        this.notifyProgress({ active: false });
      }, 3000);
      return bookId;
    } catch (importErr) {
      console.warn(`Auto-import error for job '${jobId}':`, importErr);
      this.updateJob(jobId, { importing: false, imported: false });
      this.notifyProgress({ active: false });
      throw importErr;
    }
  }
}

export const alignmentManager = new AlignmentManager();
