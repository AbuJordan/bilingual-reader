import React, { useEffect, useState, useMemo, memo } from "react";
import {
  View,
  Text,
  FlatList,
  Image,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  TextInput,
  BackHandler,
  Linking,
  useWindowDimensions,
  Modal,
  Animated,
} from "react-native";
import { Picker } from "@react-native-picker/picker";
import { fetchLanguages, fetchBooks, fetchRecommendationsApi, fetchBookDescription, fetchVisitorGeo } from "../api";
import { getLocalizedLanguageLabel, sortNativeLanguages } from "../seoUrl";
import { ScrollView as RNScrollView } from "react-native";
import { TAXONOMY_MAP } from "../taxonomy";
import { useAuth } from "../context/AuthContext";
import { useI18n } from "../../i18n";
import AuthModal from "../components/AuthModal";
import UserProfileModal from "../components/UserProfileModal";

const LANGUAGE_NAMES = {
  // 3-letter ISO codes
  eng: "English",
  fin: "Finnish",
  ger: "German",
  fre: "French",
  spa: "Spanish",
  ita: "Italian",
  swe: "Swedish",
  hun: "Hungarian",
  rus: "Russian",
  ind: "Indonesian",
  tur: "Turkish",
  por: "Portuguese",
  dut: "Dutch",
  lat: "Latin",
  chi: "Chinese",
  jpn: "Japanese",
  kor: "Korean",
  ara: "Arabic",
  heb: "Hebrew",
  hin: "Hindi",
  vie: "Vietnamese",
  pol: "Polish",
  ukr: "Ukrainian",
  cat: "Catalan",
  cze: "Czech",
  dan: "Danish",
  gre: "Greek",
  ice: "Icelandic",
  nor: "Norwegian",
  rum: "Romanian",

  // 2-letter ISO codes
  en: "English",
  fi: "Finnish",
  de: "German",
  fr: "French",
  es: "Spanish",
  it: "Italian",
  sv: "Swedish",
  hu: "Hungarian",
  ru: "Russian",
  id: "Indonesian",
  tr: "Turkish",
  pt: "Portuguese",
  nl: "Dutch",
  la: "Latin",
  zh: "Chinese",
  ja: "Japanese",
  ko: "Korean",
  ar: "Arabic",
  he: "Hebrew",
  hi: "Hindi",
  vi: "Vietnamese",
  pl: "Polish",
  uk: "Ukrainian",
  af: "Afrikaans",
  bn: "Bengali",
  cy: "Welsh",
  et: "Estonian",
  eu: "Basque",
  gd: "Scottish Gaelic",
  gl: "Galician",
  gu: "Gujarati",
  hr: "Croatian",
  lt: "Lithuanian",
  lv: "Latvian",
  ml: "Malayalam",
  mr: "Marathi",
  sq: "Albanian",
  ta: "Tamil",
  th: "Thai",
};

const LANGUAGE_FLAG_CODES = {
  eng: "us", en: "us",
  fin: "fi", fi: "fi",
  ger: "de", deu: "de", de: "de",
  fre: "fr", fra: "fr", fr: "fr",
  spa: "es", es: "es",
  ita: "it", it: "it",
  swe: "se", sv: "se",
  hun: "hu", hu: "hu",
  rus: "ru", ru: "ru",
  ind: "id", id: "id",
  tur: "tr", tr: "tr",
  por: "pt", pt: "pt",
  dut: "nl", nl: "nl",
  lat: "va", la: "va",
  chi: "cn", zh: "cn",
  jpn: "jp", ja: "jp",
  kor: "kr", ko: "kr",
  ara: "sa", ar: "sa",
  heb: "il", he: "il",
  hin: "in", hi: "in",
  vie: "vn", vi: "vn",
  pol: "pl", pl: "pl",
  ukr: "ua", uk: "ua",
  cat: "es",
  cze: "cz",
  dan: "dk",
  gre: "gr",
  ice: "is",
  nor: "no",
  rum: "ro",
  cy: "gb-wls",
  eu: "es",
  gl: "es",
  hr: "hr",
  af: "za",
  bn: "bd",
  ta: "in",
  mr: "in",
  ml: "in",
  lt: "lt",
  th: "th",
  et: "ee",
  lv: "lv",
  sq: "al",
  gd: "gb-sct",
  gu: "in",
};

const getFlagUrl = (langIso) => {
  if (!langIso || typeof langIso !== "string") return "https://flagcdn.com/w40/un.png";
  const code = LANGUAGE_FLAG_CODES[langIso.toLowerCase().trim()];
  return code ? `https://flagcdn.com/w40/${code}.png` : "https://flagcdn.com/w40/un.png";
};

const CustomIcon = ({ name, size = 16, color = "#fff", style }) => {
  const iconPaths = {
    headset: "M12 3a9 9 0 0 0-9 9v7c0 1.1.9 2 2 2h3a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H5v-2a7 7 0 0 1 14 0v2h-3a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h3a2 2 0 0 0 2-2v-7a9 9 0 0 0-9-9z",
    search: "M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z",
    close: "M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
    sort: "M3 18h6v-2H3v2zM3 6v2h18V6H3zm0 7h12v-2H3v2z",
    school: "M5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82zM12 3L1 9l11 6 9-4.91V17h2V9L12 3z",
    "local-offer": "M21.41 11.58l-9-9C12.05 2.22 11.55 2 11 2H4c-1.1 0-2 .9-2 2v7c0 .55.22 1.05.59 1.42l9 9c.36.36.86.58 1.41.58.55 0 1.05-.22 1.41-.59l7-7c.37-.36.59-.86.59-1.41 0-.55-.23-1.06-.59-1.42zM5.5 7C4.67 7 4 6.33 4 5.5S4.67 4 5.5 4 7 4.67 7 5.5 6.33 7 5.5 7z",
    book: "M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z",
    tune: "M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z",
    "arrow-back": "M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z",
    "arrow-forward": "M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z",
    "arrow-drop-down": "M7 10l5 5 5-5z",
  };

  const path = iconPaths[name] || iconPaths["book"];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color} style={{ display: "inline-block", verticalAlign: "middle", ...style }}>
      <path d={path} />
    </svg>
  );
};
const getSystemLanguageIso = () => {
  let navLang = "en";
  if (typeof navigator !== "undefined" && navigator.language) {
    navLang = navigator.language.split("-")[0].toLowerCase();
  }
  const isoMap = {
    en: "eng", fi: "fin", de: "ger", fr: "fre", es: "spa",
    it: "ita", sv: "swe", hu: "hun", ru: "rus", id: "ind",
    tr: "tur", pt: "por", nl: "dut", la: "lat", zh: "chi",
    ja: "jpn", ko: "kor", ar: "ara", he: "heb", hi: "hin"
  };
  return isoMap[navLang] || "eng";
};

const getStoredLanguage = (key) => {
  try {
    if (typeof localStorage !== "undefined") {
      const localVal = localStorage.getItem(key);
      if (localVal && typeof localVal === "string" && localVal.trim().length > 0) {
        return localVal.trim();
      }
    }
    if (typeof document !== "undefined" && document.cookie) {
      const cookies = document.cookie.split(";");
      for (let i = 0; i < cookies.length; i++) {
        const parts = cookies[i].split("=");
        const name = parts[0].trim();
        const val = parts.slice(1).join("=").trim();
        if (name === key && val.length > 0) {
          return val;
        }
      }
    }
  } catch (e) {
    console.warn("Could not read stored language", e);
  }
  return null;
};

const setStoredLanguage = (key, value) => {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
    }
    if (typeof document !== "undefined") {
      document.cookie = `${key}=${value}; path=/; max-age=31536000; SameSite=Lax`;
    }
  } catch (e) {
    console.warn("Could not set stored language", e);
  }
};

export default function BookListScreen({ navigation }) {
  const { t: tr } = useI18n();
  const { user, token, trackInteraction } = useAuth();
  const { width } = useWindowDimensions();
  const isDesktop = width >= 768;
  const isMobile = width < 600;
  const [showControls, setShowControls] = useState(true);
  const lastScrollY = React.useRef(0);
  const isAnimating = React.useRef(false);
  const animY = React.useRef(new Animated.Value(0)).current;
  const animOpacity = React.useRef(new Animated.Value(1)).current;
  const animHeight = React.useRef(new Animated.Value(1)).current;

  const handleScroll = (event) => {
    const currentY = event.nativeEvent.contentOffset.y;
    const contentHeight = event.nativeEvent.contentSize.height;
    const layoutHeight = event.nativeEvent.layoutMeasurement.height;

    // Ignore top and bottom rubber-banding bounce to eliminate layout flicker loops on mobile
    if (currentY < 0) return;
    if (contentHeight > 0 && layoutHeight > 0 && currentY + layoutHeight >= contentHeight - 80) return;

    const diff = currentY - lastScrollY.current;

    // Lock scroll triggers while height/opacity animation is running to prevent layout feedback loops
    if (isAnimating.current) return;

    if (currentY <= 30) {
      if (!showControls) setShowControls(true);
    } else if (diff > 25 && currentY > 100 && showControls) {
      setShowControls(false);
    } else if (diff < -25 && !showControls) {
      setShowControls(true);
    }
    lastScrollY.current = currentY;
  };

  useEffect(() => {
    isAnimating.current = true;
    if (showControls) {
      Animated.parallel([
        Animated.timing(animY, { toValue: 0, duration: 250, useNativeDriver: false }),
        Animated.timing(animOpacity, { toValue: 1, duration: 220, useNativeDriver: false }),
        Animated.timing(animHeight, { toValue: 1, duration: 250, useNativeDriver: false }),
      ]).start(() => {
        isAnimating.current = false;
      });
    } else {
      Animated.parallel([
        Animated.timing(animY, { toValue: -20, duration: 250, useNativeDriver: false }),
        Animated.timing(animOpacity, { toValue: 0, duration: 180, useNativeDriver: false }),
        Animated.timing(animHeight, { toValue: 0, duration: 250, useNativeDriver: false }),
      ]).start(() => {
        isAnimating.current = false;
      });
    }
  }, [showControls]);

  const [authModalVisible, setAuthModalVisible] = useState(false);
  const [profileModalVisible, setProfileModalVisible] = useState(false);

  const [languages, setLanguages] = useState([]);
  const [countryLocale, setCountryLocale] = useState(() => {
    if (typeof navigator !== "undefined" && navigator.language) {
      return navigator.language.split("-")[0].toLowerCase() || "en";
    }
    return "en";
  });
  const [sourceLanguages, setSourceLanguages] = useState([]);
  const [sourceLang, setSourceLang] = useState(null);
  const [translationLang, setTranslationLang] = useState(null);
  const [langModalVisible, setLangModalVisible] = useState(false);

  // Lock background catalog scrolling while Language Selection modal is open (matches mobile web UI)
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (langModalVisible) {
      const prevBodyOverflow = document.body.style.overflow;
      const prevHtmlOverflow = document.documentElement.style.overflow;
      const prevTouchAction = document.body.style.touchAction;
      document.body.style.overflow = "hidden";
      document.documentElement.style.overflow = "hidden";
      document.body.style.touchAction = "none";
      return () => {
        document.body.style.overflow = prevBodyOverflow;
        document.documentElement.style.overflow = prevHtmlOverflow;
        document.body.style.touchAction = prevTouchAction;
      };
    }
  }, [langModalVisible]);
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [taxonomy, setTaxonomy] = useState([]);
  const [selectedGenre, setSelectedGenre] = useState(null);
  const [showAllGenres, setShowAllGenres] = useState(false);
  const [filterAudiobook, setFilterAudiobook] = useState(false);
  const [filterOnSale, setFilterOnSale] = useState(false);
  const [readingLevel, setReadingLevel] = useState("All Levels");
  const [filterOriginal, setFilterOriginal] = useState(false);
  const [sortBy, setSortBy] = useState("relevance");
  const [viewAll, setViewAll] = useState(false);
  const [viewAllSection, setViewAllSection] = useState(null);
  
  const CEFR_LEVELS = [
    { label: tr("store.level"), value: "All Levels", short: tr("store.level") },
    { label: tr("store.cefr_A1"), value: "A1", short: "A1" },
    { label: tr("store.cefr_A2"), value: "A2", short: "A2" },
    { label: tr("store.cefr_B1"), value: "B1", short: "B1" },
    { label: tr("store.cefr_B2"), value: "B2", short: "B2" },
    { label: tr("store.cefr_C1"), value: "C1", short: "C1" },
    { label: tr("store.cefr_C2"), value: "C2", short: "C2" },
  ];

  const COMMON_GENRES = ["Romance", "Youth", "SciFi", "Fantasy", "SMUT", "Mystery", "Classics"];

  React.useLayoutEffect(() => {
    navigation.setOptions({
      headerShown: false,
    });
  }, [navigation]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleOpenLang = () => setLangModalVisible(true);
    const handleShowControls = () => setShowControls(true);
    window.addEventListener("openStoreLangModal", handleOpenLang);
    window.addEventListener("showStoreControls", handleShowControls);
    return () => {
      window.removeEventListener("openStoreLangModal", handleOpenLang);
      window.removeEventListener("showStoreControls", handleShowControls);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const detail = {
      sourceLang,
      sourceLabel:
        sourceLang && typeof sourceLang === "string"
          ? LANGUAGE_NAMES[sourceLang.toLowerCase()] || sourceLang.toUpperCase()
          : "Select",
      sourceFlagUrl: sourceLang ? getFlagUrl(sourceLang) : null,
      translationLang,
      translationLabel:
        translationLang && typeof translationLang === "string"
          ? LANGUAGE_NAMES[translationLang.toLowerCase()] || translationLang.toUpperCase()
          : "Select",
      translationFlagUrl: translationLang ? getFlagUrl(translationLang) : null,
      showControls,
    };
    window.__beStoreHeaderState = detail;
    window.dispatchEvent(new CustomEvent("storeHeaderStateChanged", { detail }));
  }, [sourceLang, translationLang, showControls]);

  // Handle Android Hardware Back Button & Browser History Back Gesture
  useEffect(() => {
    const onBackPress = () => {
      if (viewAll) {
        setViewAll(false);
        setViewAllSection(null);
        return true; // Stop default navigation (prevents exit to splash screen)
      }
      if (submittedQuery !== "") {
        setSubmittedQuery("");
        setSearchQuery("");
        return true;
      }
      if (selectedGenre !== null) {
        setSelectedGenre(null);
        return true;
      }
      return false; // Allow default back action when on main browse screen
    };

    const subscription = BackHandler.addEventListener("hardwareBackPress", onBackPress);

    const handlePopState = () => {
      if (viewAll) {
        setViewAll(false);
        setViewAllSection(null);
      } else if (submittedQuery !== "") {
        setSubmittedQuery("");
        setSearchQuery("");
      } else if (selectedGenre !== null) {
        setSelectedGenre(null);
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("popstate", handlePopState);
    }

    return () => {
      subscription.remove();
      if (typeof window !== "undefined") {
        window.removeEventListener("popstate", handlePopState);
      }
    };
  }, [viewAll, submittedQuery, selectedGenre]);

  // Sync browser history state when opening viewAll
  useEffect(() => {
    if (typeof window !== "undefined" && window.history) {
      if (viewAll) {
        window.history.pushState({ viewAll: true, section: viewAllSection }, "");
      }
    }
  }, [viewAll, viewAllSection]);

  useEffect(() => {
    Promise.all([fetchLanguages(), fetchVisitorGeo()])
      .then(([allLangs, geo]) => {
        const activeLocale = geo?.locale || countryLocale || "en";
        if (geo?.locale) setCountryLocale(geo.locale);
        const orderedLangs = sortNativeLanguages(allLangs, activeLocale);
        setLanguages(orderedLangs);

        const storedNative = getStoredLanguage("chselect_native_lang");
        const preferredNative = storedNative || geo?.nativeLangIso || getSystemLanguageIso();
        const targetNative = orderedLangs.includes(preferredNative)
          ? preferredNative
          : (orderedLangs.find(l => l === "eng") || orderedLangs[0]);
        setTranslationLang(targetNative);
      })
      .catch((e) => setError(e.message));

    const uniqueGenres = Array.from(new Set(Object.values(TAXONOMY_MAP).filter(n => n !== "Other")));
    setTaxonomy(uniqueGenres);
  }, []);

  // Whenever Native/Target language changes, dynamically fetch source languages with >= 2 books in inventory!
  useEffect(() => {
    if (!translationLang) return;
    fetchLanguages(translationLang)
      .then((srcLangs) => {
        setSourceLanguages(srcLangs);

        const storedLearning = getStoredLanguage("chselect_learning_lang");
        let activeSrc = storedLearning && srcLangs.includes(storedLearning) ? storedLearning : null;

        if (!activeSrc) {
          activeSrc = srcLangs.find(l => l !== translationLang) || srcLangs[0];
          if (!storedLearning) {
            setLangModalVisible(true);
          }
        }
        setSourceLang(activeSrc);
      })
      .catch((e) => console.warn("Failed to fetch filtered source languages", e));
  }, [translationLang]);

  useEffect(() => {
    const onBackPress = () => {
      if (submittedQuery !== "" || viewAll) {
        setSearchQuery("");
        setSubmittedQuery("");
        setViewAll(false);
        setViewAllSection(null);
        return true;
      }
      return false;
    };
    const subscription = BackHandler.addEventListener("hardwareBackPress", onBackPress);
    return () => subscription.remove();
  }, [submittedQuery, viewAll]);

  useEffect(() => {
    if (!sourceLang || !translationLang) return;
    setLoading(true);
    setError(null);
    fetchBooks(sourceLang, translationLang, submittedQuery, selectedGenre, readingLevel, filterAudiobook, filterOnSale, filterOriginal)
      .then(setBooks)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
      
    // Reset viewAll when a new search, genre, or filter is selected
    setViewAll(false);
  }, [sourceLang, translationLang, submittedQuery, selectedGenre, readingLevel, filterAudiobook, filterOnSale, filterOriginal]);

  const renderBook = ({ item: work }) => {
    return (
      <RibbonCard 
        work={work} 
        sourceLang={sourceLang} 
        translationLang={translationLang} 
        filterAudiobook={filterAudiobook} 
        navigation={navigation} 
      />
    );
  };

  const renderBaseballCard = ({ item: work }) => {
    return (
      <BaseballCard 
        work={work} 
        sourceLang={sourceLang} 
        translationLang={translationLang} 
        filterAudiobook={filterAudiobook} 
        navigation={navigation} 
      />
    );
  };


  const filteredBooks = useMemo(() => {
    const filtered = books.filter(work => {
      if (!work || !Array.isArray(work.editions)) return false;
      const hasSource = work.editions.some(ed => ed.language_iso === sourceLang);
      const hasTranslation = work.editions.some(ed => ed.language_iso === translationLang);
      if (!hasSource || !hasTranslation) return false;

      if (filterAudiobook) {
        const sourceEd = work.editions.find(ed => ed.language_iso === sourceLang);
        if (!sourceEd?.has_audiobook) return false;
      }
      if (filterOnSale) {
        const isOnSale = work.editions.some(ed => ed.list_price && ed.price < ed.list_price);
        if (!isOnSale) return false;
      }

      // CEFR Reading Level Filter
      if (readingLevel !== "All Levels") {
        const hasLevel = work.editions.some(ed => ed.lexile === readingLevel);
        if (!hasLevel) return false;
      }

      // Original Work Filter
      if (filterOriginal) {
        const sourceEd = work.editions.find(ed => ed.language_iso === sourceLang);
        if (!sourceEd || !sourceEd.is_original) return false;
      }

      return true;
    });

    if (sortBy === "priceAsc") {
      return [...filtered].sort((a, b) => {
        const getPrice = (w) => {
          const s = w.editions.find((e) => e.language_iso === sourceLang && e.isbn);
          const t = w.editions.find((e) => e.language_iso === translationLang && e.isbn);
          if (!s || !t) return 0;
          let p = (Number(s.price) || 0) + (Number(t.price) || 0);
          if (filterAudiobook && s.has_audiobook) p += (Number(s.audiobook_price) || 0);
          return p;
        };
        return getPrice(a) - getPrice(b);
      });
    }

    return filtered;
  }, [books, selectedGenre, filterAudiobook, filterOnSale, readingLevel, filterOriginal, sortBy, sourceLang, translationLang]);

  const [recommendedWorkIds, setRecommendedWorkIds] = useState([]);

  useEffect(() => {
    let guestId = null;
    if (typeof localStorage !== "undefined") {
      guestId = localStorage.getItem("chselect_guest_id");
    }
    fetchRecommendationsApi(token, sourceLang, translationLang, guestId).then(res => {
      if (res && Array.isArray(res.work_ids)) {
        setRecommendedWorkIds(res.work_ids);
      }
    }).catch(err => console.warn("Recommendations fetch error:", err));
  }, [token, sourceLang, translationLang, books.length]);

  const allRecommendedBooks = useMemo(() => {
    let result = [];
    const seenIds = new Set();

    // 1. Combine server-side recommended IDs with local interaction history IDs
    let combinedWorkIds = [...recommendedWorkIds];
    try {
      if (typeof localStorage !== "undefined") {
        const stored = localStorage.getItem("bilingual_viewed_works");
        if (stored) {
          const localViewed = JSON.parse(stored);
          if (Array.isArray(localViewed)) {
            combinedWorkIds = Array.from(new Set([...combinedWorkIds, ...localViewed]));
          }
        }
      }
    } catch (e) {}

    // 2. Add books directly clicked/viewed by the user (strictly within filteredBooks) & extract preferred subjects/authors
    const preferredSubjects = new Set();
    const preferredAuthors = new Set();

    if (combinedWorkIds.length > 0 && filteredBooks.length > 0) {
      for (const id of combinedWorkIds) {
        const sourceBook = books.find(b => String(b.work_id || b.id) === String(id));
        if (sourceBook) {
          // Collect subjects & authors from interacted books even if that specific book is filtered out
          if (Array.isArray(sourceBook.editions)) {
            sourceBook.editions.forEach(ed => {
              if (Array.isArray(ed.subjects)) {
                ed.subjects.forEach(s => preferredSubjects.add(String(s).toLowerCase().trim()));
              }
            });
          }
          const authorName = getAuthorName(sourceBook);
          if (authorName && authorName !== "Unknown") {
            preferredAuthors.add(authorName.toLowerCase().trim());
          }
        }
        const foundFiltered = filteredBooks.find(b => String(b.work_id || b.id) === String(id));
        if (foundFiltered) {
          const wId = String(foundFiltered.work_id || foundFiltered.id);
          if (!seenIds.has(wId)) {
            seenIds.add(wId);
            result.push(foundFiltered);
          }
        }
      }
    }

    // 3. Add filtered books matching the user's interacted subjects or authors to the top of recommendations
    if ((preferredSubjects.size > 0 || preferredAuthors.size > 0) && filteredBooks.length > 0) {
      for (const b of filteredBooks) {
        if (result.length >= 50) break;
        const wId = String(b.work_id || b.id);
        if (seenIds.has(wId)) continue;

        let matchesGenre = false;
        if (Array.isArray(b.editions)) {
          matchesGenre = b.editions.some(ed => 
            Array.isArray(ed.subjects) && ed.subjects.some(s => preferredSubjects.has(String(s).toLowerCase().trim()))
          );
        }

        const authorName = getAuthorName(b)?.toLowerCase().trim();
        const matchesAuthor = authorName && preferredAuthors.has(authorName);

        if (matchesGenre || matchesAuthor) {
          seenIds.add(wId);
          result.push(b);
        }
      }
    }

    // 4. Fill remaining recommendation slots with filtered catalog books up to 50 books total
    for (const b of filteredBooks) {
      if (result.length >= 50) break;
      const wId = String(b.work_id || b.id);
      if (!seenIds.has(wId)) {
        seenIds.add(wId);
        result.push(b);
      }
    }

    return result;
  }, [recommendedWorkIds, books, filteredBooks]);

  const recommended = useMemo(() => {
    return allRecommendedBooks.slice(0, 17);
  }, [allRecommendedBooks]);
  
  const bestSellers = useMemo(() => {
    if (filteredBooks.length >= 34) {
      return filteredBooks.slice(17, 34);
    } else if (filteredBooks.length >= 4) {
      const start = Math.min(4, Math.floor(filteredBooks.length / 2));
      return filteredBooks.slice(start, start + 17);
    }
    return filteredBooks.slice(0, 17);
  }, [filteredBooks]);
  
  const newReleases = useMemo(() => {
    return [...filteredBooks]
      .sort((a, b) => {
        const dateA = a.editions?.find((e) => e.language_iso === sourceLang)?.date_published || "";
        const dateB = b.editions?.find((e) => e.language_iso === sourceLang)?.date_published || "";
        if (!dateA) return 1;
        if (!dateB) return -1;
        return dateB.localeCompare(dateA);
      })
      .slice(0, 17);
  }, [filteredBooks, sourceLang]);

  const awardWinning = useMemo(() => {
    if (filteredBooks.length >= 51) {
      return filteredBooks.slice(34, 51);
    } else if (filteredBooks.length >= 12) {
      const start = Math.min(12, Math.floor(filteredBooks.length * 0.6));
      return filteredBooks.slice(start, start + 17);
    }
    return filteredBooks.slice(0, 17);
  }, [filteredBooks]);



  return (
    <View style={styles.container}>
      {/* Language Selection Modal Prompt (Fail-safe Conditional View Overlay) */}
      {langModalVisible && (
        <View style={styles.modalOverlay}>
          <View style={[styles.langModalContent, isDesktop && { maxWidth: 650, width: "100%", alignSelf: "center" }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>{tr("store.select_languages_title")}</Text>
                <Text style={styles.modalSubtitle}>{tr("store.select_languages_sub")}</Text>
              </View>
              {sourceLang && (
                <TouchableOpacity onPress={() => setLangModalVisible(false)}>
                  <CustomIcon name="close" size={24} color="#aaa" />
                </TouchableOpacity>
              )}
            </View>

            {/* Target Native Language Selection */}
            <View style={{ marginBottom: 20 }}>
              <Text style={styles.modalLabel}>{tr("store.native_label")}</Text>
              <View style={styles.pickerBubble}>
                <Picker
                  selectedValue={translationLang}
                  onValueChange={(val) => {
                    setTranslationLang(val);
                    setStoredLanguage("chselect_native_lang", val);
                  }}
                  style={{ color: "#18181B", height: 40 }}
                >
                  {languages.map((l) => (
                    <Picker.Item 
                      key={l} 
                      label={getLocalizedLanguageLabel(l, countryLocale)} 
                      value={l} 
                      color="#1a1a2e"
                    />
                  ))}
                </Picker>
              </View>
            </View>

            {/* Source Learning Language Grid (Only displays languages with >= 2 books in inventory) */}
            <Text style={styles.modalLabel}>{tr("store.learning_label")}</Text>
            <RNScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingVertical: 5 }}>
              {(sourceLanguages.length > 0 ? sourceLanguages : languages).map((l) => {
                const isSelected = sourceLang === l;
                const flagUrl = getFlagUrl(l);
                return (
                  <TouchableOpacity
                    key={l}
                    style={[styles.langCard, isSelected && styles.langCardSelected]}
                    onPress={() => {
                      setSourceLang(l);
                      setStoredLanguage("chselect_learning_lang", l);
                      setLangModalVisible(false);
                    }}
                  >
                    <Image source={{ uri: flagUrl }} style={styles.flagIconCard} />
                    <Text style={[styles.langCardText, isSelected && styles.langCardSelectedText]}>
                      {LANGUAGE_NAMES[l.toLowerCase()] || l.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </RNScrollView>

            <TouchableOpacity
              style={styles.confirmLangBtn}
              onPress={() => {
                const available = sourceLanguages.length > 0 ? sourceLanguages : languages;
                if (!sourceLang && available.length > 0) {
                  const defaultSrc = available[0];
                  setSourceLang(defaultSrc);
                  setStoredLanguage("chselect_learning_lang", defaultSrc);
                }
                setLangModalVisible(false);
              }}
            >
              <Text style={styles.confirmLangBtnText}>{tr("store.explore_catalog")}</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Collapsible Search & Filter Panel (Slides up and fades away on scroll down) */}
      <Animated.View style={{
        transform: [{ translateY: animY }],
        opacity: animOpacity,
        maxHeight: animHeight.interpolate({
          inputRange: [0, 1],
          outputRange: [0, 240],
        }),
        overflow: "hidden",
      }}>
        {/* Search & Sort Row */}
        <View style={styles.searchRow}>
          <View style={isDesktop ? { maxWidth: 1200, width: '100%', alignSelf: 'center', paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center' } : { flexDirection: 'row', alignItems: 'center', width: '100%', paddingHorizontal: 15 }}>
            <View style={styles.inlineSearchContainer}>
              <TextInput
                style={styles.inlineSearchInput}
                placeholder={tr("store.search_placeholder")}
                placeholderTextColor="#aaa"
                value={searchQuery}
                onChangeText={setSearchQuery}
                onSubmitEditing={() => setSubmittedQuery(searchQuery)}
                returnKeyType="search"
                autoCapitalize="none"
                autoCorrect={false}
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity
                  onPress={() => {
                    setSearchQuery("");
                    setSubmittedQuery("");
                  }}
                  style={styles.inlineClearButton}
                >
                  <CustomIcon name="close" size={20} color="#18181B" />
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.inlineSortBubble}>
              <CustomIcon name="sort" size={22} color="#18181B" />
              <Picker
                selectedValue={sortBy}
                onValueChange={(itemValue) => setSortBy(itemValue)}
                style={styles.inlineSortPickerHidden}
                dropdownIconColor="transparent"
              >
                <Picker.Item label={tr("store.sort_relevance")} value="relevance" color="#1a1a2e" />
                <Picker.Item label={tr("store.sort_price_asc")} value="priceAsc" color="#1a1a2e" />
              </Picker>
            </View>
          </View>
        </View>

        {/* Genre Carousel */}
        <View style={styles.genreContainer}>
          <View style={isDesktop ? { maxWidth: 1200, width: '100%', alignSelf: 'center', paddingHorizontal: 16 } : null}>
            <RNScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.genreScroll, isDesktop && { paddingHorizontal: 0 }]}>
              {COMMON_GENRES.map((g) => (
                <TouchableOpacity 
                  key={g} 
                  style={[styles.genreBubble, selectedGenre === g && styles.activeGenreBubble]}
                  onPress={() => setSelectedGenre(selectedGenre === g ? null : g)}
                >
                  <Text style={[styles.genreText, selectedGenre === g && styles.activeGenreText]}>{tr(`store.genre_${g}`)}</Text>
                </TouchableOpacity>
              ))}
            </RNScrollView>
          </View>
        </View>

        {/* Quick Filters Carousel */}
        <View style={[styles.genreContainer, { paddingTop: 0 }]}>
          <View style={isDesktop ? { maxWidth: 1200, width: '100%', alignSelf: 'center', paddingHorizontal: 16 } : null}>
            <RNScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.genreScroll, isDesktop && { paddingHorizontal: 0 }]}>
              <TouchableOpacity 
                style={[styles.genreBubble, filterAudiobook && styles.activeGenreBubble, { flexDirection: "row", alignItems: "center" }]}
                onPress={() => setFilterAudiobook(!filterAudiobook)}
              >
                <CustomIcon name="headset" size={14} color={filterAudiobook ? "#FFFFFF" : "#18181B"} style={{ marginRight: 6 }} />
                <Text style={[styles.genreText, filterAudiobook && styles.activeGenreText]}>{tr("store.has_audio")}</Text>
              </TouchableOpacity>

              <TouchableOpacity 
                style={[styles.genreBubble, filterOnSale && styles.activeGenreBubble, { flexDirection: "row", alignItems: "center" }]}
                onPress={() => setFilterOnSale(!filterOnSale)}
              >
                <CustomIcon name="local-offer" size={14} color={filterOnSale ? "#FFFFFF" : "#18181B"} style={{ marginRight: 6 }} />
                <Text style={[styles.genreText, filterOnSale && styles.activeGenreText]}>{tr("store.on_sale")}</Text>
              </TouchableOpacity>

              {/* Reading Level Dropdown Bubble */}
              <View style={[styles.lexileBubble, readingLevel !== "All Levels" && styles.activeGenreBubble]}>
                <CustomIcon name="school" size={14} color={readingLevel !== "All Levels" ? "#FFFFFF" : "#18181B"} style={{ marginLeft: 12, marginRight: 6 }} />
                <Text style={[styles.lexileDisplayText, readingLevel !== "All Levels" && { color: "#FFFFFF" }]}>
                  {readingLevel === "All Levels" ? tr("store.level") : (CEFR_LEVELS.find(r => r.value === readingLevel)?.short || tr("store.level"))}
                </Text>
                <CustomIcon name="arrow-drop-down" size={18} color={readingLevel !== "All Levels" ? "#FFFFFF" : "#18181B"} style={{ marginLeft: 2 }} />
                <Picker
                  selectedValue={readingLevel}
                  onValueChange={(itemValue) => setReadingLevel(itemValue)}
                  style={styles.lexilePickerHidden}
                  dropdownIconColor="transparent"
                >
                  {CEFR_LEVELS.map((r) => (
                    <Picker.Item key={r.label} label={r.label} value={r.value} color="#1a1a2e" />
                  ))}
                </Picker>
              </View>

              {/* Original Work Filter */}
              <TouchableOpacity 
                style={[styles.genreBubble, filterOriginal && styles.activeGenreBubble, { flexDirection: "row", alignItems: "center" }]}
                onPress={() => setFilterOriginal(!filterOriginal)}
              >
                <CustomIcon name="book" size={14} color={filterOriginal ? "#FFFFFF" : "#18181B"} style={{ marginRight: 6 }} />
                <Text style={[styles.genreText, filterOriginal && styles.activeGenreText]}>{tr("store.original_work")}</Text>
              </TouchableOpacity>
            </RNScrollView>
          </View>
        </View>
      </Animated.View>

      {/* Results */}
      {loading && (
        <ActivityIndicator size="small" color="#B44B2A" style={styles.loadingBar} />
      )}
      {error ? (
        <View style={styles.errorContainer}>
          <Text style={styles.error}>{error}</Text>
          <TouchableOpacity style={styles.retryButton} onPress={() => setSubmittedQuery(searchQuery)}>
            <Text style={styles.retryText}>{tr("store.retry_connection")}</Text>
          </TouchableOpacity>
        </View>
      ) : submittedQuery !== "" || viewAll ? (
        <View style={{ flex: 1 }}>
          {viewAll && submittedQuery === "" && (
            <View style={isDesktop ? { maxWidth: 1200, width: '100%', alignSelf: 'center', paddingHorizontal: 16, marginTop: 12, marginBottom: 8 } : { paddingHorizontal: 15, marginTop: 12, marginBottom: 8 }}>
              <TouchableOpacity 
                style={styles.backToBrowse} 
                onPress={() => { setViewAll(false); setViewAllSection(null); }}
                activeOpacity={0.7}
              >
                <CustomIcon name="arrow-back" size={20} color="#B44B2A" />
                <Text style={styles.backToBrowseText}>{tr("store.back_to_browse")}</Text>
              </TouchableOpacity>
            </View>
          )}
          <FlatList
            key="kobo-single-column-list"
            numColumns={1}
            data={viewAllSection === tr("store.recommended") || viewAllSection === "Recommended for You" ? allRecommendedBooks : filteredBooks}
            keyExtractor={(item) => String(item.id)}
            renderItem={({ item }) => (
              <KoboListCard 
                work={item} 
                sourceLang={sourceLang} 
                translationLang={translationLang} 
                filterAudiobook={filterAudiobook} 
                navigation={navigation} 
                isDesktop={isDesktop}
                onSelectAuthor={(authorName) => {
                  setSearchQuery(authorName);
                  setSubmittedQuery(authorName);
                }}
              />
            )}
            contentContainerStyle={[styles.list, isDesktop && { maxWidth: 1000, alignSelf: 'center', width: '100%', paddingHorizontal: 16 }]}
            initialNumToRender={10}
            maxToRenderPerBatch={10}
            windowSize={8}
            removeClippedSubviews={true}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            ListEmptyComponent={<Text style={styles.empty}>{tr("store.no_results")}</Text>}
            ListFooterComponent={
              <View style={{ marginTop: 24, paddingTop: 12, paddingBottom: 20, borderTopWidth: 1, borderTopColor: "#D8D3C8" }}>
                <Text style={{ fontSize: 12, lineHeight: 18, color: "#71717A", textAlign: "center" }}>
                  {tr("store.affiliate_disclosure")}
                </Text>
              </View>
            }
          />
        </View>
      ) : (
        <RNScrollView 
          contentContainerStyle={{ paddingBottom: 40 }}
          onScroll={handleScroll}
          scrollEventThrottle={16}
        >
          <View style={isDesktop ? { maxWidth: 1200, width: "100%", alignSelf: "center", paddingHorizontal: 16 } : null}>
            <KoboRibbonSection title={tr("store.recommended")} data={recommended} sourceLang={sourceLang} translationLang={translationLang} filterAudiobook={filterAudiobook} navigation={navigation} setViewAllSection={setViewAllSection} setViewAll={setViewAll} isDesktop={isDesktop} />
            <KoboRibbonSection title={tr("store.best_sellers")} data={bestSellers} sourceLang={sourceLang} translationLang={translationLang} filterAudiobook={filterAudiobook} navigation={navigation} setViewAllSection={setViewAllSection} setViewAll={setViewAll} isDesktop={isDesktop} />
            <KoboRibbonSection title={tr("store.new_releases")} data={newReleases} sourceLang={sourceLang} translationLang={translationLang} filterAudiobook={filterAudiobook} navigation={navigation} setViewAllSection={setViewAllSection} setViewAll={setViewAll} isDesktop={isDesktop} />
            <KoboRibbonSection title={tr("store.award_winning")} data={awardWinning} sourceLang={sourceLang} translationLang={translationLang} filterAudiobook={filterAudiobook} navigation={navigation} setViewAllSection={setViewAllSection} setViewAll={setViewAll} isDesktop={isDesktop} />
            {filteredBooks.length === 0 && !loading && (
              <Text style={styles.empty}>{tr("store.no_books_pair")}</Text>
            )}
            <View style={{ marginTop: 28, paddingTop: 12, paddingHorizontal: 16, borderTopWidth: 1, borderTopColor: "#D8D3C8" }}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: "#71717A", textAlign: "center" }}>
                {tr("store.affiliate_disclosure")}
              </Text>
            </View>
          </View>
        </RNScrollView>
      )}

      {/* Authentication & User Profile Modals */}
      <AuthModal visible={authModalVisible} onClose={() => setAuthModalVisible(false)} />
      <UserProfileModal visible={profileModalVisible} onClose={() => setProfileModalVisible(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F5F0" },
  searchRow: {
    backgroundColor: "#F7F5F0",
    paddingBottom: 12,
    width: "100%",
  },
  inlineSearchContainer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#18181B",
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 10,
  },
  inlineSearchInput: {
    color: "#18181B",
    fontSize: 15,
    flex: 1,
    paddingVertical: 2,
  },
  inlineClearButton: {
    padding: 2,
    marginLeft: 6,
  },
  inlineSortBubble: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    width: 38,
    height: 38,
    borderRadius: 2,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#18181B",
    position: "relative",
  },
  inlineSortPickerHidden: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0,
    color: "transparent",
  },
  brandHeader: {
    backgroundColor: "#F7F5F0",
    paddingTop: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
    width: "100%",
  },
  brandLogo: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  brandTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: "#fff",
    letterSpacing: -0.5,
  },
  brandTitleAccent: {
    color: "#B44B2A",
  },
  brandSubtitle: {
    fontSize: 11,
    color: "#9ca3af",
    marginTop: 1,
  },
  selectors: {
    backgroundColor: "#F7F5F0",
    paddingTop: 10,
    paddingHorizontal: 15,
  },
  selectorBox: { flex: 1, marginHorizontal: 4 },
  selectorLabel: {
    color: "#aaa",
    fontSize: 11,
    textAlign: "center",
    marginBottom: 2,
  },
  picker: { color: "#fff" },
  list: { padding: 8 },
  backToBrowse: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#fff",
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
  },
  backToBrowseText: {
    color: "#B44B2A",
    fontWeight: "bold",
    fontSize: 16,
    marginLeft: 8,
  },
  card: {
    flexDirection: "row",
    backgroundColor: "#fff",
    borderRadius: 8,
    marginBottom: 10,
    marginHorizontal: 5,
    overflow: "hidden",
    elevation: 2,
    flex: 1,
  },
  thumbnail: { width: 80, height: 110 },
  noImage: { backgroundColor: "#ddd" },
  info: {
    flex: 1,
    padding: 10,
    justifyContent: "center",
  },
  title: { fontSize: 15, fontWeight: "bold", color: "#18181B", marginBottom: 4 },
  author: { fontSize: 13, color: "#555", marginBottom: 6 },
  price: { fontSize: 14, color: "#18181B", fontWeight: "700" },
  audioAddonLabel: {
    fontSize: 10,
    color: "#888",
    fontWeight: "400",
  },
  empty: { textAlign: "center", marginTop: 40, color: "#888", fontSize: 15 },
  error: { textAlign: "center", color: "red", fontSize: 13, paddingHorizontal: 16 },
  errorContainer: { marginTop: 40, alignItems: "center" },
  retryButton: {
    marginTop: 16,
    backgroundColor: "#B44B2A",
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 6,
  },
  retryText: { color: "#fff", fontWeight: "bold" },
  loadingBar: { marginVertical: 6 },
  thumbnailContainer: { position: "relative" },
  audioIcon: {
    position: "absolute",
    bottom: 4,
    right: 4,
    backgroundColor: "#18181B",
    padding: 6,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: "#F7F5F0",
  },
  saleBadge: {
    position: "absolute",
    top: 4,
    left: 4,
    backgroundColor: "#e74c3c",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    elevation: 4,
  },
  saleText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "bold",
  },
  genreContainer: {
    backgroundColor: "#F7F5F0",
    paddingBottom: 10,
    paddingTop: 4,
  },
  genreScroll: {
    paddingHorizontal: 12,
  },
  genreBubble: {
    backgroundColor: "#EFECE4",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    marginRight: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
  },
  activeGenreBubble: {
    backgroundColor: "#B44B2A",
    borderColor: "#B44B2A",
  },
  genreText: {
    color: "#18181B",
    fontSize: 14,
    fontWeight: "500",
  },
  activeGenreText: {
    fontWeight: "bold",
  },
  moreGenres: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    justifyContent: "center",
  },
  moreGenresText: {
    color: "#B44B2A",
    fontSize: 14,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  section: { marginTop: 20 },
  sectionTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#18181B",
    marginLeft: 16,
    marginBottom: 12,
  },
  sectionList: { paddingLeft: 16 },
  seeAllContainer: {
    width: 140,
    height: 200,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 16,
    backgroundColor: "rgba(74, 144, 226, 0.1)",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#B44B2A",
  },
  seeAllText: {
    color: "#B44B2A",
    fontWeight: "bold",
    marginTop: 8,
    fontSize: 14,
  },
  baseballCard: {
    width: 140,
    marginRight: 16,
    backgroundColor: "#fff",
  },
  baseballThumbnailContainer: {
    width: 140,
    height: 200,
    borderRadius: 8,
    overflow: "hidden",
    elevation: 3,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    backgroundColor: "#eee",
  },
  baseballThumbnail: { width: "100%", height: "100%" },
  baseballTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#18181B",
    marginTop: 8,
  },
  baseballAuthor: {
    fontSize: 12,
    color: "#666",
    marginTop: 2,
  },
  koboSection: {
    marginTop: 28,
    marginBottom: 8,
    position: "relative",
  },
  koboHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
    paddingHorizontal: 16,
  },
  seeAllHeaderBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  seeAllHeaderLink: {
    color: "#B44B2A",
    fontSize: 14,
    fontWeight: "bold",
  },
  koboCarouselWrapper: {
    position: "relative",
  },
  koboArrowBtn: {
    position: "absolute",
    top: 75,
    zIndex: 20,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(255, 255, 255, 0.95)",
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 10,
    borderWidth: 1,
    borderColor: "#e1e8ed",
  },
  koboArrowLeft: {
    left: -54,
  },
  koboArrowRight: {
    right: -54,
  },
  seeAllTileContainer: {
    width: 140,
    height: 200,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 16,
    backgroundColor: "rgba(74, 144, 226, 0.08)",
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: "#B44B2A",
    borderStyle: "dashed",
  },
  seeAllTileContent: {
    alignItems: "center",
    justifyContent: "center",
    padding: 10,
  },
  seeAllTileTitle: {
    color: "#B44B2A",
    fontWeight: "bold",
    fontSize: 14,
    marginTop: 8,
    textAlign: "center",
  },
  seeAllTileSub: {
    color: "#777",
    fontSize: 11,
    marginTop: 4,
    textAlign: "center",
  },
  koboListCard: {
    flexDirection: "row",
    backgroundColor: "#fff",
    borderRadius: 12,
    marginBottom: 16,
    padding: 16,
    elevation: 3,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    borderWidth: 1,
    borderColor: "#e1e8ed",
  },
  koboListCoverContainer: {
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: "#eee",
    position: "relative",
  },
  koboListCover: {
    width: "100%",
    height: "100%",
  },
  koboListBody: {
    flex: 1,
    marginLeft: 16,
    justifyContent: "space-between",
  },
  koboListHeader: {
    marginBottom: 4,
  },
  koboListTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#18181B",
    lineHeight: 24,
  },
  koboAuthorLink: {
    marginTop: 3,
    alignSelf: "flex-start",
  },
  koboAuthorLinkText: {
    fontSize: 14,
    color: "#B44B2A",
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  koboSeriesRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(243, 156, 18, 0.08)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(243, 156, 18, 0.25)",
    marginVertical: 4,
    alignSelf: "flex-start",
  },
  koboSeriesText: {
    fontSize: 12,
    color: "#d35400",
    fontWeight: "bold",
  },
  koboListPriceRow: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 6,
    gap: 10,
  },
  koboListPrice: {
    fontSize: 16,
    color: "#18181B",
    fontWeight: "bold",
  },
  koboAudioPill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(0, 242, 254, 0.1)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(0, 242, 254, 0.3)",
  },
  koboAudioPillText: {
    fontSize: 11,
    color: "#B44B2A",
    fontWeight: "600",
  },
  koboDescContainer: {
    marginVertical: 4,
  },
  koboListDescription: {
    fontSize: 13.5,
    color: "#444",
    lineHeight: 20,
  },
  koboReadMoreBtn: {
    marginTop: 4,
    alignSelf: "flex-start",
    paddingVertical: 2,
  },
  koboReadMoreText: {
    fontSize: 12.5,
    color: "#B44B2A",
    fontWeight: "bold",
  },
  koboListFooter: {
    alignSelf: "flex-end",
    marginTop: 6,
  },
  koboListCta: {
    fontSize: 13,
    color: "#B44B2A",
    fontWeight: "bold",
  },
  baseballPrice: {
    fontSize: 13,
    color: "#18181B",
    fontWeight: "700",
    marginTop: 4,
  },
  lexileBubble: {
    backgroundColor: "rgba(255,255,255,0.1)",
    borderRadius: 20,
    marginRight: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    flexDirection: "row",
    alignItems: "center",
    minWidth: 100,
    paddingVertical: 8,
    minHeight: 40,
    position: "relative",
    paddingRight: 12,
    justifyContent: "center",
  },
  lexileDisplayText: {
    color: "#18181B",
    fontSize: 14,
    fontWeight: "bold",
  },
  lexilePickerHidden: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0,
    color: "transparent",
  },
  modalOverlay: {
    position: "fixed",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9999,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    justifyContent: "center",
    alignItems: "center",
    overscrollBehavior: "contain",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: "bold",
    color: "#18181B",
  },
  modalSubtitle: {
    fontSize: 14,
    color: "#666",
    marginTop: 2,
  },
  modalLabel: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#18181B",
    marginBottom: 8,
  },
  langPillButton: {
    backgroundColor: "rgba(255, 255, 255, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.25)",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  flagIconPill: {
    width: 20,
    height: 14,
    borderRadius: 2,
    resizeMode: "cover",
  },
  flagIconCard: {
    width: 32,
    height: 22,
    borderRadius: 3,
    marginBottom: 6,
    resizeMode: "cover",
  },
  langPillLabel: {
    color: "#B44B2A",
    fontSize: 9,
    fontWeight: "bold",
    letterSpacing: 0.5,
  },
  langPillValue: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "600",
    marginTop: 1,
  },
  langModalContent: {
    backgroundColor: "#fff",
    borderRadius: 20,
    padding: 24,
    width: "90%",
    elevation: 5,
  },
  pickerBubble: {
    borderWidth: 1,
    borderColor: "#ddd",
    borderRadius: 10,
    backgroundColor: "#f9f9f9",
    overflow: "hidden",
  },
  langCard: {
    width: "30%",
    minWidth: 100,
    backgroundColor: "#f5f7fa",
    borderWidth: 1.5,
    borderColor: "#e1e8ed",
    borderRadius: 12,
    padding: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  langCardSelected: {
    backgroundColor: "rgba(74, 144, 226, 0.12)",
    borderColor: "#B44B2A",
  },
  langCardText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#333",
    textAlign: "center",
  },
  langCardSelectedText: {
    color: "#B44B2A",
    fontWeight: "bold",
  },
  confirmLangBtn: {
    backgroundColor: "#B44B2A",
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 20,
  },
  confirmLangBtnText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "bold",
  },
});

// Memoized Card Components to prevent redundant re-renders
const getAuthorName = (work) => {
  if (!work.authors) return "Unknown";
  return Array.isArray(work.authors) ? (work.authors[0]?.name ?? "Unknown") : (work.authors.name ?? "Unknown");
};

const KoboListCard = memo(({ work, sourceLang, translationLang, filterAudiobook, navigation, isDesktop, onSelectAuthor }) => {
  const { t: tr } = useI18n();
  const { trackInteraction } = useAuth();
  const [desc, setDesc] = useState("");
  const [loadingDesc, setLoadingDesc] = useState(false);
  const [expanded, setExpanded] = useState(false);

  if (!work || !Array.isArray(work.editions)) return null;

  const translation = work.editions.find((e) => e.language_iso === translationLang) || work.editions[0];
  const source = work.editions.find((e) => e.language_iso === sourceLang) || translation;
  if (!source) return null;

  const author = getAuthorName(work);
  let displayedPrice = (Number(source.price) || 0) + (Number(translation?.price) || 0);
  if (filterAudiobook && source.has_audiobook) displayedPrice += (Number(source.audiobook_price) || 0);

  const sourceDiscount = source.list_price && source.price < source.list_price ? Math.round(((source.list_price - source.price) / source.list_price) * 100) : 0;
  const translationDiscount = translation?.list_price && translation?.price < translation?.list_price ? Math.round(((translation.list_price - translation.price) / translation.list_price) * 100) : 0;
  const maxDiscount = Math.max(sourceDiscount, translationDiscount);

  // Native language description extraction & async fetch fallback
  const rawDesc = translation?.description || source?.description || "";
  const cleanDesc = useMemo(() => {
    if (rawDesc) return rawDesc.replace(/<[^>]*>/g, "").trim();
    return "";
  }, [rawDesc]);

  useEffect(() => {
    let isMounted = true;
    if (!cleanDesc && (translation?.id || source?.id)) {
      setLoadingDesc(true);
      const targetId = translation?.id || source?.id;
      fetchBookDescription(targetId)
        .then((d) => {
          if (isMounted && d) {
            setDesc(d.replace(/<[^>]*>/g, "").trim());
          }
        })
        .catch(() => {})
        .finally(() => {
          if (isMounted) setLoadingDesc(false);
        });
    }
    return () => { isMounted = false; };
  }, [cleanDesc, translation?.id, source?.id]);

  const displayDescription = cleanDesc || desc || (loadingDesc ? "Loading synopsis..." : "Parallel edition available in " + (source.language_iso?.toUpperCase() || "") + " and " + (translation.language_iso?.toUpperCase() || "") + ". Tap to view full synopsis and storefront options.");

  const isLongDescription = displayDescription.length > 220;

  // Series Metadata (if available)
  const seriesName = work.series_name || work.series || translation.series || source.series;
  const seriesPosition = work.series_position || work.series_number || translation.series_position;
  const seriesText = seriesName
    ? seriesPosition
      ? `Book ${seriesPosition} in ${seriesName}`
      : `Series: ${seriesName}`
    : null;

  const handlePress = () => {
    const workId = work.id || work.work_id;
    if (workId) trackInteraction(workId, "view_book");
    navigation.navigate("BookDetail", { sourceId: String(source.id), translationId: String(translation.id), source, translation });
  };

  const handleAuthorPress = (e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    if (onSelectAuthor && author && author !== "Unknown") {
      onSelectAuthor(author);
    }
  };

  const coverWidth = isDesktop ? 200 : 120;
  const coverHeight = isDesktop ? 290 : 175;

  const handleCoverPress = (e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    handlePress();
  };

  return (
    <TouchableOpacity style={styles.koboListCard} onPress={handlePress} activeOpacity={0.85}>
      <TouchableOpacity 
        style={[styles.koboListCoverContainer, { width: coverWidth, height: coverHeight }]} 
        onPress={handleCoverPress}
        activeOpacity={0.8}
      >
        {source.thumbnail_url ? (
          <Image source={{ uri: source.thumbnail_url }} style={styles.koboListCover} resizeMode="cover" />
        ) : (
          <View style={[styles.koboListCover, styles.noImage]} />
        )}
        {source.has_audiobook && (
          <View style={styles.audioIcon}>
            <CustomIcon name="headset" size={24} color="#fff" />
          </View>
        )}
        {maxDiscount > 0 && (
          <View style={styles.saleBadge}>
            <Text style={styles.saleText}>-{maxDiscount}%</Text>
          </View>
        )}
      </TouchableOpacity>

      <View style={styles.koboListBody}>
        <View style={styles.koboListHeader}>
          <Text style={styles.koboListTitle} numberOfLines={2}>{translation.title || source.title || work.title}</Text>
          
          {/* Author Hyperlink */}
          <TouchableOpacity onPress={handleAuthorPress} style={styles.koboAuthorLink}>
            <Text style={styles.koboAuthorLinkText}>by {author}</Text>
          </TouchableOpacity>
        </View>

        {/* Series Metadata (between author and description) */}
        {seriesText && (
          <View style={styles.koboSeriesRow}>
            <CustomIcon name="bookmark" size={13} color="#f39c12" style={{ marginRight: 4 }} />
            <Text style={styles.koboSeriesText}>{seriesText}</Text>
          </View>
        )}

        <View style={styles.koboListPriceRow}>
          <Text style={styles.koboListPrice}>${displayedPrice.toFixed(2)}</Text>
          {source.has_audiobook && (
            <View style={styles.koboAudioPill}>
              <CustomIcon name="headset" size={12} color="#B44B2A" style={{ marginRight: 4 }} />
              <Text style={styles.koboAudioPillText}>{tr("store.includes_audiobook")}</Text>
            </View>
          )}
        </View>

        {/* Native Language Book Description with Read More navigating to book page */}
        <View style={styles.koboDescContainer}>
          <Text style={styles.koboListDescription} numberOfLines={5}>
            {displayDescription}
          </Text>
          {isLongDescription && (
            <TouchableOpacity 
              onPress={(e) => {
                if (e && e.stopPropagation) e.stopPropagation();
                handlePress();
              }}
              style={styles.koboReadMoreBtn}
            >
              <Text style={styles.koboReadMoreText}>{tr("store.read_more")}</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.koboListFooter}>
          <Text style={styles.koboListCta}>{tr("store.view_book_options")}</Text>
        </View>
      </View>
    </TouchableOpacity>
  );
});

const RibbonCard = memo(({ work, sourceLang, translationLang, filterAudiobook, navigation }) => {
  const { trackInteraction } = useAuth();
  if (!work || !Array.isArray(work.editions)) return null;
  const source = work.editions.find((e) => e.language_iso === sourceLang && e.isbn);
  if (!source) return null;
  const translation = work.editions.find((e) => e.language_iso === translationLang && e.isbn);
  if (!translation) return null;
  const author = getAuthorName(work);
  let displayedPrice = (Number(source.price) || 0) + (Number(translation?.price) || 0);
  if (filterAudiobook && source.has_audiobook) displayedPrice += (Number(source.audiobook_price) || 0);
  const sourceDiscount = source.list_price && source.price < source.list_price ? Math.round(((source.list_price - source.price) / source.list_price) * 100) : 0;
  const translationDiscount = translation?.list_price && translation?.price < translation?.list_price ? Math.round(((translation.list_price - translation.price) / translation.list_price) * 100) : 0;
  const maxDiscount = Math.max(sourceDiscount, translationDiscount);

  const handlePress = () => {
    const workId = work.id || work.work_id;
    if (workId) trackInteraction(workId, "view_book");
    navigation.navigate("BookDetail", { sourceId: String(source.id), translationId: String(translation.id), source, translation });
  };

  return (
    <TouchableOpacity style={styles.card} onPress={handlePress} activeOpacity={0.7}>
      <View style={styles.thumbnailContainer}>
        {source.thumbnail_url ? <Image source={{ uri: source.thumbnail_url }} style={styles.thumbnail} resizeMode="cover" /> : <View style={[styles.thumbnail, styles.noImage]} />}
        {source.has_audiobook && <View style={styles.audioIcon}><CustomIcon name="headset" size={28} color="#fff" /></View>}
        {maxDiscount > 0 && <View style={styles.saleBadge}><Text style={styles.saleText}>-{maxDiscount}%</Text></View>}
      </View>
      <View style={styles.info}>
        <Text style={styles.title} numberOfLines={2}>{source.title || work.title}</Text>
        <Text style={styles.author}>{author}</Text>
        <Text style={styles.price}>${displayedPrice.toFixed(2)}</Text>
      </View>
    </TouchableOpacity>
  );
});

const BaseballCard = memo(({ work, sourceLang, translationLang, filterAudiobook, navigation, isDesktop }) => {
  const { trackInteraction } = useAuth();
  if (!work || !Array.isArray(work.editions)) return null;
  const source = work.editions.find((e) => e.language_iso === sourceLang) || work.editions[0];
  if (!source) return null;
  const translation = work.editions.find((e) => e.language_iso === translationLang) || source;
  const author = getAuthorName(work);
  let displayedPrice = (Number(source.price) || 0) + (Number(translation?.price) || 0);
  if (filterAudiobook && source.has_audiobook) displayedPrice += (Number(source.audiobook_price) || 0);
  const sourceDiscount = source.list_price && source.price < source.list_price ? Math.round(((source.list_price - source.price) / source.list_price) * 100) : 0;
  const translationDiscount = translation?.list_price && translation?.price < translation?.list_price ? Math.round(((translation.list_price - translation.price) / translation.list_price) * 100) : 0;
  const maxDiscount = Math.max(sourceDiscount, translationDiscount);

  const handlePress = () => {
    const workId = work.id || work.work_id;
    if (workId) trackInteraction(workId, "view_book");
    navigation.navigate("BookDetail", { sourceId: String(source.id), translationId: String(translation.id), source, translation });
  };

  const cardWidth = isDesktop ? 180 : 140;
  const cardHeight = isDesktop ? 260 : 200;

  return (
    <TouchableOpacity style={[styles.baseballCard, { width: cardWidth }]} onPress={handlePress} activeOpacity={0.8}>
      <View style={[styles.baseballThumbnailContainer, { width: cardWidth, height: cardHeight }]}>
        {source.thumbnail_url ? <Image source={{ uri: source.thumbnail_url }} style={styles.baseballThumbnail} resizeMode="cover" /> : <View style={[styles.baseballThumbnail, styles.noImage]} />}
        {source.has_audiobook && <View style={styles.audioIcon}><CustomIcon name="headset" size={28} color="#fff" /></View>}
        {maxDiscount > 0 && <View style={styles.saleBadge}><Text style={styles.saleText}>-{maxDiscount}%</Text></View>}
      </View>
      <View style={styles.baseballInfo}>
        <Text style={styles.baseballTitle} numberOfLines={1}>{source.title || work.title}</Text>
        <Text style={styles.baseballAuthor} numberOfLines={1}>{author}</Text>
        <Text style={styles.baseballPrice}>${displayedPrice.toFixed(2)}</Text>
      </View>
    </TouchableOpacity>
  );
});

const KoboRibbonSection = memo(({ title, data, sourceLang, translationLang, filterAudiobook, navigation, setViewAllSection, setViewAll, isDesktop }) => {
  const { t: tr } = useI18n();
  const flatListRef = React.useRef(null);
  const [scrollX, setScrollX] = React.useState(0);
  const [maxScroll, setMaxScroll] = React.useState(0);

  if (!data || data.length === 0) return null;

  const itemWidth = isDesktop ? 196 : 156; // 180px/140px card + 16px gap
  const pageSize = itemWidth * 6; // Slide 6 books into view at a time

  const handleScroll = (event) => {
    const offsetX = event.nativeEvent.contentOffset.x;
    const contentWidth = event.nativeEvent.contentSize.width;
    const layoutWidth = event.nativeEvent.layoutMeasurement.width;
    setScrollX(offsetX);
    if (contentWidth > layoutWidth) {
      setMaxScroll(contentWidth - layoutWidth);
    }
  };

  const scrollLeft = () => {
    if (flatListRef.current) {
      const target = Math.max(0, scrollX - pageSize);
      flatListRef.current.scrollToOffset({ offset: target, animated: true });
    }
  };

  const scrollRight = () => {
    if (flatListRef.current) {
      const target = maxScroll > 0 ? Math.min(maxScroll, scrollX + pageSize) : scrollX + pageSize;
      flatListRef.current.scrollToOffset({ offset: target, animated: true });
    }
  };

  const showLeft = isDesktop && scrollX > 10;
  const showRight = isDesktop && (maxScroll === 0 || scrollX < maxScroll - 20);

  const cardWidth = isDesktop ? 180 : 140;
  const cardHeight = isDesktop ? 260 : 200;

  return (
    <View style={styles.koboSection}>
      <View style={styles.koboHeaderRow}>
        <Text style={styles.sectionTitle}>{title}</Text>
        <TouchableOpacity 
          onPress={() => { setViewAllSection(title); setViewAll(true); }}
          activeOpacity={0.7}
          style={styles.seeAllHeaderBtn}
        >
          <Text style={styles.seeAllHeaderLink}>{tr("store.see_full_list")} &gt;</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.koboCarouselWrapper}>
        {showLeft && (
          <TouchableOpacity 
            style={[styles.koboArrowBtn, styles.koboArrowLeft, { top: isDesktop ? 105 : 75 }]} 
            onPress={scrollLeft}
            activeOpacity={0.85}
          >
            <CustomIcon name="arrow-back" size={26} color="#B44B2A" />
          </TouchableOpacity>
        )}

        {showRight && (
          <TouchableOpacity 
            style={[styles.koboArrowBtn, styles.koboArrowRight, { top: isDesktop ? 105 : 75 }]} 
            onPress={scrollRight}
            activeOpacity={0.85}
          >
            <CustomIcon name="arrow-forward" size={26} color="#B44B2A" />
          </TouchableOpacity>
        )}

        <FlatList
          ref={flatListRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          data={data.slice(0, 17)}
          renderItem={({ item }) => (
            <BaseballCard 
              work={item} 
              sourceLang={sourceLang} 
              translationLang={translationLang} 
              filterAudiobook={filterAudiobook} 
              navigation={navigation} 
              isDesktop={isDesktop} 
            />
          )}
          keyExtractor={(item) => `kobo-${item.id}`}
          contentContainerStyle={styles.sectionList}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
          removeClippedSubviews={true}
          ListFooterComponent={
            <TouchableOpacity 
              style={[styles.seeAllTileContainer, { width: cardWidth, height: cardHeight }]} 
              activeOpacity={0.7}
              onPress={() => {
                setViewAllSection(title);
                setViewAll(true);
              }}
            >
              <View style={styles.seeAllTileContent}>
                <CustomIcon name="arrow-forward" size={40} color="#B44B2A" />
                <Text style={styles.seeAllTileTitle}>{tr("store.see_full_list")}</Text>
                <Text style={styles.seeAllTileSub}>{tr("store.view_all")}</Text>
              </View>
            </TouchableOpacity>
          }
        />
      </View>
    </View>
  );
});
