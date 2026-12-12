# Bilingual Edition Book Format Specification (`.be` / Aligned EPUB)

Bilingual Edition Reader opens both **standard DRM-free EPUBs** and **aligned bilingual books** (`.be` bundles or standalone aligned `.epub` files).

The format is intentionally built on top of standard **EPUB 3 / XHTML** and **SQLite** so that:
- Original publisher typography, chapters, headings, blockquotes, poetry, and images remain completely intact.
- Translations stay tucked cleanly behind the source prose until summoned (or toggled inline).
- Anyone can inspect, validate, or generate compatible bilingual books using their own scripts or tools.

---

## 1. Bundle Layout (`.be` Archive)

A `.be` file is a standard ZIP archive containing an aligned EPUB plus optional companion data:

```text
my-book.be (ZIP archive)
├── book.epub                   # Standard EPUB 3 with inline bilingual XHTML markup
├── mappings_c00.db             # Optional: per-chapter SQLite word alignment DBs
├── mappings_c01.db             #   (or a single unified mappings.db file)
├── bilingual_manifest.json     # Optional: package metadata
├── audiobook/                  # Optional: synchronized audiobook bundle
│   ├── sync.json               #   Track list + sentence-level timestamps
│   ├── track_000.m4a           #   Audio tracks (.m4a, .mp3, .ogg, .opus)
│   └── track_001.m4a
└── audio/                      # Optional: cached per-sentence TTS clips
    ├── manifest.json
    └── *.mp3
```

> **Standalone `.epub` support:** You can also import an aligned `.epub` file directly without wrapping it in a `.be` archive. Sentence-level popup translations and dictionary lookups work out of the box; adding the `.db` file(s) enables word- and phrase-level highlighting inside the translation popup.

---

## 2. XHTML Chapter Organization

Aligned chapters stay standard valid XHTML. Instead of tearing the book apart into two-column HTML tables, each sentence pair sits **inline inside its original block element** (`<p>`, `<blockquote>`, `<li>`, `<h1>`–`<h6>`, etc.).

### Core Elements & Classes

| Element / Class | Role |
| :--- | :--- |
| `<span class="bilingual-pair">` | Optional inline wrapper grouping a source sentence and its translation. *(If omitted, the Reader automatically groups adjacent `src_` / `trg_` siblings.)* |
| `<span class="src" id="src_..." lang="xx">` | The visible source-language sentence. Preserves original book styling (`display: inline`). |
| `<span class="trans" id="trg_..." lang="yy">` | The embedded translation sentence. Hidden (`display: none`) during normal reading, shown in the floating translation popup when tapped (or inline when Interlinear mode is enabled). |
| `<w id="s_..." data-l="...">` | Individual source-language word token inside `span.src`. |
| `<w id="t_..." data-l="...">` | Individual target-language word token inside `span.trans`. |

### Pairing Convention (`id` Matching)

The Reader links a source sentence to its embedded translation by swapping the `src_` and `trg_` ID prefixes:

- Source sentence ID: `src_<chapter>_<sentence>` (e.g. `src_c01_0001`)
- Translation sentence ID: `trg_<chapter>_<sentence>` (e.g. `trg_c01_0001`)

When a reader taps any word `<w>` inside `span.src#src_c01_0001`, the Reader locates `span.trans#trg_c01_0001` in the same document and renders its contents in the floating translation card.

### Language Detection (`lang`)

Put BCP-47 / ISO 639-1 language codes directly on `span.src` and `span.trans` (for example `lang="fr"` and `lang="en"`). The Reader scans the first aligned sentences to auto-configure:
- Right-to-left (RTL) page-turn direction and Arabic typography when `lang="ar"` (or `fa`, `ur`, `he`)
- Default offline/online dictionary language pair
- Text-to-speech voice selection

### Human vs. Machine Translation Marker

By default, `span.trans` is treated as a **human literary translation**. If a sentence (or chapter) contains a machine-generated translation, mark `span.trans` with:

```html
<span class="trans ai-trans" id="trg_c01_0002" lang="en" data-translation-type="ai">...</span>
```

The Reader uses `data-translation-type="ai"` (or class `ai-trans`) to label the translation accurately and avoid offering redundant AI re-translation slides.

---

## 3. Word-Level Tokens (`<w>`) & Lemmas

Wrapping words in `<w>` elements unlocks three features in the Reader:
1. **Tap-to-highlight phrase alignment** (highlights the exact corresponding word(s) in the translation popup)
2. **Instant dictionary & grammar lookup** (long-press on mobile / right-click on desktop)
3. **In-book concordance** (find every other occurrence of the same word/lemma in the book)

### Token ID Convention

```text
Source token:      s_<chapterKey>_<sentenceNum>_<tokenIdx>   (e.g. s_c01_0001_0)
Translation token: t_<chapterKey>_<sentenceNum>_<tokenIdx>   (e.g. t_c01_0001_0)
```

- The chapter prefix (`c00`, `c01`, `c02`, ...) matching `^[st]_(c\d+)` allows the Reader to dynamically load the matching split SQLite file (`*_c01.db`) on demand, keeping RAM usage low on Android and E-Ink devices.
- Keep punctuation and whitespace outside `<w>` tags (or keep `<w>` clean) so dictionary lookups match cleanly.

### Optional `data-l` (Lemma) Attribute

Include `data-l` with the dictionary base form of the word whenever available:

```html
<w id="s_c01_0001_2" data-l="aller">allait</w>
```

For Arabic and other inflected/voweled scripts, setting `data-l` to the unvoweled dictionary lemma dramatically improves offline StarDict and concordance matches.

---

## 4. Minimal Working XHTML Example

```xhtml
<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="fr">
<head>
  <title>Chapter 1</title>
</head>
<body>
  <section>
    <h1>Chapter 1</h1>
    <p>
      <span class="bilingual-pair">
        <span class="src" id="src_c01_0001" lang="fr">
          <w id="s_c01_0001_0" data-l="il">Il</w>
          <w id="s_c01_0001_1" data-l="pleuvoir">pleuvait</w>
          <w id="s_c01_0001_2" data-l="doucement">doucement</w>
          <w id="s_c01_0001_3" data-l="sur">sur</w>
          <w id="s_c01_0001_4" data-l="le">la</w>
          <w id="s_c01_0001_5" data-l="ville">ville</w>.
        </span>
        <span class="trans" id="trg_c01_0001" lang="en">
          <w id="t_c01_0001_0" data-l="it">It</w>
          <w id="t_c01_0001_1" data-l="be">was</w>
          <w id="t_c01_0001_2" data-l="rain">raining</w>
          <w id="t_c01_0001_3" data-l="softly">softly</w>
          <w id="t_c01_0001_4" data-l="over">over</w>
          <w id="t_c01_0001_5" data-l="the">the</w>
          <w id="t_c01_0001_6" data-l="city">city</w>.
        </span>
      </span>
    </p>
  </section>
</body>
</html>
```

When rendered in Bilingual Edition Reader:
- During normal reading, only **"Il pleuvait doucement sur la ville."** is visible — styled with the book's native CSS and the reader's font/margin settings.
- Tapping **`pleuvait`** (`s_c01_0001_1`) opens the floating translation card showing **"It *was raining* softly over the city."** with **`was`** and **`raining`** highlighted via the SQLite word mappings below.

---

## 5. Word Alignment Database Schema (`.db`)

Word-to-word and phrase-to-phrase mappings are stored in standard SQLite 3 database(s) queried client-side via `sql.js`:

```sql
CREATE TABLE word_mappings (
  source_id TEXT NOT NULL,
  target_id TEXT NOT NULL
);

CREATE INDEX idx_word_mappings_source ON word_mappings (source_id);
CREATE INDEX idx_word_mappings_target ON word_mappings (target_id);
```

### Example Rows (1-to-Many Supported)

For the example sentence above (`pleuvait` → `was raining`):

| `source_id` | `target_id` |
| :--- | :--- |
| `s_c01_0001_0` | `t_c01_0001_0` |
| `s_c01_0001_1` | `t_c01_0001_1` |
| `s_c01_0001_1` | `t_c01_0001_2` |
| `s_c01_0001_2` | `t_c01_0001_3` |
| `s_c01_0001_3` | `t_c01_0001_4` |
| `s_c01_0001_4` | `t_c01_0001_5` |
| `s_c01_0001_5` | `t_c01_0001_6` |

- **Many-to-one** and **many-to-many** idioms work the same way — simply insert one row per aligned `(source_id, target_id)` pair.
- **Bidirectional lookup:** Tapping a source word queries `WHERE source_id = ?`; tapping a translation word inside the popup queries `WHERE target_id = ?` (and powers Reverse Concordance across the book).
- **Split chapter DB naming:** For large books, split databases by chapter using `_c<digits>.db` (e.g. `mappings_c00.db`, `mappings_c01.db`). The Reader automatically detects split DBs and loads only the active chapter's database into memory.

---

## 6. Optional Synced Audiobook Layout (`audiobook/sync.json`)

To bundle a synchronized audiobook inside a `.be` archive, include `audiobook/sync.json` along with the referenced audio tracks:

```json
{
  "version": 1,
  "engine": "whisper",
  "granularity": "sentence",
  "tracks": [
    {
      "id": 0,
      "file": "audiobook/track_000.m4a",
      "title": "Chapter 1",
      "duration": 842.5
    }
  ],
  "sentences": {
    "src_c01_0001": {
      "t": 0,
      "s": 12.40,
      "e": 15.85
    }
  }
}
```

- **`tracks`**: Array of audio track objects (`id`, archive-relative `file` path, `title`, and `duration` in seconds). Supported formats: `.m4a`, `.m4b`, `.mp3`, `.ogg`, `.opus`.
- **`sentences`**: Dictionary keyed by `span.src` element ID (`src_...`), where:
  - `t` = track `id`
  - `s` = sentence start time (seconds)
  - `e` = sentence end time (seconds)

During playback, the Reader highlights the active `span.src` with `.reading-active` and automatically turns pages as the narration advances.
