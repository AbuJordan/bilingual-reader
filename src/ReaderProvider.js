import ePub from 'epubjs';
import { decryptAES256CBC, unlockContentKey } from './lcpCrypto';

export class ReaderProvider {
  constructor(arrayBuffer, lcpl, userKeyHex) {
    this.arrayBuffer = arrayBuffer;
    this.lcpl = lcpl;
    this.userKeyHex = userKeyHex;
    this.contentKeyHex = null;
    this.encryptedFiles = new Set();
    this.book = null;
  }

  async loadBook() {
    if (this.lcpl && this.userKeyHex) {
      this.contentKeyHex = unlockContentKey(this.lcpl, this.userKeyHex);
      if (!this.contentKeyHex) {
        throw new Error("Invalid User Key. Decryption failed.");
      }
    }

    // Initialize epub.js with the ArrayBuffer
    this.book = ePub(this.arrayBuffer);
    
    // Wait for the archive to be loaded (JSZip parses the directory)
    await this.book.opened;

    if (this.contentKeyHex) {
      // 1. Load encryption.xml to find which files are encrypted
      try {
        const encryptionXmlContent = await this.book.archive.getText('META-INF/encryption.xml');
        if (encryptionXmlContent) {
          const parser = new DOMParser();
          const xmlDoc = parser.parseFromString(encryptionXmlContent, "text/xml");
          const cipherDataURIs = xmlDoc.querySelectorAll('CipherData > CipherReference');
          
          cipherDataURIs.forEach(node => {
            const uri = node.getAttribute('URI');
            if (uri) {
              this.encryptedFiles.add(uri);
            }
          });
        }
      } catch (e) {
        // No encryption.xml found, or failed to parse.
        console.warn("Could not load encryption.xml", e);
      }

      // 2. Intercept archive methods to decrypt on the fly
      this.interceptArchive();
    }

    return this.book;
  }

  interceptArchive() {
    const archive = this.book.archive;

    // Save original methods
    const originalGetBlob = archive.getBlob.bind(archive);
    const originalGetText = archive.getText.bind(archive);
    const originalGetBase64 = archive.getBase64.bind(archive);

    // Override getBlob
    archive.getBlob = async (url, mimeType) => {
      // url might have a leading slash in epubjs, depending on version
      const checkUrl = url.replace(/^\//, ''); 
      const blob = await originalGetBlob(url, mimeType);
      
      if (this.encryptedFiles.has(checkUrl)) {
        const arrayBuffer = await blob.arrayBuffer();
        const decryptedBuffer = decryptAES256CBC(arrayBuffer, this.contentKeyHex);
        return new Blob([decryptedBuffer], { type: mimeType });
      }
      return blob;
    };

    // Override getText
    archive.getText = async (url) => {
      const checkUrl = url.replace(/^\//, '');
      if (this.encryptedFiles.has(checkUrl)) {
        const blob = await archive.getBlob(url); // This will call our overridden getBlob
        return await blob.text();
      }
      return await originalGetText(url);
    };

    // Override getBase64
    archive.getBase64 = async (url) => {
      const checkUrl = url.replace(/^\//, '');
      if (this.encryptedFiles.has(checkUrl)) {
        const blob = await archive.getBlob(url);
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result.split(',')[1]);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      }
      return await originalGetBase64(url);
    };
  }
}
