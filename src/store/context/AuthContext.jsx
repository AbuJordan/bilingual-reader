import React, { createContext, useState, useEffect, useContext } from "react";
import {
  registerUserApi,
  loginUserApi,
  oauthLoginApi,
  fetchUserProfileApi,
  updateUserPreferencesApi,
  toggleBookInteractionApi
} from "../api";
import {
  getAuthToken,
  persistAuth,
  logoutUser as unifiedLogout,
  subscribeAuth,
} from "../../services/ReaderAuthService";

const AuthContext = createContext();

const getStoredToken = () => getAuthToken();

export const AuthProvider = ({ children }) => {
  const [token, setToken] = useState(getStoredToken());
  const [user, setUser] = useState(null);
  const [preferences, setPreferences] = useState(null);
  const [savedBooks, setSavedBooks] = useState([]);
  const [loading, setLoading] = useState(true);

  // Stay strictly synchronized with the unified ReaderAuthService
  useEffect(() => {
    const unsub = subscribeAuth((nextState) => {
      setToken(nextState.token || null);
      if (!nextState.token) {
        setUser(null);
        setPreferences(null);
        setSavedBooks([]);
      } else if (nextState.user) {
        setUser(nextState.user);
      }
    });
    return unsub;
  }, []);

  // Load user profile on startup if token exists
  useEffect(() => {
    if (!token) {
      setUser(null);
      setPreferences(null);
      setSavedBooks([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    fetchUserProfileApi(token)
      .then((data) => {
        if (data.user) {
          setUser(data.user);
          setPreferences(data.preferences || {});
          setSavedBooks(data.saved_books || []);
        } else {
          setToken(null);
          unifiedLogout();
        }
      })
      .catch((err) => {
        console.warn("Failed to load user profile:", err);
      })
      .finally(() => setLoading(false));
  }, [token]);

  const loginWithEmail = async (email, password) => {
    const data = await loginUserApi(email, password);
    if (data.token && data.user) {
      persistAuth(data.token, data.user);
      setToken(data.token);
      setUser(data.user);
      return { success: true };
    }
    return { success: false, error: data.error || "Login failed" };
  };

  const registerWithEmail = async (email, password, fullName) => {
    const data = await registerUserApi(email, password, fullName);
    if (data.token && data.user) {
      persistAuth(data.token, data.user);
      setToken(data.token);
      setUser(data.user);
      return { success: true };
    }
    return { success: false, error: data.error || "Registration failed" };
  };

  const loginWithOAuth = async (provider, credentials = {}) => {
    const data = await oauthLoginApi(provider, credentials);
    if (data.token && data.user) {
      persistAuth(data.token, data.user);
      setToken(data.token);
      setUser(data.user);
      return { success: true };
    }
    return { success: false, error: data.error || "OAuth login failed" };
  };

  const updatePreferences = async (newPrefs) => {
    if (!token) return;
    setPreferences((prev) => ({ ...prev, ...newPrefs }));
    await updateUserPreferencesApi(token, newPrefs);
  };

  const toggleFavorite = async (workId) => {
    if (!token) return false;
    const isCurrentlySaved = savedBooks.some((b) => Number(b.work_id) === Number(workId) && b.interaction_type === "favorite");
    
    if (isCurrentlySaved) {
      setSavedBooks((prev) => prev.filter((b) => !(Number(b.work_id) === Number(workId) && b.interaction_type === "favorite")));
    } else {
      setSavedBooks((prev) => [...prev, { work_id: Number(workId), interaction_type: "favorite" }]);
    }

    await toggleBookInteractionApi(token, workId, "favorite");
    return true;
  };

  const trackInteraction = async (workId, interactionType) => {
    if (!workId) return;
    try {
      if (typeof localStorage !== "undefined") {
        const stored = localStorage.getItem("bilingual_viewed_works") || "[]";
        let viewed = [];
        try { viewed = JSON.parse(stored); } catch (e) { viewed = []; }
        const strId = String(workId);
        viewed = viewed.filter(id => id !== strId);
        viewed.unshift(strId);
        localStorage.setItem("bilingual_viewed_works", JSON.stringify(viewed.slice(0, 30)));
      }

      let guestId = null;
      if (!token && typeof localStorage !== "undefined") {
        guestId = localStorage.getItem("chselect_guest_id");
        if (!guestId) {
          guestId = `guest_${Math.random().toString(36).substring(2)}_${Date.now()}`;
          localStorage.setItem("chselect_guest_id", guestId);
        }
      }
      await toggleBookInteractionApi(token, workId, interactionType, guestId);
    } catch (e) {
      console.warn("Failed to track interaction:", e);
    }
  };

  const logout = () => {
    unifiedLogout();
    setToken(null);
    setUser(null);
    setPreferences(null);
    setSavedBooks([]);
  };

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        preferences,
        savedBooks,
        loading,
        loginWithEmail,
        registerWithEmail,
        loginWithOAuth,
        updatePreferences,
        toggleFavorite,
        trackInteraction,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
