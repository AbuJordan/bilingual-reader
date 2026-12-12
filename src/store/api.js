export const BASE_URL = "https://ebook-store-api.jeremyhbullard.workers.dev";

const DEFAULT_LANGUAGES = ["eng", "fin", "spa", "fra", "deu", "zho", "jpn", "rus", "ara"];

export async function fetchVisitorGeo() {
  try {
    const res = await fetch(`${BASE_URL}/api/geo`);
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

export async function fetchLanguages(translationLang = null) {
  try {
    const url = translationLang
      ? `${BASE_URL}/api/languages?translation=${encodeURIComponent(translationLang)}`
      : `${BASE_URL}/api/languages`;
    const res = await fetch(url);
    if (!res.ok) {
      console.error(`fetchLanguages failed: ${res.status} ${res.statusText}`);
      return DEFAULT_LANGUAGES;
    }
    const data = await res.json();
    
    // Deduplicate
    const seen = new Set();
    const list = data
      .map((r) => (r.language_iso && r.language_iso.toLowerCase() === "ar" ? "ara" : r.language_iso))
      .filter((l) => {
        if (!l || seen.has(l)) return false;
        seen.add(l);
        return true;
      });
    return list.length > 0 ? list : DEFAULT_LANGUAGES;
  } catch (err) {
    console.warn("fetchLanguages network error, using default language list:", err);
    return DEFAULT_LANGUAGES;
  }
}

export async function fetchBooks(sourceLang, translationLang, searchQuery = "", genre = null, level = null, audiobook = false, onSale = false, original = false) {
  try {
    const qParam = searchQuery ? `&q=${encodeURIComponent(searchQuery)}` : "";
    const genreParam = genre ? `&genre=${encodeURIComponent(genre)}` : "";
    const levelParam = level && level !== "All Levels" ? `&level=${encodeURIComponent(level)}` : "";
    const audiobookParam = audiobook ? `&audiobook=true` : "";
    const onSaleParam = onSale ? `&onsale=true` : "";
    const originalParam = original ? `&original=true` : "";
    
    const res = await fetch(
      `${BASE_URL}/api/books?source=${sourceLang}&translation=${translationLang}${qParam}${genreParam}${levelParam}${audiobookParam}${onSaleParam}${originalParam}`
    );
    if (!res.ok) {
      const errorBody = await res.text();
      console.error(`fetchBooks failed: ${res.status} ${res.statusText}`, errorBody);
      return [];
    }
    return await res.json();
  } catch (err) {
    console.warn("fetchBooks network error:", err);
    return [];
  }
}

export async function fetchBookDescription(editionId) {
  try {
    const res = await fetch(`${BASE_URL}/api/editions/${editionId}/description`);
    if (!res.ok) return "";
    const data = await res.json();
    return data[0]?.description || "";
  } catch (err) {
    console.warn("fetchBookDescription error:", err);
    return "";
  }
}

export async function fetchTaxonomy() {
  try {
    const res = await fetch(`${BASE_URL}/api/taxonomy`);
    if (!res.ok) return [];
    return await res.json();
  } catch (err) {
    console.warn("fetchTaxonomy error:", err);
    return [];
  }
}

// Authentication & User Profile API Functions
export async function registerUserApi(email, password, fullName) {
  try {
    const res = await fetch(`${BASE_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, full_name: fullName }),
    });
    return await res.json();
  } catch (err) {
    return { error: err.message };
  }
}

export async function loginUserApi(email, password) {
  try {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    return await res.json();
  } catch (err) {
    return { error: err.message };
  }
}

export async function oauthLoginApi(provider, providerUserId, email, fullName, avatarUrl) {
  try {
    const res = await fetch(`${BASE_URL}/api/auth/oauth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, provider_user_id: providerUserId, email, full_name: fullName, avatar_url: avatarUrl }),
    });
    return await res.json();
  } catch (err) {
    return { error: err.message };
  }
}

export async function fetchUserProfileApi(token) {
  try {
    const res = await fetch(`${BASE_URL}/api/user/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return { error: "Failed to fetch profile" };
    return await res.json();
  } catch (err) {
    return { error: err.message };
  }
}

export async function updateUserPreferencesApi(token, preferences) {
  try {
    const res = await fetch(`${BASE_URL}/api/user/preferences`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(preferences),
    });
    return await res.json();
  } catch (err) {
    return { error: err.message };
  }
}

export async function toggleBookInteractionApi(token, workId, interactionType, guestId = null) {
  try {
    const headers = { "Content-Type": "application/json" };
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    const res = await fetch(`${BASE_URL}/api/user/interactions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ work_id: workId, interaction_type: interactionType, guest_id: guestId }),
    });
    return await res.json();
  } catch (err) {
    return { error: err.message };
  }
}

export async function fetchRecommendationsApi(token, sourceLang = "de", translationLang = "en", guestId = null) {
  try {
    const headers = {};
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    const query = new URLSearchParams({ source: sourceLang, translation: translationLang });
    if (guestId) query.append("guest_id", guestId);

    const res = await fetch(`${BASE_URL}/api/user/recommendations?${query.toString()}`, { headers });
    if (!res.ok) return { work_ids: [] };
    return await res.json();
  } catch (err) {
    return { work_ids: [] };
  }
}

