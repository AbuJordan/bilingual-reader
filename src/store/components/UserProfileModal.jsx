import React from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  Image,
  ScrollView,
} from "react-native";
import CustomIcon from "./CustomIcon";
import { useAuth } from "../context/AuthContext";

export default function UserProfileModal({ visible, onClose }) {
  const { user, preferences, savedBooks, logout } = useAuth();

  if (!visible || !user) return null;

  const favoriteCount = savedBooks.filter((b) => b.interaction_type === "favorite").length;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.headerRow}>
            <Text style={styles.headerTitle}>Account Profile</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <CustomIcon name="close" size={24} color="#aaa" />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            {/* Profile Avatar Card */}
            <View style={styles.profileCard}>
              {user.avatar_url ? (
                <Image source={{ uri: user.avatar_url }} style={styles.avatarImage} />
              ) : (
                <View style={styles.avatarPlaceholder}>
                  <Text style={styles.avatarInitial}>{(user.full_name || user.email)[0].toUpperCase()}</Text>
                </View>
              )}
              <Text style={styles.userName}>{user.full_name || "Bilingual Reader"}</Text>
              <Text style={styles.userEmail}>{user.email}</Text>
            </View>

            {/* Stats Row */}
            <View style={styles.statsRow}>
              <View style={styles.statBox}>
                <CustomIcon name="bookmark" size={22} color="#B44B2A" />
                <Text style={styles.statNumber}>{savedBooks.length}</Text>
                <Text style={styles.statLabel}>Saved Books</Text>
              </View>
              <View style={styles.statBox}>
                <CustomIcon name="favorite" size={22} color="#ff6b6b" />
                <Text style={styles.statNumber}>{favoriteCount}</Text>
                <Text style={styles.statLabel}>Favorites</Text>
              </View>
            </View>

            {/* Settings Section */}
            <View style={styles.section}>
              <Text style={styles.sectionHeader}>Synced Account Preferences</Text>
              
              <View style={styles.prefRow}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <CustomIcon name="language" size={20} color="#aaa" />
                  <Text style={styles.prefLabel}>Native Language</Text>
                </View>
                <Text style={styles.prefValue}>{(preferences?.native_language || "eng").toUpperCase()}</Text>
              </View>

              <View style={styles.prefRow}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <CustomIcon name="school" size={20} color="#aaa" />
                  <Text style={styles.prefLabel}>Learning Language</Text>
                </View>
                <Text style={styles.prefValue}>{(preferences?.learning_language || "ger").toUpperCase()}</Text>
              </View>

              <View style={styles.prefRow}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <CustomIcon name="bar-chart" size={20} color="#aaa" />
                  <Text style={styles.prefLabel}>CEFR Level</Text>
                </View>
                <Text style={styles.prefValue}>{preferences?.reading_level || "All Levels"}</Text>
              </View>
            </View>

            {/* Logout Button */}
            <TouchableOpacity
              style={styles.logoutBtn}
              onPress={() => {
                logout();
                onClose();
              }}
            >
              <CustomIcon name="logout" size={20} color="#ff4757" style={{ marginRight: 8 }} />
              <Text style={styles.logoutBtnText}>Sign Out</Text>
            </TouchableOpacity>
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
    marginBottom: 20,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#ffffff",
  },
  closeBtn: {
    padding: 4,
  },
  profileCard: {
    alignItems: "center",
    paddingVertical: 16,
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    borderRadius: 12,
    marginBottom: 16,
  },
  avatarImage: {
    width: 64,
    height: 64,
    borderRadius: 32,
    marginBottom: 10,
  },
  avatarPlaceholder: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "#B44B2A",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 10,
  },
  avatarInitial: {
    fontSize: 26,
    fontWeight: "bold",
    color: "#161625",
  },
  userName: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#fff",
    marginBottom: 2,
  },
  userEmail: {
    fontSize: 13,
    color: "#aaa",
  },
  statsRow: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 20,
  },
  statBox: {
    flex: 1,
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    borderRadius: 12,
    padding: 14,
    alignItems: "center",
  },
  statNumber: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#fff",
    marginVertical: 4,
  },
  statLabel: {
    fontSize: 11,
    color: "#aaa",
  },
  section: {
    marginBottom: 20,
  },
  sectionHeader: {
    fontSize: 13,
    fontWeight: "bold",
    color: "#B44B2A",
    marginBottom: 10,
    textTransform: "uppercase",
  },
  prefRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255, 255, 255, 0.08)",
  },
  prefLabel: {
    fontSize: 14,
    color: "#ddd",
  },
  prefValue: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#B44B2A",
  },
  logoutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 71, 87, 0.15)",
    borderWidth: 1,
    borderColor: "rgba(255, 71, 87, 0.4)",
    borderRadius: 10,
    paddingVertical: 12,
    marginTop: 10,
  },
  logoutBtnText: {
    color: "#ff4757",
    fontSize: 15,
    fontWeight: "bold",
  },
});
