/**
 * Pure language detection, OpenCC Chinese conversion, href normalization,
 * and DOM word extraction utilities for Reader.
 */

import * as OpenCC from 'opencc-js';
import { LANGUAGE_NAMES } from './constants';

const openCcCache = { s2t: null, t2s: null };

export const getOpenCcConverter = (variant) => {
  try {
    if (variant === 's2t') {
      if (!openCcCache.s2t && typeof OpenCC !== 'undefined' && OpenCC.Converter) {
        openCcCache.s2t = OpenCC.Converter({ from: 'cn', to: 'tw' });
      }
      return openCcCache.s2t;
    }
    if (variant === 't2s') {
      if (!openCcCache.t2s && typeof OpenCC !== 'undefined' && OpenCC.Converter) {
        openCcCache.t2s = OpenCC.Converter({ from: 'tw', to: 'cn' });
      }
      return openCcCache.t2s;
    }
  } catch (e) {
    console.warn('OpenCC Converter initialization error:', e);
  }
  return null;
};

export const applyChineseConversionToDoc = (doc, variant) => {
  if (!doc || !variant || variant === 'original') return;
  const converter = getOpenCcConverter(variant);
  if (!converter) return;

  try {
    const walker = doc.createTreeWalker(doc.body || doc, NodeFilter.SHOW_TEXT, null, false);
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.trim().length > 0) {
        const parentName = node.parentNode ? node.parentNode.nodeName.toLowerCase() : '';
        if (parentName !== 'script' && parentName !== 'style') {
          try {
            node.nodeValue = converter(node.nodeValue);
          } catch (_) {}
        }
      }
    }
  } catch (e) {
    console.warn('Chinese conversion failed:', e);
  }
};

export const normalizeHref = (href) => {
  if (!href) return '';
  return href.split('#')[0].split('?')[0].split('/').pop().toLowerCase() || '';
};

export const detectTextLanguage = (text) => {
  if (!text) return 'en';
  const textLower = text.toLowerCase();

  // Script-based detection for all non-Latin languages (prevents Hebrew, CJK, Russian, etc. from defaulting to 'en')
  if (/[\u0590-\u05FF]/.test(text)) return 'he';
  if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text)) return 'ar';
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(text)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  if (/[\u0370-\u03FF]/.test(text)) return 'el';
  if (/[\u0E00-\u0E7F]/.test(text)) return 'th';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';

  const stopWords = {
    en: ['the', 'and', 'of', 'to', 'a', 'in', 'is', 'that', 'it', 'he', 'was', 'for', 'on', 'are', 'as', 'with', 'his', 'they', 'i', 'be', 'you'],
    de: ['der', 'die', 'das', 'und', 'ist', 'in', 'zu', 'den', 'von', 'mit', 'sich', 'auf', 'nicht', 'eine', 'einen', 'ein', 'dem', 'es', 'ich', 'sie', 'er'],
    fr: ['le', 'la', 'les', 'et', 'en', 'un', 'une', 'est', 'dans', 'de', 'des', 'du', 'qui', 'que', 'pour', 'sur', 'je', 'vous', 'il'],
  };

  const words = textLower.match(/\b\w+\b/g) || [];
  if (words.length === 0) return 'en';

  const counts = { en: 0, de: 0, fr: 0 };
  for (const word of words) {
    if (stopWords.en.includes(word)) counts.en++;
    if (stopWords.de.includes(word)) counts.de++;
    if (stopWords.fr.includes(word)) counts.fr++;
  }

  let maxCount = 0;
  let detected = 'en';
  for (const lang of ['en', 'de', 'fr']) {
    if (counts[lang] > maxCount) {
      maxCount = counts[lang];
      detected = lang;
    }
  }
  return detected;
};

export const getLangName = (code = '') => {
  const key = String(code || '').toLowerCase().trim();
  return LANGUAGE_NAMES[key] || String(code || '').toUpperCase() || 'English';
};

export const stripHtmlForContext = (html = '') => {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2400);
};

/**
 * Extracts the exact tapped/long-pressed word (+ optional t_... element ID & lemma)
 * inside the Floating Translation popup.
 */
export const extractWordFromTransCard = (clientX, clientY, targetEl) => {
  try {
    const wEl = targetEl && targetEl.closest ? targetEl.closest('w') : null;
    if (wEl && wEl.textContent && wEl.textContent.trim()) {
      return {
        word: wEl.textContent.trim(),
        id: wEl.id || '',
        lemma: wEl.getAttribute('data-l') || '',
      };
    }
    let textNode = null;
    let offset = 0;
    if (document.caretRangeFromPoint) {
      const range = document.caretRangeFromPoint(clientX, clientY);
      if (range) {
        textNode = range.startContainer;
        offset = range.startOffset;
      }
    } else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(clientX, clientY);
      if (pos) {
        textNode = pos.offsetNode;
        offset = pos.offset;
      }
    }
    if (textNode) {
      const parentW = textNode.parentElement && textNode.parentElement.closest ? textNode.parentElement.closest('w') : null;
      if (parentW && parentW.textContent && parentW.textContent.trim()) {
        return {
          word: parentW.textContent.trim(),
          id: parentW.id || '',
          lemma: parentW.getAttribute('data-l') || '',
        };
      }
      if (textNode.nodeType === 3) {
        const txt = textNode.textContent || '';
        const isWordChar = (ch) => /[\p{L}\p{M}\p{N}'’-]/u.test(ch);
        let start = Math.min(offset, Math.max(0, txt.length - 1));
        if (start > 0 && !isWordChar(txt[start]) && isWordChar(txt[start - 1])) start--;
        if (!isWordChar(txt[start])) return null;
        let end = start;
        while (start > 0 && isWordChar(txt[start - 1])) start--;
        while (end < txt.length && isWordChar(txt[end])) end++;
        const word = txt.slice(start, end).trim();
        return word ? { word, id: '', lemma: '' } : null;
      }
    }
  } catch (_) {}
  return null;
};
