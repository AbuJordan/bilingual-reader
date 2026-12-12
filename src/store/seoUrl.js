// Shared Bilingual SEO URL, Multilingual Metadata & Country-Localized Dropdown Helpers

export const LANG_META = {
  eng: { slug: "english", bcp47: "en", en: "English", native: "English", phrase: "Bilingual Ebook" },
  spa: { slug: "spanish", bcp47: "es", en: "Spanish", native: "Español", phrase: "Libro Electrónico Bilingüe" },
  fra: { slug: "french", bcp47: "fr", en: "French", native: "Français", phrase: "Livre Numérique Bilingue" },
  fre: { slug: "french", bcp47: "fr", en: "French", native: "Français", phrase: "Livre Numérique Bilingue" },
  deu: { slug: "german", bcp47: "de", en: "German", native: "Deutsch", phrase: "Zweisprachiges E-Book" },
  ger: { slug: "german", bcp47: "de", en: "German", native: "Deutsch", phrase: "Zweisprachiges E-Book" },
  ita: { slug: "italian", bcp47: "it", en: "Italian", native: "Italiano", phrase: "Ebook Bilingue" },
  por: { slug: "portuguese", bcp47: "pt", en: "Portuguese", native: "Português", phrase: "Ebook Bilíngue" },
  rus: { slug: "russian", bcp47: "ru", en: "Russian", native: "Русский", phrase: "Двуязычная электронная книга" },
  ara: { slug: "arabic", bcp47: "ar", en: "Arabic", native: "العربية", phrase: "كتاب إلكتروني ثنائي اللغة" },
  ar:  { slug: "arabic", bcp47: "ar", en: "Arabic", native: "العربية", phrase: "كتاب إلكتروني ثنائي اللغة" },
  zho: { slug: "chinese", bcp47: "zh", en: "Chinese", native: "中文", phrase: "双语电子书" },
  chi: { slug: "chinese", bcp47: "zh", en: "Chinese", native: "中文", phrase: "双语电子书" },
  jpn: { slug: "japanese", bcp47: "ja", en: "Japanese", native: "日本語", phrase: "バイリンガル電子書籍" },
  kor: { slug: "korean", bcp47: "ko", en: "Korean", native: "한국어", phrase: "이중언어 전자책" },
  fin: { slug: "finnish", bcp47: "fi", en: "Finnish", native: "Suomi", phrase: "Kaksikielinen e-kirja" },
  nld: { slug: "dutch", bcp47: "nl", en: "Dutch", native: "Nederlands", phrase: "Tweetalig e-book" },
  dut: { slug: "dutch", bcp47: "nl", en: "Dutch", native: "Nederlands", phrase: "Tweetalig e-book" },
  pol: { slug: "polish", bcp47: "pl", en: "Polish", native: "Polski", phrase: "Dwujęzyczny e-book" },
  swe: { slug: "swedish", bcp47: "sv", en: "Swedish", native: "Svenska", phrase: "Tvåspråkig e-bok" },
  tur: { slug: "turkish", bcp47: "tr", en: "Turkish", native: "Türkçe", phrase: "İki Dilli E-Kitap" },
  nor: { slug: "norwegian", bcp47: "no", en: "Norwegian", native: "Norsk", phrase: "Tospråklig e-bok" },
  dan: { slug: "danish", bcp47: "da", en: "Danish", native: "Dansk", phrase: "Tosproget e-bog" },
  ell: { slug: "greek", bcp47: "el", en: "Greek", native: "Ελληνικά", phrase: "Δίγλωσσο ηλεκτρονικό βιβλίο" },
  gre: { slug: "greek", bcp47: "el", en: "Greek", native: "Ελληνικά", phrase: "Δίγλωσσο ηλεκτρονικό βιβλίο" },
  heb: { slug: "hebrew", bcp47: "he", en: "Hebrew", native: "עברית", phrase: "ספר אלקטרוני דו-לשוני" },
  hin: { slug: "hindi", bcp47: "hi", en: "Hindi", native: "हिन्दी", phrase: "द्विभाषी ई-बुक" },
  hi:  { slug: "hindi", bcp47: "hi", en: "Hindi", native: "हिन्दी", phrase: "द्विभाषी ई-बुक" },
  ces: { slug: "czech", bcp47: "cs", en: "Czech", native: "Čeština", phrase: "Dvojjazyčná e-kniha" },
  cze: { slug: "czech", bcp47: "cs", en: "Czech", native: "Čeština", phrase: "Dvojjazyčná e-kniha" },
  hun: { slug: "hungarian", bcp47: "hu", en: "Hungarian", native: "Magyar", phrase: "Kétnyelvű e-könyv" },
  ron: { slug: "romanian", bcp47: "ro", en: "Romanian", native: "Română", phrase: "E-book bilingv" },
  rum: { slug: "romanian", bcp47: "ro", en: "Romanian", native: "Română", phrase: "E-book bilingv" },
  ukr: { slug: "ukrainian", bcp47: "uk", en: "Ukrainian", native: "Українська", phrase: "Двомовна електронна книга" },
  vie: { slug: "vietnamese", bcp47: "vi", en: "Vietnamese", native: "Tiếng Việt", phrase: "Sách điện tử song ngữ" },
  vi:  { slug: "vietnamese", bcp47: "vi", en: "Vietnamese", native: "Tiếng Việt", phrase: "Sách điện tử song ngữ" },
  ind: { slug: "indonesian", bcp47: "id", en: "Indonesian", native: "Bahasa Indonesia", phrase: "E-book Dwibahasa" },
  cat: { slug: "catalan", bcp47: "ca", en: "Catalan", native: "Català", phrase: "Llibre electrònic bilingüe" },
  tha: { slug: "thai", bcp47: "th", en: "Thai", native: "ไทย", phrase: "อีบุ๊กสองภาษา" },
  th:  { slug: "thai", bcp47: "th", en: "Thai", native: "ไทย", phrase: "อีบุ๊กสองภาษา" },
  cy:  { slug: "welsh", bcp47: "cy", en: "Welsh", native: "Cymraeg", phrase: "E-lyfr Dwyieithog" },
  ice: { slug: "icelandic", bcp47: "is", en: "Icelandic", native: "Íslenska", phrase: "Tvítyngd rafbók" },
  eu:  { slug: "basque", bcp47: "eu", en: "Basque", native: "Euskara", phrase: "Liburu elektroniko elebiduna" },
  gl:  { slug: "galician", bcp47: "gl", en: "Galician", native: "Galego", phrase: "Libro electrónico bilingüe" },
  hr:  { slug: "croatian", bcp47: "hr", en: "Croatian", native: "Hrvatski", phrase: "Dvojezična e-knjiga" },
  af:  { slug: "afrikaans", bcp47: "af", en: "Afrikaans", native: "Afrikaans", phrase: "Tweetalige e-boek" },
  lt:  { slug: "lithuanian", bcp47: "lt", en: "Lithuanian", native: "Lietuvių", phrase: "Dvikalbė el. knyga" },
};

const SLUG_TO_ISO = {
  english: "eng", spanish: "spa", french: "fre", german: "ger", italian: "ita",
  portuguese: "por", russian: "rus", arabic: "ara", chinese: "chi", japanese: "jpn",
  korean: "kor", finnish: "fin", dutch: "dut", polish: "pol", swedish: "swe",
  turkish: "tur", norwegian: "nor", danish: "dan", greek: "gre", hebrew: "heb",
  hindi: "hi", czech: "cze", hungarian: "hun", romanian: "rum", ukrainian: "ukr",
  vietnamese: "vi", indonesian: "ind", catalan: "cat", thai: "th", welsh: "cy",
  icelandic: "ice", basque: "eu", galician: "gl", croatian: "hr", afrikaans: "af",
  lithuanian: "lt",
};

// Top 5 pinned native languages (always first in dropdown, in this exact order)
const TOP_NATIVE_SLUGS = ["english", "spanish", "german", "hindi", "portuguese"];

export function normalizeLangIso(iso) {
  const k = String(iso || "").toLowerCase().trim();
  if (k === "ar") return "ara";
  return k || "eng";
}

export function getLangMeta(iso) {
  const k = normalizeLangIso(iso);
  return LANG_META[k] || { slug: k, bcp47: k, en: k.toUpperCase(), native: k.toUpperCase(), phrase: "Bilingual Ebook" };
}

export function getLocalizedLanguageLabel(iso, locale = "en") {
  const meta = getLangMeta(iso);
  try {
    if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function" && meta.bcp47) {
      const dn = new Intl.DisplayNames([locale || "en"], { type: "language" });
      const label = dn.of(meta.bcp47);
      if (label && label.toLowerCase() !== meta.bcp47.toLowerCase()) {
        return label.charAt(0).toUpperCase() + label.slice(1);
      }
    }
  } catch (_) {}
  return meta.en || String(iso || "").toUpperCase();
}

export function sortNativeLanguages(langList = [], locale = "en") {
  const unique = [];
  const seen = new Set();
  for (const raw of langList) {
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    unique.push(raw);
  }

  const pinned = [];
  const rest = [];
  for (const code of unique) {
    const slug = getLangMeta(code).slug;
    const pinIdx = TOP_NATIVE_SLUGS.indexOf(slug);
    if (pinIdx !== -1) {
      pinned.push({ code, pinIdx });
    } else {
      rest.push({ code, label: getLocalizedLanguageLabel(code, locale) });
    }
  }

  pinned.sort((a, b) => a.pinIdx - b.pinIdx);
  rest.sort((a, b) => a.label.localeCompare(b.label, locale || "en", { sensitivity: "base" }));

  return [...pinned.map((x) => x.code), ...rest.map((x) => x.code)];
}

export function parseLangPairSlug(langPairSlug) {
  const parts = String(langPairSlug || "").toLowerCase().split("-").filter(Boolean);
  if (parts.length !== 2) return null;
  const iso1 = SLUG_TO_ISO[parts[0]] || (LANG_META[parts[0]] ? normalizeLangIso(parts[0]) : null);
  const iso2 = SLUG_TO_ISO[parts[1]] || (LANG_META[parts[1]] ? normalizeLangIso(parts[1]) : null);
  if (!iso1 || !iso2 || iso1 === iso2) return null;
  return [iso1, iso2];
}

export function slugifyTitle(text) {
  const cleaned = String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72)
    .replace(/-+$/, "");
  return cleaned || "bilingual-edition";
}

const PAIR_CACHE = new Map();

export function cacheBookPairForNav(source, translation, work = null) {
  if (!source?.id || !translation?.id) return;
  const key = `${source.id}-${translation.id}`;
  PAIR_CACHE.set(key, { source, translation, work, ts: Date.now() });
  if (PAIR_CACHE.size > 60) {
    const firstKey = PAIR_CACHE.keys().next().value;
    if (firstKey) PAIR_CACHE.delete(firstKey);
  }
}

export function getCachedBookPairForNav(sourceId, translationId) {
  if (!sourceId || !translationId) return null;
  return PAIR_CACHE.get(`${sourceId}-${translationId}`) || null;
}

export function buildBookPairNavParams(source, translation, work = null) {
  const srcMeta = getLangMeta(source?.language_iso);
  const trMeta = getLangMeta(translation?.language_iso);
  const langPair = `${srcMeta.slug}-${trMeta.slug}`;
  const titleSeed = source?.title || work?.title || translation?.title || "bilingual-book";
  const slug = slugifyTitle(titleSeed);
  const pairIds = `${source?.id}-${translation?.id}`;
  cacheBookPairForNav(source, translation, work);
  return { langPair, slug, pairIds };
}

export function buildBookPairPath(source, translation, work = null) {
  const { langPair, slug, pairIds } = buildBookPairNavParams(source, translation, work);
  return `/bilingual/${langPair}/${slug}/${pairIds}`;
}

export function buildBilingualSeoTitle(source, translation, work = null) {
  const sMeta = getLangMeta(source?.language_iso);
  const tMeta = getLangMeta(translation?.language_iso);
  const sTitle = source?.title || work?.title || "Bilingual Book";
  const tTitle = translation?.title || "";
  const titlePart = tTitle && tTitle.toLowerCase() !== sTitle.toLowerCase()
    ? `${sTitle} / ${tTitle}`
    : sTitle;

  const enPhrase = `Bilingual ${sMeta.en}–${tMeta.en} Ebook`;
  const nonEnMeta = sMeta.slug !== "english" ? sMeta : (tMeta.slug !== "english" ? tMeta : null);
  if (nonEnMeta) {
    return `${titlePart} — ${enPhrase} | ${nonEnMeta.phrase} | Bilingual Edition`;
  }
  return `${titlePart} — ${enPhrase} | Bilingual Edition`;
}
