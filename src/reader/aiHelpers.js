/**
 * Stateless AI prompt, caching, domain-context scanning, and <hl> HTML sanitization helpers.
 */

import { LANGUAGE_NAMES, TRANSLATION_MODELS } from './constants';

export const getCacheKey = (word, sourceLang, type) => {
  return `bli_cache_${sourceLang.toLowerCase()}_${word.toLowerCase().trim()}_${type}`;
};

export const getCachedItem = (word, sourceLang, type) => {
  try {
    return localStorage.getItem(getCacheKey(word, sourceLang, type));
  } catch (_) {
    return null;
  }
};

export const setCachedItem = (word, sourceLang, type, value) => {
  try {
    localStorage.setItem(getCacheKey(word, sourceLang, type), value);
  } catch (_) {
    // Silent catch for localStorage quota limits
  }
};

export const buildAiChatPayload = (messages, activeModelId, reasoningOn = false) => {
  const modelId = activeModelId || 'google/gemini-2.5-flash-lite';
  const modelMeta = TRANSLATION_MODELS.find((m) => m.id === modelId);
  const payload = { model: modelId, messages };
  if (modelMeta?.supportsReasoning && !reasoningOn) {
    payload.reasoning = { enabled: false };
  }
  return payload;
};

export const makeExplanationPrompt = (word, context, sourceLang) => {
  const srcLangCode = (sourceLang || 'de').toLowerCase();
  const langName =
    LANGUAGE_NAMES[srcLangCode] ||
    (srcLangCode === 'ar'
      ? 'Arabic'
      : srcLangCode === 'fr'
        ? 'French'
        : srcLangCode === 'es'
          ? 'Spanish'
          : 'German');
  return `Explain the meaning of the word "${word}" in the following context: "${context}".
The explanation must be:
1. Written STRICTLY and ENTIRELY in ${langName} (${srcLangCode}). Do NOT write in English unless the source language itself is English.
2. Extremely brief, simple, and direct (under 15 words total max). Keep it punchy!
3. Focus solely on the meaning in context.
4. Do NOT include any grammatical analysis, parts of speech, declensions, tips, or introductory text. Output ONLY the simple ${langName} explanation.`;
};

/**
 * Safely converts an AI translation response containing optional `<hl>...</hl>`
 * markers into XSS-escaped HTML with `<span class="highlight-active">...</span>`.
 */
export const formatHighlightedTranslationHtml = (resultText) => {
  const escapeHtml = (str) =>
    String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const hlTokens = [];
  const withPlaceholders = String(resultText || '').replace(/<hl>([\s\S]*?)<\/hl>/gi, (_, inner) => {
    const idx = hlTokens.length;
    hlTokens.push(inner);
    return `@@BE_HL_${idx}@@`;
  });

  let safeHtml = escapeHtml(withPlaceholders);
  hlTokens.forEach((inner, idx) => {
    safeHtml = safeHtml.replace(
      `@@BE_HL_${idx}@@`,
      `<span class="highlight-active">${escapeHtml(inner)}</span>`
    );
  });
  return safeHtml;
};

export const scanMesoContextForDomain = (target, domainIndex) => {
  const t0 = performance.now();
  const parentSpan = target.closest('span.src') || target.closest('span.trans');
  if (!parentSpan) return { domain: 'general', sentenceText: target.textContent };

  const searchSentence = (span) => {
    if (!span || !domainIndex) return null;
    const wElements = span.querySelectorAll('w');
    for (const el of wElements) {
      const word = el.textContent.toLowerCase().replace(/[.,\/#!$%\^&\*;:{}=\-_`~()]/g, '').trim();
      if (domainIndex.has(word)) {
        return domainIndex.get(word);
      }
    }
    return null;
  };

  // 1. Check current sentence
  let domain = searchSentence(parentSpan);

  // 2. Check previous sentence sibling
  if (!domain && parentSpan.previousElementSibling) {
    domain = searchSentence(parentSpan.previousElementSibling);
  }

  // 3. Check next sentence sibling
  if (!domain && parentSpan.nextElementSibling) {
    domain = searchSentence(parentSpan.nextElementSibling);
  }

  const t1 = performance.now();
  console.log(`[Systems Engine] scanMesoContextForDomain took ${(t1 - t0).toFixed(3)}ms. Domain:`, domain);

  return {
    domain: domain || 'general',
    sentenceText: parentSpan.textContent,
  };
};
