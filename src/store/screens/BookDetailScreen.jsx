import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  Image,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  useWindowDimensions,
} from "react-native";
import CustomIcon from "../components/CustomIcon";
import { fetchBookDescription, BASE_URL } from "../api";
import { useAuth } from "../context/AuthContext";
import { IS_NATIVE_APP } from "../../services/deviceDetection";
import { useI18n } from "../../i18n";

const WebBrowser = {
  openBrowserAsync: async (url) => {
    if (typeof window !== "undefined" && url) {
      if (IS_NATIVE_APP && window.AndroidNativeFileBridge && typeof window.AndroidNativeFileBridge.openExternalUrl === "function") {
        window.AndroidNativeFileBridge.openExternalUrl(url);
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    }
  }
};

export default function BookDetailScreen({ route, navigation, onSelectBookForAlignment }) {
  const { t } = useI18n();
  const { user, savedBooks = [], toggleFavorite, trackInteraction } = useAuth();
  const { width } = useWindowDimensions();
  const isDesktop = width >= 768;
  const source = route.params?.source;
  const translation = route.params?.translation;
  const [activeTab, setActiveTab] = useState("translation");
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [purchaseInfoVisible, setPurchaseInfoVisible] = useState(false);
  const [reportTarget, setReportTarget] = useState("source"); // 'source' or 'translation'
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Sync report target with current active tab when opening the modal
  React.useEffect(() => {
    if (reportModalVisible) {
      setReportTarget(activeTab);
    }
  }, [reportModalVisible]);

  if (!source || !translation) {
    return (
      <View style={[styles.container, { justifyContent: "center", alignItems: "center", padding: 20 }]}>
        <Text style={{ fontSize: 20, color: "#e74c3c", fontWeight: "bold", marginBottom: 10 }}>Book Details Unavailable</Text>
        <Text style={{ color: "#666", textAlign: "center", marginBottom: 20 }}>Please select a book from the bookstore catalog to view its details.</Text>
        <TouchableOpacity 
          style={{ backgroundColor: "#B44B2A", paddingHorizontal: 24, paddingVertical: 12, borderRadius: 8 }}
          onPress={() => navigation.navigate("EBook Store")}
        >
          <Text style={{ color: "#fff", fontWeight: "bold" }}>Back to Storefront</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const activeEdition = activeTab === "source" ? source : translation;
  const currentWorkId = source.work_id || source.workId || translation.work_id || translation.workId || source.id;
  const isFavorited = savedBooks.some((b) => Number(b.work_id) === Number(currentWorkId) && b.interaction_type === "favorite");
  const handleToggleFavoritePress = async () => {
    if (!user) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("beOpenAccountModal"));
      }
      return;
    }
    if (currentWorkId && typeof toggleFavorite === "function") {
      await toggleFavorite(currentWorkId);
    }
  };
  const targetReportEdition = reportTarget === "source" ? source : translation;
  const totalPrice = (Number(source.price) || 0) + (Number(translation.price) || 0);
  const totalWithAudio = totalPrice + (Number(source.audiobook_price) || 0);

  const [sourceDesc, setSourceDesc] = useState("");
  const [translationDesc, setTranslationDesc] = useState("");
  const [loadingDesc, setLoadingDesc] = useState(true);

  React.useEffect(() => {
    Promise.all([
      fetchBookDescription(source.id),
      fetchBookDescription(translation.id)
    ]).then(([sDesc, tDesc]) => {
      setSourceDesc(sDesc);
      setTranslationDesc(tDesc);
    }).catch(e => console.error("Error fetching descriptions", e))
    .finally(() => setLoadingDesc(false));
  }, [source.id, translation.id]);

  const activeDescription = activeTab === "source" ? sourceDesc : translationDesc;

  const handleReportSubmit = async (issueType) => {
    setSubmitting(true);
    try {
      const res = await fetch(`${BASE_URL}/metadata_reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          edition_id: targetReportEdition.id,
          issue_type: issueType,
        }),
      });
      if (res.ok) {
        setSubmitted(true);
        setTimeout(() => {
          setReportModalVisible(false);
          setSubmitted(false);
        }, 2200);
      } else {
        alert("Failed to submit report. Please try again.");
      }
    } catch (e) {
      console.error("Error submitting report", e);
      alert("Network error: Could not reach storefront server.");
    } finally {
      setSubmitting(false);
    }
  };

  const thumbWidth = isDesktop ? 160 : 100;
  const thumbHeight = isDesktop ? 230 : 140;

  return (
    <View style={styles.container}>
      {/* Top Header Navigation Bar aligned flush with 880px book tile container */}
      <View style={{ backgroundColor: "#EFECE4", width: "100%", borderBottomWidth: 1, borderBottomColor: "#D8D3C8" }}>
        <View style={[{ maxWidth: 880, width: "100%", alignSelf: "center", flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 10, gap: 10 }]}>
          <TouchableOpacity
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 2,
              backgroundColor: "#FFFFFF",
              borderWidth: 1,
              borderColor: "#18181B",
            }}
            onPress={() => navigation.goBack()}
            activeOpacity={0.75}
          >
            <CustomIcon name="arrow-back" size={18} color="#18181B" />
            <Text style={{ color: "#18181B", fontSize: 13.5, fontWeight: "700" }}>{t('store.back_to_bookstore')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 12,
              paddingVertical: 7,
              borderRadius: 2,
              backgroundColor: isFavorited ? "#B44B2A" : "#FFFFFF",
              borderWidth: 1,
              borderColor: "#B44B2A",
            }}
            onPress={handleToggleFavoritePress}
            activeOpacity={0.75}
          >
            <CustomIcon name={isFavorited ? "favorite" : "favorite-border"} size={17} color={isFavorited ? "#FFFFFF" : "#B44B2A"} />
            <Text style={{ color: isFavorited ? "#FFFFFF" : "#B44B2A", fontSize: 13.5, fontWeight: "700" }}>
              {isFavorited ? t('store.saved') : t('store.add_to_favorites')}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Header Section with Top Titles, Thumbnails, and Prices */}
      <View style={[styles.headerSection, isDesktop && { maxWidth: 880, alignSelf: "center", width: "100%", borderRadius: 12, marginTop: 16 }]}>
        {/* Top Titles Row (Source Center-Left, Native Center-Right) */}
        <View style={styles.topTitlesRow}>
          <View style={styles.topTitleBox}>
            <Text style={styles.topTitleText} numberOfLines={2}>{source.title}</Text>
            <Text style={styles.topLangSub}>{source.language_iso?.toUpperCase()}</Text>
          </View>
          <View style={styles.topTitleBox}>
            <Text style={styles.topTitleText} numberOfLines={2}>{translation.title}</Text>
            <Text style={styles.topLangSub}>{translation.language_iso?.toUpperCase()} (Native)</Text>
          </View>
        </View>

        <View style={styles.thumbnailRow}>
          <View style={styles.thumbnailBox}>
            <TouchableOpacity 
              style={[styles.thumbnailContainer, { width: thumbWidth, height: thumbHeight }]}
              onPress={() => {
                if (IS_NATIVE_APP) {
                  setPurchaseInfoVisible(true);
                } else if (source.kobo_affiliate_link) {
                  WebBrowser.openBrowserAsync(source.kobo_affiliate_link);
                }
              }}
              activeOpacity={0.85}
            >
              {source.thumbnail_url ? (
                <Image source={{ uri: source.thumbnail_url }} style={[styles.thumbnail, { width: thumbWidth, height: thumbHeight }]} />
              ) : (
                <View style={[styles.thumbnail, styles.noImage, { width: thumbWidth, height: thumbHeight }]} />
              )}
              {source.has_audiobook && (
                <View style={styles.audioIcon}>
                  <CustomIcon name="headset" size={16} color="#fff" />
                </View>
              )}
              {source.list_price && source.price < source.list_price && (
                <View style={styles.saleBadge}>
                  <Text style={styles.saleText}>{t("store.sale")}</Text>
                </View>
              )}
            </TouchableOpacity>
            <Text style={styles.thumbLabel}>{source.language_iso?.toUpperCase()}</Text>
          </View>

          <View style={styles.thumbnailBox}>
            <TouchableOpacity 
              style={[styles.thumbnailContainer, { width: thumbWidth, height: thumbHeight }]}
              onPress={() => {
                if (IS_NATIVE_APP) {
                  setPurchaseInfoVisible(true);
                } else if (translation.kobo_affiliate_link) {
                  WebBrowser.openBrowserAsync(translation.kobo_affiliate_link);
                }
              }}
              activeOpacity={0.85}
            >
              {translation.thumbnail_url ? (
                <Image source={{ uri: translation.thumbnail_url }} style={[styles.thumbnail, { width: thumbWidth, height: thumbHeight }]} />
              ) : (
                <View style={[styles.thumbnail, styles.noImage, { width: thumbWidth, height: thumbHeight }]} />
              )}
              {translation.list_price && translation.price < translation.list_price && (
                <View style={styles.saleBadge}>
                  <Text style={styles.saleText}>{t("store.sale")}</Text>
                </View>
              )}
            </TouchableOpacity>
            <Text style={styles.thumbLabel}>{translation.language_iso?.toUpperCase()}</Text>
          </View>
        </View>

        {/* Price Breakdown aligned with thumbnails */}
        <TouchableOpacity
          style={styles.priceRow}
          disabled={!IS_NATIVE_APP}
          onPress={() => setPurchaseInfoVisible(true)}
          activeOpacity={0.75}
        >
          <View style={styles.priceAlignBox}>
            {source.list_price && source.price < source.list_price && (
              <Text style={styles.listPriceText}>${source.list_price}</Text>
            )}
            <Text style={styles.priceValue}>${source.price || "0.00"}</Text>
          </View>
          <View style={styles.operatorAlignBox}>
            <Text style={styles.priceOperator}>+</Text>
          </View>
          <View style={styles.priceAlignBox}>
            {translation.list_price && translation.price < translation.list_price && (
              <Text style={styles.listPriceText}>${translation.list_price}</Text>
            )}
            <Text style={styles.priceValue}>${translation.price || "0.00"}</Text>
          </View>
          <View style={styles.operatorAlignBox}>
            <Text style={styles.priceOperator}>=</Text>
          </View>
          <Text style={styles.priceTotal}>${totalPrice.toFixed(2)}</Text>
        </TouchableOpacity>

        {/* Centered Source Audiobook Link */}
        {source.has_audiobook && (
          <>
            <View style={styles.audioCenteredRow}>
              <TouchableOpacity 
                style={styles.audioLinkContainer}
                onPress={() => {
                  if (IS_NATIVE_APP) {
                    setPurchaseInfoVisible(true);
                  } else if (source.audiobook_link) {
                    WebBrowser.openBrowserAsync(source.audiobook_link);
                  }
                }}
              >
                <CustomIcon name="headset" size={20} color="#B44B2A" style={{ marginRight: 8 }} />
                <Text style={styles.audioLinkLarge}>{t("store.audiobook_edition")}</Text>
                <Text style={styles.audioPriceLarge}> ${source.audiobook_price || "0.00"}</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              style={styles.grandTotalRow}
              disabled={!IS_NATIVE_APP}
              onPress={() => setPurchaseInfoVisible(true)}
              activeOpacity={0.75}
            >
              <Text style={styles.grandTotalLabel}>{t("store.total_with_audiobook")}</Text>
              <Text style={styles.grandTotalValue}>${totalWithAudio.toFixed(2)}</Text>
            </TouchableOpacity>
          </>
        )}
      </View>

      {/* Desktop: Side-by-Side Dual Column Synopses (No Tabs) */}
      {isDesktop ? (
        <ScrollView style={[styles.desktopDescContainer, { maxWidth: 880, alignSelf: "center", width: "100%" }]} contentContainerStyle={styles.desktopDescContent}>
          {loadingDesc ? (
            <ActivityIndicator size="small" color="#B44B2A" style={{ marginTop: 20 }} />
          ) : (
            <View style={styles.desktopDescRow}>
              {/* Left Column: Source Synopsis */}
              <View style={styles.desktopDescCol}>
                <Text style={styles.desktopColHeader}>{source.language_iso?.toUpperCase()} Synopsis</Text>
                <Text style={styles.description}>
                  {sourceDesc ? sourceDesc.replace(/<[^>]*>/g, "") : "No description available."}
                </Text>
              </View>

              {/* Right Column: Native Language Synopsis */}
              <View style={styles.desktopDescCol}>
                <Text style={styles.desktopColHeader}>{translation.language_iso?.toUpperCase()} (Native) Synopsis</Text>
                <Text style={styles.description}>
                  {translationDesc ? translationDesc.replace(/<[^>]*>/g, "") : "No description available."}
                </Text>
              </View>
            </View>
          )}

          {!IS_NATIVE_APP && (
          <TouchableOpacity 
            style={[styles.reportButton, { alignSelf: "center", paddingHorizontal: 24, marginTop: 24 }]}
            onPress={() => setReportModalVisible(true)}
            activeOpacity={0.7}
          >
            <CustomIcon name="flag" size={16} color="#e74c3c" style={{ marginRight: 6 }} />
            <Text style={styles.reportButtonText}>{t("store.report_error")}</Text>
          </TouchableOpacity>
          )}

          <Text style={{ fontSize: 11.5, lineHeight: 17, color: "#71717A", textAlign: "center", marginTop: 18, paddingHorizontal: 16 }}>
            {t("store.affiliate_disclosure")}
          </Text>
        </ScrollView>
      ) : (
        /* Mobile: Tabs with Left = Source, Right = Native (Default Active) */
        <>
          <View style={styles.tabs}>
            <TouchableOpacity
              style={[styles.tab, activeTab === "source" && styles.activeTab]}
              onPress={() => setActiveTab("source")}
            >
              <Text style={[styles.tabText, activeTab === "source" && styles.activeTabText]}>
                {source.language_iso?.toUpperCase()}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tab, activeTab === "translation" && styles.activeTab]}
              onPress={() => setActiveTab("translation")}
            >
              <Text style={[styles.tabText, activeTab === "translation" && styles.activeTabText]}>
                {translation.language_iso?.toUpperCase()} (Native)
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.descriptionBox} contentContainerStyle={styles.descriptionContent}>
            {loadingDesc ? (
              <ActivityIndicator size="small" color="#B44B2A" style={{ marginTop: 20 }} />
            ) : (
              <View>
                <Text style={styles.description}>
                  {activeDescription
                    ? activeDescription.replace(/<[^>]*>/g, "")
                    : "No description available."}
                </Text>
                
                {!IS_NATIVE_APP && (
                <TouchableOpacity 
                  style={styles.reportButton}
                  onPress={() => setReportModalVisible(true)}
                  activeOpacity={0.7}
                >
                  <CustomIcon name="flag" size={16} color="#e74c3c" style={{ marginRight: 6 }} />
                  <Text style={styles.reportButtonText}>{t("store.report_error")}</Text>
                </TouchableOpacity>
                )}

                <Text style={{ fontSize: 11.5, lineHeight: 17, color: "#71717A", textAlign: "center", marginTop: 16 }}>
                  {t("store.affiliate_disclosure")}
                </Text>
              </View>
            )}
          </ScrollView>
        </>
      )}

      {/* Report Problem Modal */}
      <Modal
        visible={reportModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setReportModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            {submitted ? (
              <View style={styles.successContainer}>
                <CustomIcon name="check-circle" size={54} color="#2ecc71" />
                <Text style={styles.successTitle}>{t("store.report_logged")}</Text>
                <Text style={styles.successSubtitle}>{t("store.report_logged_sub")}</Text>
              </View>
            ) : (
              <>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>{t("store.report_problem")}</Text>
                  <TouchableOpacity onPress={() => setReportModalVisible(false)}>
                    <CustomIcon name="close" size={24} color="#aaa" />
                  </TouchableOpacity>
                </View>

                {submitting ? (
                  <View style={{ paddingVertical: 40, alignItems: "center" }}>
                    <ActivityIndicator size="large" color="#B44B2A" />
                    <Text style={{ marginTop: 12, color: "#666" }}>{t("store.logging_report")}</Text>
                  </View>
                ) : (
                  <View style={{ flex: 1 }}>
                    {/* Explicit Language Segmented Selector */}
                    <Text style={styles.modalLabel}>{t("store.which_edition")}</Text>
                    <View style={styles.modalSelectorRow}>
                      <TouchableOpacity 
                        style={[styles.modalSelector, reportTarget === "source" && styles.modalSelectorActive]}
                        onPress={() => setReportTarget("source")}
                      >
                        <Text style={[styles.modalSelectorText, reportTarget === "source" && styles.modalSelectorActiveText]}>
                          {source.language_iso?.toUpperCase()} Edition
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity 
                        style={[styles.modalSelector, reportTarget === "translation" && styles.modalSelectorActive]}
                        onPress={() => setReportTarget("translation")}
                      >
                        <Text style={[styles.modalSelectorText, reportTarget === "translation" && styles.modalSelectorActiveText]}>
                          {translation.language_iso?.toUpperCase()} Edition
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <Text style={styles.modalSubtitle}>
                      Select the issue you noticed with this edition:
                    </Text>

                    <View style={styles.optionsContainer}>
                      <TouchableOpacity 
                        style={styles.optionItem}
                        onPress={() => handleReportSubmit("wrong_book")}
                      >
                        <CustomIcon name="book" size={20} color="#e74c3c" style={styles.optionIcon} />
                        <View>
                          <Text style={styles.optionTitle}>{t("store.wrong_book")}</Text>
                          <Text style={styles.optionDesc}>{t("store.wrong_book_desc")}</Text>
                        </View>
                      </TouchableOpacity>

                      <TouchableOpacity 
                        style={styles.optionItem}
                        onPress={() => handleReportSubmit("wrong_language")}
                      >
                        <CustomIcon name="translate" size={20} color="#f39c12" style={styles.optionIcon} />
                        <View>
                          <Text style={styles.optionTitle}>{t("store.wrong_language")}</Text>
                          <Text style={styles.optionDesc}>{t("store.wrong_language_desc")}</Text>
                        </View>
                      </TouchableOpacity>

                      <TouchableOpacity 
                        style={styles.optionItem}
                        onPress={() => handleReportSubmit("wrong_link")}
                      >
                        <CustomIcon name="link-off" size={20} color="#3498db" style={styles.optionIcon} />
                        <View>
                          <Text style={styles.optionTitle}>{t("store.broken_link")}</Text>
                          <Text style={styles.optionDesc}>{t("store.broken_link_desc")}</Text>
                        </View>
                      </TouchableOpacity>

                      <TouchableOpacity 
                        style={styles.optionItem}
                        onPress={() => handleReportSubmit("wrong_price")}
                      >
                        <CustomIcon name="local-offer" size={20} color="#2ecc71" style={styles.optionIcon} />
                        <View>
                          <Text style={styles.optionTitle}>{t("store.wrong_price")}</Text>
                          <Text style={styles.optionDesc}>{t("store.wrong_price_desc")}</Text>
                        </View>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* Native App Purchase Info Modal */}
      <Modal
        visible={purchaseInfoVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setPurchaseInfoVisible(false)}
      >
        <TouchableOpacity
          style={{
            flex: 1,
            backgroundColor: "rgba(0, 0, 0, 0.65)",
            justifyContent: "center",
            alignItems: "center",
            padding: 24,
          }}
          activeOpacity={1}
          onPress={() => setPurchaseInfoVisible(false)}
        >
          <TouchableOpacity
            activeOpacity={1}
            onPress={(e) => e.stopPropagation && e.stopPropagation()}
            style={{
              backgroundColor: "#FFFFFF",
              borderRadius: 2,
              padding: 22,
              width: "100%",
              maxWidth: 360,
              borderWidth: 1,
              borderColor: "#18181B",
            }}
          >
            <Text style={{ color: "#18181B", fontSize: 17, fontWeight: "700", marginBottom: 12 }}>
              How to Purchase
            </Text>
            <Text style={{ color: "#52525B", fontSize: 14, lineHeight: 22, marginBottom: 20 }}>
              To purchase these books, add this page to favorites, then login on your PC at{" "}
              <Text
                style={{ color: "#B44B2A", textDecorationLine: "underline", fontWeight: "600" }}
                onPress={() => WebBrowser.openBrowserAsync("https://store.bilingualedition.com")}
              >
                store.bilingualedition.com
              </Text>
              . Click your profile to view favorites.
            </Text>
            <TouchableOpacity
              style={{
                backgroundColor: "#18181B",
                paddingVertical: 11,
                borderRadius: 2,
                alignItems: "center",
              }}
              onPress={() => setPurchaseInfoVisible(false)}
              activeOpacity={0.85}
            >
              <Text style={{ color: "#F7F5F0", fontSize: 14, fontWeight: "700" }}>Got it</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* Buy & Align Buttons (Web only; native Android uses favorites + PC store dialog) */}
      {!IS_NATIVE_APP && (
      <View style={[styles.buttonContainer, isDesktop && { maxWidth: 880, alignSelf: "center", width: "100%" }]}>
        <TouchableOpacity
          style={[styles.buyButton, styles.buyButtonLeft]}
          onPress={() => {
            const wId = source.work_id || source.workId || source.id;
            if (wId) trackInteraction(wId, "purchase_click");
            if (source.kobo_affiliate_link) {
              WebBrowser.openBrowserAsync(source.kobo_affiliate_link);
            }
          }}
          activeOpacity={0.8}
        >
          <Text style={styles.buyButtonText}>Buy {source.language_iso?.toUpperCase()}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.buyButton, styles.buyButtonRight]}
          onPress={() => {
            const wId = translation.work_id || translation.workId || translation.id;
            if (wId) trackInteraction(wId, "purchase_click");
            if (translation.kobo_affiliate_link) {
              WebBrowser.openBrowserAsync(translation.kobo_affiliate_link);
            }
          }}
          activeOpacity={0.8}
        >
          <Text style={styles.buyButtonText}>Buy {translation.language_iso?.toUpperCase()}</Text>
        </TouchableOpacity>

        {onSelectBookForAlignment && (
          <TouchableOpacity
            style={[styles.buyButton, { backgroundColor: "#B44B2A", marginLeft: 8 }]}
            onPress={() => {
              onSelectBookForAlignment({ source, translation });
            }}
            activeOpacity={0.8}
          >
            <Text style={[styles.buyButtonText, { color: "#18181B" }]}>⚡ Align</Text>
          </TouchableOpacity>
        )}
      </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, height: "100%", overflow: "hidden", backgroundColor: "#F7F5F0" },
  headerSection: {
    backgroundColor: "#F7F5F0",
    paddingBottom: 20,
  },
  topTitlesRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 4,
    gap: 16,
  },
  topTitleBox: {
    flex: 1,
    alignItems: "center",
  },
  topTitleText: {
    color: "#18181B",
    fontSize: 17,
    fontWeight: "bold",
    textAlign: "center",
  },
  topLangSub: {
    color: "#B44B2A",
    fontSize: 11,
    fontWeight: "600",
    marginTop: 2,
  },
  desktopDescContainer: {
    flex: 1,
    padding: 20,
  },
  desktopDescContent: {
    paddingBottom: 20,
  },
  desktopDescRow: {
    flexDirection: "row",
    gap: 24,
  },
  desktopDescCol: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 20,
    borderWidth: 1,
    borderColor: "#e1e8ed",
    elevation: 2,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  desktopColHeader: {
    fontSize: 15,
    fontWeight: "bold",
    color: "#B44B2A",
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    paddingBottom: 8,
  },
  titleBanner: {
    paddingHorizontal: 24,
    paddingTop: 20,
    paddingBottom: 4,
    width: "100%",
  },
  detailBookTitle: {
    color: "#18181B",
    fontSize: 22,
    fontWeight: "bold",
    textAlign: "left",
  },
  thumbnailRow: {
    flexDirection: "row",
    justifyContent: "center",
    paddingVertical: 16,
    gap: 24,
  },
  thumbnailBox: { alignItems: "center" },
  thumbnail: { width: 100, height: 140, borderRadius: 4 },
  noImage: { backgroundColor: "#444" },
  thumbLabel: { color: "#52525B", fontSize: 11, fontWeight: "600", marginTop: 6 },
  tabs: {
    flexDirection: "row",
    backgroundColor: "#fff",
    borderBottomWidth: 1,
    borderBottomColor: "#ddd",
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    alignItems: "center",
  },
  activeTab: {
    borderBottomWidth: 2,
    borderBottomColor: "#B44B2A",
  },
  tabText: { fontSize: 14, color: "#888", fontWeight: "600" },
  activeTabText: { color: "#B44B2A" },
  descriptionBox: { flex: 1, padding: 16 },
  descriptionContent: { paddingBottom: 16 },
  description: { fontSize: 15, color: "#333", lineHeight: 24 },
  error: { textAlign: "center", marginTop: 40, color: "red", fontSize: 16 },
  buttonContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 60, // raised to avoid android home bar
  },
  buyButton: {
    flex: 1,
    backgroundColor: "#B44B2A",
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: "center",
  },
  buyButtonLeft: {
    marginRight: 8,
  },
  buyButtonRight: {
    marginLeft: 8,
  },
  buyButtonText: { color: "#fff", fontSize: 16, fontWeight: "bold" },
  thumbnailContainer: { position: "relative" },
  audioIcon: {
    position: "absolute",
    bottom: 6,
    right: 6,
    backgroundColor: "rgba(26, 26, 46, 0.9)",
    padding: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.3)",
  },
  saleBadge: {
    position: "absolute",
    top: 6,
    left: 6,
    backgroundColor: "#e74c3c",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  saleText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "bold",
  },
  listPriceText: {
    color: "#71717A",
    fontSize: 12,
    textDecorationLine: "line-through",
    marginBottom: -2,
  },
  priceRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "flex-end", // Align to bottom to handle varying text heights
    paddingTop: 4,
    paddingLeft: 40,
  },
  priceAlignBox: {
    width: 100,
    alignItems: "center",
  },
  operatorAlignBox: {
    width: 24,
    alignItems: "center",
    paddingBottom: 2, // nudge up slightly
  },
  priceValue: {
    color: "#18181B",
    fontSize: 18,
    fontWeight: "600",
  },
  priceOperator: {
    color: "#52525B",
    fontSize: 16,
  },
  priceTotal: {
    color: "#18181B",
    fontSize: 22,
    fontWeight: "bold",
    marginLeft: 8,
  },
  audioRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    paddingTop: 8,
    paddingLeft: 40,
  },
  audioLinkContainer: {
    flexDirection: "row",
    alignItems: "center",
  },
  audioLink: {
    color: "#B44B2A",
    fontSize: 13,
    textDecorationLine: "underline",
  },
  audioPrice: {
    color: "#18181B",
    fontSize: 13,
    fontWeight: "600",
  },
  audioCenteredRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    paddingTop: 16,
    paddingBottom: 4,
  },
  audioLinkLarge: {
    color: "#B44B2A",
    fontSize: 18,
    fontWeight: "bold",
    textDecorationLine: "underline",
  },
  audioPriceLarge: {
    color: "#18181B",
    fontSize: 18,
    fontWeight: "bold",
  },
  grandTotalRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    paddingTop: 4,
    paddingBottom: 8,
  },
  grandTotalLabel: {
    color: "#52525B",
    fontSize: 14,
    marginRight: 6,
  },
  grandTotalValue: {
    color: "#18181B",
    fontSize: 18,
    fontWeight: "bold",
  },
  reportButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "#e74c3c",
    borderRadius: 8,
    marginTop: 20,
    backgroundColor: "rgba(231, 76, 60, 0.05)",
  },
  reportButtonText: {
    color: "#e74c3c",
    fontSize: 14,
    fontWeight: "600",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.6)",
    justifyContent: "flex-end",
  },
  modalContent: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 24,
    minHeight: 400,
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
    marginBottom: 20,
    lineHeight: 20,
  },
  modalLabel: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#18181B",
    marginBottom: 8,
  },
  modalSelectorRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 20,
  },
  modalSelector: {
    flex: 1,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#ddd",
    borderRadius: 8,
    alignItems: "center",
    backgroundColor: "#fafafa",
  },
  modalSelectorActive: {
    borderColor: "#B44B2A",
    backgroundColor: "rgba(74, 144, 226, 0.08)",
  },
  modalSelectorText: {
    fontSize: 14,
    color: "#777",
    fontWeight: "600",
  },
  modalSelectorActiveText: {
    color: "#B44B2A",
  },
  optionsContainer: {
    gap: 12,
  },
  optionItem: {
    flexDirection: "row",
    alignItems: "center",
    padding: 16,
    borderWidth: 1,
    borderColor: "#eee",
    borderRadius: 10,
    backgroundColor: "#fcfcfc",
  },
  optionIcon: {
    marginRight: 16,
  },
  optionTitle: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#333",
  },
  optionDesc: {
    fontSize: 12,
    color: "#777",
    marginTop: 2,
  },
  successContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 40,
  },
  successTitle: {
    fontSize: 22,
    fontWeight: "bold",
    color: "#2ecc71",
    marginTop: 16,
    marginBottom: 8,
  },
  successSubtitle: {
    fontSize: 14,
    color: "#666",
    textAlign: "center",
    lineHeight: 22,
    paddingHorizontal: 20,
  },
});
