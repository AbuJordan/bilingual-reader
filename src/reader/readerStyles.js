/**
 * Theme palettes and EPUB iframe stylesheet generator for Reader.
 */

export const READER_THEMES = {
  light: { bg: '#ffffff', text: '#1a1a1a', muted: '#666', border: '#ccc' },
  sepia: { bg: '#f4ecd8', text: '#5b4636', muted: '#8c7a6b', border: '#d3c1ad' },
  dark: { bg: '#1c2026', text: '#e2e8f0', muted: '#94a3b8', border: '#334155' },
  obsidian: { bg: '#000000', text: '#d4d4d8', muted: '#8a8a93', border: '#262626' },
};

export const buildReaderIframeCss = ({ settings, currentTheme, isMobile, isBookRtl, isEink }) => {
  const { theme, fontFamily, fontSize, lineHeight, paragraphSpacing, margin, isBilingual, readingMode } = settings;
  const sizeFactor = fontSize / 100;
  const paraGap = Number.isFinite(parseFloat(paragraphSpacing)) ? parseFloat(paragraphSpacing) : 0.7;
  const pad = Math.max(margin || 12, 10);

  // Only pull remote Google Fonts stylesheet when the chosen font actually needs it
  // (avoids blocking/stalling iframe layout on offline or slow-Wi-Fi E-Ink devices)
  const needsGoogleFont = /Inter|Outfit|Literata|Scheherazade/i.test(String(fontFamily || '')) || isBookRtl;
  const googleFontImport = needsGoogleFont
    ? "@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;700&family=Outfit:wght@400;700&family=Literata:ital,wght@0,400;0,700;1,400&family=Scheherazade+New:wght@400;700&display=swap');"
    : '';

  return `
      ${googleFontImport}

      html, body, p, span, div, w, h1, h2, h3, h4, h5, h6, blockquote, a, em, strong, .src, .trans, .bilingual-pair, [class*="src"], [class*="trans"] {
        font-family: ${fontFamily} !important;
      }

      /* Override publisher-hardcoded text colors (e.g. p { color: #000 }) so Dark/Obsidian/Sepia themes remain readable */
      body, p, div, section, article, blockquote, li, dd, dt, td, th,
      h1, h2, h3, h4, h5, h6, span, w, em, strong, b, i, u, small, cite, q,
      .bilingual-pair, .src {
        color: ${currentTheme.text} !important;
      }

      a:not([data-footnote]):not(.footnote-ref):not(._idFootnoteLink) {
        color: ${theme === 'dark' || theme === 'obsidian' ? '#e58e73' : '#B44B2A'} !important;
      }

      html, body {
        background-color: ${currentTheme.bg} !important;
        color: ${currentTheme.text} !important;
        line-height: ${lineHeight} !important;
        font-size: ${sizeFactor}rem !important;
        transition: background-color 0.3s, color 0.3s;
        margin: 0 !important;
        padding: ${readingMode === 'scrolled' ? '0px' : (isMobile ? '0px 0 60px 0' : '12px 0 20px 0')} !important;
        overflow-y: ${readingMode === 'scrolled' || isMobile ? 'auto' : 'hidden'} !important;
        ${isMobile ? `
        overflow-x: hidden !important;
        height: auto !important;
        min-height: 100% !important;
        column-width: auto !important;
        -webkit-column-width: auto !important;
        column-count: auto !important;
        -webkit-column-count: auto !important;
        columns: auto !important;
        -webkit-columns: auto !important;
        user-select: none !important;
        -webkit-user-select: none !important;
        ` : `
        width: ${readingMode === 'scrolled' ? '100%' : 'auto'} !important;
        height: 100% !important;
        box-sizing: border-box !important;
        user-select: text !important;
        -webkit-user-select: text !important;
        scrollbar-width: none !important;
        -ms-overflow-style: none !important;
        `}
      }
      *::-webkit-scrollbar,
      html::-webkit-scrollbar,
      body::-webkit-scrollbar {
        display: none !important;
        width: 0 !important;
        height: 0 !important;
      }
      p, blockquote, img, table {
        max-width: 100% !important;
        padding-left: ${pad}px !important;
        padding-right: ${pad}px !important;
        box-sizing: border-box !important;
        overflow-wrap: break-word !important;
      }
      p, div, section, article, blockquote {
        page-break-before: auto !important;
        break-before: auto !important;
        page-break-after: auto !important;
        break-after: auto !important;
        page-break-inside: auto !important;
        break-inside: auto !important;
        -webkit-column-break-inside: auto !important;
        orphans: 1 !important;
        widows: 1 !important;
      }
      p {
        display: block !important;
        line-height: inherit !important;
        margin-top: 0 !important;
        margin-bottom: ${paraGap}em !important;
      }
      .bilingual-pair {
        display: inline !important;
      }
      .src {
        display: inline !important;
        color: ${currentTheme.text} !important;
      }
      .trans {
        display: ${isBilingual ? 'inline' : 'none'} !important;
        font-size: 0.9em !important;
        color: ${currentTheme.muted} !important;
        margin-left: 0.3em !important;
        margin-right: 0.3em !important;
      }
      span.src {
        color: ${currentTheme.text} !important;
        cursor: pointer !important;
        transition: background-color 0.15s ease, border-radius 0.15s ease;
      }
      span.src:hover {
        background-color: rgba(180, 75, 42, 0.14) !important;
        border-radius: 3px;
      }
      span.src.reading-active {
        background-color: rgba(250, 204, 21, 0.35) !important;
        border-bottom: 2px solid #eab308;
        border-radius: 2px;
      }
      span.trans {
        display: ${isBilingual ? 'inline' : 'none'} !important;
        color: ${currentTheme.muted} !important;
        font-style: italic !important;
        font-size: 0.9em !important;
        margin-left: 0.4em !important;
        margin-right: 0.4em !important;
        cursor: pointer !important;
        opacity: 0.85;
      }
      span.trans:hover {
        color: ${currentTheme.text} !important;
        opacity: 1;
      }
      w {
        cursor: pointer !important;
        display: inline !important;
        border-radius: 2px;
        transition: background-color 0.15s;
      }
      w:hover {
        background-color: rgba(180, 75, 42, 0.22) !important;
      }
      w.active-lemma-match {
        background-color: rgba(234, 179, 8, 0.35) !important;
        border-bottom: 2px solid #eab308 !important;
      }
      .word-starred {
        background-color: rgba(251, 191, 36, 0.34) !important;
        border-bottom: 2px solid rgba(245, 158, 11, 0.85) !important;
        border-radius: 3px !important;
      }
      .sentence-active {
        border-bottom: 2px solid ${isEink ? '#111111' : '#B44B2A'} !important;
        background-color: transparent !important;
      }
      body .highlight-active, w.highlight-active, .highlight-active {
        background-color: ${isEink ? '#111111' : 'rgba(250, 204, 21, 0.78)'} !important;
        color: ${isEink ? '#ffffff' : '#09090b'} !important;
        font-weight: inherit !important;
        padding: 0 !important;
        margin: 0 !important;
        border-radius: 2px !important;
        ${isEink ? 'box-shadow: 0 0 0 2px #111111 !important;' : 'box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.78), inset 0 -2px 0 #b45309 !important;'}
        box-decoration-break: clone !important;
        -webkit-box-decoration-break: clone !important;
      }
      .tts-sentence-active {
        background-color: ${theme === 'dark' || theme === 'obsidian' ? 'rgba(180, 75, 42, 0.22)' : 'rgba(180, 75, 42, 0.14)'} !important;
        border-bottom: none !important;
        border-radius: 2px !important;
        transition: background-color 0.3s ease !important;
      }
      a[data-footnote], a.footnote-ref, a._idFootnoteLink {
        cursor: pointer !important;
        text-decoration: none !important;
        color: ${theme === 'dark' || theme === 'obsidian' ? '#fbbf24' : '#d97706'} !important;
        font-weight: 700 !important;
        padding: 0 4px !important;
        margin: 0 1px !important;
        border-radius: 4px !important;
        background-color: ${theme === 'dark' || theme === 'obsidian' ? 'rgba(251, 191, 36, 0.18)' : 'rgba(217, 119, 6, 0.12)'} !important;
        border-bottom: 1px dotted ${theme === 'dark' || theme === 'obsidian' ? '#fbbf24' : '#d97706'} !important;
        transition: background-color 0.15s, color 0.15s !important;
        display: inline-block !important;
        line-height: 1.1 !important;
      }
      a[data-footnote]:hover, a.footnote-ref:hover, a._idFootnoteLink:hover {
        background-color: ${theme === 'dark' || theme === 'obsidian' ? 'rgba(251, 191, 36, 0.32)' : 'rgba(217, 119, 6, 0.25)'} !important;
      }
      #be-chapter-end-spacer {
        display: block !important;
        width: 100% !important;
        height: auto !important;
        min-height: 1px !important;
        box-sizing: content-box !important;
        line-height: 1px !important;
        font-size: 1px !important;
        margin: 0 !important;
        padding: 0 !important;
        border: 0 !important;
        pointer-events: none !important;
        user-select: none !important;
        -webkit-user-select: none !important;
        color: transparent !important;
      }
    `;
};
