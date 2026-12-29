# AGENTS.md — Bilingual Reader (`bilingual-reader`)

> **Public Open-Source Repo (GNU AGPL-3.0):** `https://github.com/AbuJordan/bilingual-reader`  
> For recent build/commit history, run `git log -n 15 --oneline` rather than maintaining a manual changelog.

---

## 1. Architecture & Key Paths
- **Stack:** Vite + React 19 + Capacitor 8 (`com.bilingualedition.reader`), Dexie (IndexedDB), `epubjs`, `sql.js`, `@breezystack/lamejs`.
- **Core Entrypoints:**
  - `src/App.jsx` — App shell, 4-tab bottom nav, Android hardware back stack, native auth/import handoffs.
  - `src/components/Reader.jsx` + `src/reader/` (`constants.js`, `languageUtils.js`, `aiHelpers.js`, `readerStyles.js`) + `src/components/reader/` (`WordAnalysisPanel.jsx`, `FloatingTranslationCard.jsx`, `TtsAudioBar.jsx`, `ReaderSettingsModal.jsx`, `TocDrawer.jsx`, `AiModelPickerModal.jsx`).
  - `src/components/Library.jsx` + `src/services/AutoImportService.js` + `src/db.js` — `.be` / `.epub` / `.zip` library, audio cache, and Dexie schema.
  - `src/services/PlatformBridge.js` — **Single abstraction** for all `window.AndroidNativeFileBridge` calls. Never reference `window.AndroidNativeFileBridge` directly in UI components.
  - `src/services/deviceDetection.js` — E-Ink detection (`isEinkActive()`) and preference persistence.
  - `src/i18n/index.js` + `src/i18n/locales/*.json` — 33 languages (`en.json` bundled synchronously; 32 others lazy-loaded via `import.meta.glob`).
  - `android/app/src/main/java/com/bilingualedition/reader/MainActivity.java` — Native Google Sign-In, SAF/incoming `.be` file staging, Wi-Fi transfer server, E-Ink detection & `requestEinkRepaint()`.
  - `docs/BOOK_FORMAT.md` — Open `.be` / aligned EPUB 3 + SQLite + `audiobook/sync.json` specification.

---

## 2. Build, Sync & Release Commands (Windows PowerShell)
- **Safety + Web Build:** `npm.cmd run build` (runs `eslint -c eslint.undef.config.js src` via `check:safety` before `vite build`).
- **Sync to Android:** `npx.cmd cap sync android`
- **Web Deploy (Cloudflare Pages):**
  ```powershell
  npm.cmd run build
  npx.cmd wrangler pages deploy dist --project-name=bilingualapp --branch=main --commit-dirty=true
  ```
  *(Serves `https://reader.bilingualedition.com`.)*
- **Local Debug APK:**
  ```powershell
  $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
  cd android; .\gradlew.bat assembleDebug
  ```
  - Unified external Gradle output dir (avoids OneDrive locks): **`C:\android-cache\bilingual-reader\app\outputs\apk\debug\app-debug.apk`** (never copy from `android\app\build\outputs\...`).
  - Verify `output-metadata.json` and confirm `assets/public/index.html` matches `dist/index.html`.
- **Google Play Release:** Bump `version` in `package.json` and `versionCode` / `versionName` in `android/app/build.gradle`, commit, and push a `v*` tag (`.github/workflows/release-play-store.yml` builds signed `.aab` and uploads to Internal Testing).

---

## 3. Hard-Won Invariants ("Never Break These")

### EPUB.js & Reader Engines
- **Desktop vs Mobile/E-Ink:** Desktop (`!isMobile && !isEink`) uses `flow: 'paginated'`, `spread: 'always'`, and `width: auto !important` on `html, body` (never `width: 100%` or `overflow-x: hidden` inside the iframe, which clips spreads). Mobile & E-Ink use `flow: 'scrolled-doc'` with discrete `translateY` page turns.
- **RTL Chapter Start:** Never pass `direction: 'rtl'` into `epub.js` `book.renderTo(...)` (it triggers a Chromium scroll-into-blank-space bug). Align container `dir="rtl"` and flip `‹`/`›` navigation buttons dynamically via `isRtl`.
- **Continuous Mode End Spacer:** Keep `#be-chapter-end-spacer` (with `\u200B`) in scrolled mode so `epub.js` `contents.textHeight()` and `doc.body.scrollHeight` match.

### E-Ink / Legacy WebView Constraints
- **No CSS `inset: 0`:** Older OBOOK / Android E-Ink WebViews do not support `inset`; use explicit `top`/`left`/`right`/`bottom`.
- **Async UI Repaints:** E-Ink WebViews can stall non-input DOM updates inside transformed layers (e.g., `.dict-panel-slider` after an async LLM fetch). Call `requestEinkRepaint()` (and disable `.animate-swipe` transitions when `isEinkActive()` is true).
- **No Momentum / Heavy Effects:** Keep `transition: none`, `backdrop-filter: none`, and high-contrast `#111111`/`#ffffff` highlights when `isEinkActive()` is true.

### Google Play Store & Android (`targetSdkVersion = 36`)
- **Large-Screen Compatibility:** Never add `android:screenOrientation="portrait"` to `AndroidManifest.xml` (Play Console flags it as incompatible with tablets/foldables). Compact phone portrait locking (`smallestScreenWidthDp < 600`) lives in `MainActivity.applyCompactPhoneOrientationLock()`.
- **Storage & Billing Compliance:** Never re-add `MANAGE_EXTERNAL_STORAGE` (use SAF, app-private `Android/data/com.bilingualedition.reader/files`, `.be` tap-to-open, or Local Wi-Fi Transfer). On `IS_NATIVE_APP`, never render direct external "Buy" / Kobo affiliate links or Stripe checkout buttons—direct users to `store.bilingualedition.com` / `reader.bilingualedition.com` on PC.
- **Dynamic Version:** `vite.config.js` injects `__APP_VERSION__` from `android/app/build.gradle` `versionName`—keep `package.json` and `android/app/build.gradle` in sync.

### Security & Open-Source Hygiene
- Never commit `.env*`, keystores (`*.jks`, `*.keystore`, `key.properties`), service-account JSONs, `AI_HANDOVER.md`, personal emails, or hardcoded API keys.
- All AI & TTS requests go through `EBookStore` Worker (`/api/ai/chat/completions`, `/api/ai/transcribe`) or user-supplied BYOK OpenRouter keys.
