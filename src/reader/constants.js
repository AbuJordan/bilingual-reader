/**
 * Reader configuration constants, slide-order helpers, and AI model catalogs.
 */

export const DEFAULT_TRANS_SLIDES = ['explain', 'human', 'machine'];
export const DEFAULT_DICT_SLIDES = ['dict', 'concordance', 'localdict', 'explain', 'inflect'];

export const TRANS_SLIDE_LABELS = {
  explain: 'Source Language Explanation',
  human: 'Professional Translation',
  machine: 'AI Translation',
};

export const DICT_SLIDE_LABELS = {
  dict: 'Example Sentences',
  concordance: 'Concordance',
  localdict: 'Dictionary (Offline)',
  explain: 'AI Context',
  inflect: 'Inflection',
};

export const DICT_TAB_SHORT_LABELS = {
  dict: 'Examples',
  concordance: 'Concord.',
  localdict: 'Dict',
  explain: 'AI',
  inflect: 'Inflect',
};

export const RTL_LANGUAGES = ['ar', 'he', 'fa', 'ur', 'ug', 'ps', 'yi', 'sd'];

export const LANGUAGE_NAMES = {
  en: 'English', eng: 'English',
  de: 'German', ger: 'German', deu: 'German',
  fr: 'French', fre: 'French', fra: 'French',
  es: 'Spanish', spa: 'Spanish',
  pt: 'Portuguese', por: 'Portuguese',
  nl: 'Dutch', dut: 'Dutch', nld: 'Dutch',
  it: 'Italian', ita: 'Italian',
  sv: 'Swedish', swe: 'Swedish',
  da: 'Danish', dan: 'Danish',
  hu: 'Hungarian', hun: 'Hungarian',
  fi: 'Finnish', fin: 'Finnish',
  zh: 'Chinese', chi: 'Chinese', zho: 'Chinese',
  pl: 'Polish', pol: 'Polish',
  ca: 'Catalan', cat: 'Catalan',
  ru: 'Russian', rus: 'Russian',
  tr: 'Turkish', tur: 'Turkish',
  ja: 'Japanese', jpn: 'Japanese',
  cy: 'Welsh', cym: 'Welsh', wel: 'Welsh',
  is: 'Icelandic', ice: 'Icelandic', isl: 'Icelandic',
  eu: 'Basque', eus: 'Basque', baq: 'Basque',
  el: 'Greek', gre: 'Greek', ell: 'Greek',
  ro: 'Romanian', rum: 'Romanian', ron: 'Romanian',
  nb: 'Norwegian', no: 'Norwegian', nor: 'Norwegian',
  id: 'Indonesian', ind: 'Indonesian',
  th: 'Thai', tha: 'Thai',
  ar: 'Arabic', ara: 'Arabic',
  gl: 'Galician', glg: 'Galician',
  hi: 'Hindi', hin: 'Hindi',
  hr: 'Croatian', hrv: 'Croatian',
  af: 'Afrikaans', afr: 'Afrikaans',
  vi: 'Vietnamese', vie: 'Vietnamese',
  cs: 'Czech', cze: 'Czech', ces: 'Czech',
  lt: 'Lithuanian', lit: 'Lithuanian',
  he: 'Hebrew', iw: 'Hebrew', heb: 'Hebrew',
};

export const TRANSLATION_MODELS = [
  { id: 'google/gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash Lite ($0.10/$0.40 per 1M)', short: 'Gemini 2.5 Flash Lite', inPerM: 0.10, outPerM: 0.40, supportsReasoning: true },
  { id: 'google/gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite ($0.30/$2.50 per 1M)', short: 'Gemini 3.5 Flash Lite', inPerM: 0.30, outPerM: 2.50, supportsReasoning: true },
  { id: 'google/gemini-3.7-flash', name: 'Gemini 3.7 Flash ($0.75/$3.75 per 1M)', short: 'Gemini 3.7 Flash', inPerM: 0.75, outPerM: 3.75, supportsReasoning: true },
  { id: 'deepseek/deepseek-chat', name: 'DeepSeek-V3 ($0.32/$0.89 per 1M)', short: 'DeepSeek-V3', inPerM: 0.32, outPerM: 0.89, supportsReasoning: false },
  { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Llama 3.3 70B ($0.59/$0.79 per 1M)', short: 'Llama 3.3 70B', inPerM: 0.59, outPerM: 0.79, supportsReasoning: false },
  { id: 'qwen/qwen-2.5-72b-instruct', name: 'Qwen 2.5 72B ($0.36/$0.40 per 1M)', short: 'Qwen 2.5 72B', inPerM: 0.36, outPerM: 0.40, supportsReasoning: false },
  { id: 'anthropic/claude-haiku-5.5', name: 'Claude Haiku 5.5 ($0.10/$0.50 per 1M)', short: 'Claude Haiku 5.5', inPerM: 0.10, outPerM: 0.50, supportsReasoning: false },
];

export const RETIRED_TRANSLATION_MODELS = {
  'google/gemini-2.5-flash': 'google/gemini-3.5-flash-lite',
  'anthropic/claude-3.5-haiku': 'anthropic/claude-haiku-5.5',
};

export const TTS_MODELS = [
  { id: 'openai/gpt-audio-mini', short: 'GPT Audio Mini', desc: 'Fast & natural voice (Recommended)', inPerM: 0.60, audioOutPerM: 20.00, estPerMin: 0.024 },
  { id: 'openai/gpt-audio', short: 'GPT Audio (HD)', desc: 'Highest studio voice quality', inPerM: 2.50, audioOutPerM: 64.00, estPerMin: 0.078 },
];

export const RETIRED_TTS_MODELS = {
  'openai/gpt-4o-mini-audio-preview': 'openai/gpt-audio-mini',
  'openai/gpt-4o-audio-preview': 'openai/gpt-audio',
};

export const normalizeSlideOrder = (order, fallback) => {
  if (!Array.isArray(order)) return [...fallback];
  const valid = order.filter((id) => fallback.includes(id));
  const unique = Array.from(new Set(valid));
  fallback.forEach((id) => {
    if (!unique.includes(id)) unique.push(id);
  });
  return unique;
};

export const getEffectiveTransOrder = (order, isAlreadyAi) => {
  const base = normalizeSlideOrder(order, DEFAULT_TRANS_SLIDES);
  return isAlreadyAi ? base.filter((id) => id !== 'machine') : base;
};

export const estimateModelLookupPricing = (m, reasoningEnabled) => {
  const inTokens = 250;
  const outTokens = (m.supportsReasoning && reasoningEnabled) ? 800 : 350;
  const costPerLookup = (inTokens * m.inPerM + outTokens * m.outPerM) / 1_000_000;
  const perCent = Math.max(1, Math.round(0.01 / Math.max(costPerLookup, 1e-7)));
  return {
    costPerLookup,
    perCent,
    effectiveOutLabel: (m.supportsReasoning && !reasoningEnabled)
      ? `${m.inPerM.toFixed(2)} in · ${m.outPerM.toFixed(2)} out / 1M (no thinking tokens)`
      : (m.supportsReasoning && reasoningEnabled)
        ? `${m.inPerM.toFixed(2)} in · ${m.outPerM.toFixed(2)} out / 1M (incl. thinking)`
        : `${m.inPerM.toFixed(2)} in · ${m.outPerM.toFixed(2)} out / 1M`,
  };
};
