# Bilingual Edition Reader

Open-source EPUB & aligned bilingual book reader for **Web (PWA)**, **Android**, and **Android E-Ink e-readers**.

- **Website:** https://bilingualedition.com
- **Web Reader:** https://reader.bilingualedition.com
- **Android Testing (Google Play):** https://play.google.com/apps/testing/com.bilingualedition.reader

---

## Features

- **Bring Your Own Books (DRM-Free EPUB / `.be`):** Read standard EPUBs or sentence-aligned bilingual `.be` editions without subscription lock-in.
- **Embedded On-Demand Translations:** Keep the original book typography intact — tap any sentence to reveal an aligned human translation, or swipe for an AI literal breakdown (with optional Bring-Your-Own OpenRouter API key).
- **Word-Level Analysis & Offline Dictionaries:** Tap or long-press words for aligned phrase highlighting, offline StarDict/SQLite dictionary lookups, grammar/context explanations, and personal word history.
- **Synchronized Audiobooks & TTS:** Pair DRM-free audiobooks with text highlighting or use built-in text-to-speech.
- **Desktop, Mobile & E-Ink Engines:** 2-column paginated spreads on desktop and a discrete, low-refresh page-turn engine tuned for Android E-Ink devices (including RTL support for Arabic).
- **33 Interface Languages:** Full UI localization across 33 languages, including right-to-left (RTL) layout support.

---

## Bilingual Book Format (`.be` / Aligned EPUB)

Bilingual Edition uses an open, EPUB 3–based XHTML structure with inline sentence pairs (`span.src` / `span.trans`), word-level `<w>` tokens, optional SQLite `word_mappings` databases, and optional `audiobook/sync.json` audio sync.

- Read the full format guide & working XHTML example in **[docs/BOOK_FORMAT.md](./docs/BOOK_FORMAT.md)**.

---

## Local Development

### Prerequisites
- Node.js 20+ (Node 22 recommended)
- JDK 21 & Android SDK (only required for building the Android app via Capacitor)

### Run the Web App Locally

```bash
npm install --legacy-peer-deps
npm run dev
```

Open `http://localhost:8080` in your browser.

### Production Web Build

```bash
npm run build
```

The production bundle is generated in `dist/`.

### Android Build (Capacitor)

```bash
npm run build
npx cap sync android
```

To open the Android project in Android Studio:

```bash
npx cap open android
```

For signed release builds, create `android/key.properties` (gitignored) with your keystore credentials:

```properties
storeFile=/path/to/your-upload.jks
storePassword=...
keyAlias=...
keyPassword=...
```

---

## Contributing

Bug reports, E-Ink device compatibility fixes, translation improvements, and pull requests are welcome. Please open an issue first for major feature changes.

## Support

Questions or issues? Reach out at **support@bilingualedition.com** or open a GitHub issue.

## License

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** ? see the [LICENSE](./LICENSE) file for details.
