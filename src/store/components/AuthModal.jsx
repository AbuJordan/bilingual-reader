import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  Image,
  ScrollView,
} from "react-native";
import CustomIcon from "./CustomIcon";
import { useAuth } from "../context/AuthContext";

export default function AuthModal({ visible, onClose }) {
  const { loginWithEmail, registerWithEmail, loginWithOAuth } = useAuth();
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  if (!visible) return null;

  const handleSubmit = async () => {
    if (!email || !password) {
      setError("Please fill in all required fields.");
      return;
    }
    setLoading(true);
    setError(null);

    let res;
    if (isSignUp) {
      res = await registerWithEmail(email, password, fullName);
    } else {
      res = await loginWithEmail(email, password);
    }

    setLoading(false);
    if (res.success) {
      onClose();
    } else {
      setError(res.error || "Authentication failed.");
    }
  };

  const handleGoogleCredentialResponse = async (response) => {
    if (!response || !response.credential) return;
    setLoading(true);
    setError(null);
    try {
      // Decode Google OAuth JWT payload
      const base64Url = response.credential.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(atob(base64).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
      const payload = JSON.parse(jsonPayload);

      if (payload && payload.email) {
        const res = await loginWithOAuth("google", payload.sub || `google_${payload.email}`, payload.email, payload.name || payload.email.split("@")[0], payload.picture);
        setLoading(false);
        if (res.success) {
          onClose();
        } else {
          setError(res.error || "Failed to authenticate with Google.");
        }
      }
    } catch (err) {
      setLoading(false);
      setError("Failed to decode Google account credential.");
    }
  };

  const handleSocialLogin = async (provider) => {
    setLoading(true);
    setError(null);

    if (provider === "google" && typeof window !== "undefined" && window.google?.accounts?.id) {
      try {
        window.google.accounts.id.initialize({
          client_id: "622300804783-09uidkft3nqlodvebvaitso87k6gheus.apps.googleusercontent.com",
          callback: handleGoogleCredentialResponse,
          auto_select: false,
        });
        window.google.accounts.id.prompt((notification) => {
          if (notification.isNotDisplayed() || notification.isSkippedMoment() || notification.isDismissedMoment()) {
            setLoading(false);
            setError("Google sign-in prompt was dismissed or unavailable. Please try again or sign in with email.");
          }
        });
        return;
      } catch (e) {
        console.warn("Google GIS initialization notice:", e);
      }
    }

    setLoading(false);
    setError(`Social sign-in with ${provider} is currently unavailable in this view. Please sign in with email and password.`);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Image source={{ uri: "/logo.svg?v=3" }} style={styles.brandIcon} />
              <Text style={styles.headerTitle}>{isSignUp ? "Create Account" : "Welcome Back"}</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <CustomIcon name="close" size={24} color="#aaa" />
            </TouchableOpacity>
          </View>

          <Text style={styles.subtitle}>
            {isSignUp ? "Sign up to sync your bilingual library across devices" : "Sign in to access your saved books and language preferences"}
          </Text>

          {error && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
            {/* Social Login Buttons */}
            <View style={styles.socialContainer}>
              <TouchableOpacity
                style={[styles.socialButton, { backgroundColor: "#ffffff" }]}
                onPress={() => handleSocialLogin("google")}
                disabled={loading}
              >
                <Image
                  source={{ uri: "https://upload.wikimedia.org/wikipedia/commons/5/53/Google_%22G%22_Logo.svg" }}
                  style={styles.socialIcon}
                />
                <Text style={[styles.socialButtonText, { color: "#333" }]}>Continue with Google</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.socialButton, { backgroundColor: "#000000" }]}
                onPress={() => handleSocialLogin("apple")}
                disabled={loading}
              >
                <CustomIcon name="apple" size={22} color="#fff" style={{ marginRight: 8 }} />
                <Text style={[styles.socialButtonText, { color: "#fff" }]}>Continue with Apple</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.socialButton, { backgroundColor: "#1877f2" }]}
                onPress={() => handleSocialLogin("facebook")}
                disabled={loading}
              >
                <CustomIcon name="facebook" size={22} color="#fff" style={{ marginRight: 8 }} />
                <Text style={[styles.socialButtonText, { color: "#fff" }]}>Continue with Facebook</Text>
              </TouchableOpacity>
            </View>

            {/* Divider */}
            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>OR</Text>
              <View style={styles.dividerLine} />
            </View>

            {/* Form Inputs */}
            {isSignUp && (
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Full Name</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Alex Smith"
                  placeholderTextColor="#777"
                  value={fullName}
                  onChangeText={setFullName}
                  autoCapitalize="words"
                />
              </View>
            )}

            <View style={styles.inputGroup}>
              <Text style={styles.label}>Email Address</Text>
              <TextInput
                style={styles.input}
                placeholder="name@example.com"
                placeholderTextColor="#777"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>Password</Text>
              <TextInput
                style={styles.input}
                placeholder="••••••••"
                placeholderTextColor="#777"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
              />
            </View>

            <TouchableOpacity style={styles.submitBtn} onPress={handleSubmit} disabled={loading}>
              {loading ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={styles.submitBtnText}>{isSignUp ? "Create Account" : "Sign In"}</Text>
              )}
            </TouchableOpacity>

            {/* Toggle Mode */}
            <View style={styles.toggleRow}>
              <Text style={styles.toggleText}>
                {isSignUp ? "Already have an account?" : "Don't have an account yet?"}
              </Text>
              <TouchableOpacity onPress={() => setIsSignUp(!isSignUp)}>
                <Text style={styles.toggleLink}>{isSignUp ? "Sign In" : "Sign Up"}</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.75)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 440,
    backgroundColor: "#F7F5F0",
    borderRadius: 16,
    padding: 24,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
    boxShadow: "0 20px 40px rgba(0,0,0,0.6)",
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  brandIcon: {
    width: 28,
    height: 28,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: "bold",
    color: "#ffffff",
  },
  closeBtn: {
    padding: 4,
  },
  subtitle: {
    color: "#aaa",
    fontSize: 13,
    marginBottom: 20,
  },
  errorBox: {
    backgroundColor: "rgba(231, 76, 60, 0.2)",
    borderColor: "#e74c3c",
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 16,
  },
  errorText: {
    color: "#ff6b6b",
    fontSize: 13,
    textAlign: "center",
  },
  socialContainer: {
    gap: 10,
    marginBottom: 16,
  },
  socialButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    borderRadius: 10,
    paddingHorizontal: 16,
  },
  socialIcon: {
    width: 18,
    height: 18,
    marginRight: 10,
  },
  socialButtonText: {
    fontSize: 14,
    fontWeight: "600",
  },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 14,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#18181B",
  },
  dividerText: {
    color: "#777",
    fontSize: 12,
    paddingHorizontal: 10,
    fontWeight: "bold",
  },
  inputGroup: {
    marginBottom: 14,
  },
  label: {
    color: "#ddd",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 6,
  },
  input: {
    backgroundColor: "rgba(255, 255, 255, 0.07)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.15)",
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: "#fff",
    fontSize: 14,
  },
  submitBtn: {
    backgroundColor: "#B44B2A",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 10,
    marginBottom: 16,
  },
  submitBtnText: {
    color: "#0f0f1d",
    fontSize: 15,
    fontWeight: "bold",
  },
  toggleRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
  },
  toggleText: {
    color: "#aaa",
    fontSize: 13,
  },
  toggleLink: {
    color: "#B44B2A",
    fontSize: 13,
    fontWeight: "bold",
  },
});
