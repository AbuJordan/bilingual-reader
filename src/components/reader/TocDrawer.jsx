import React from 'react';
import { normalizeHref } from '../../reader/languageUtils';

/**
 * Table of Contents Drawer Overlay with RTL paginated chapter-start reset support.
 */
export default function TocDrawer({
  isOpen,
  onClose,
  toc,
  renditionRef,
  viewerRef,
  lastAppendedIndexRef,
  appendedSectionsRef,
  isRtl,
  bookLanguageRef,
  isMobile,
  readerSettingsRef,
}) {
  if (!isOpen) return null;

  const handleSelectItem = (item) => {
    if (renditionRef.current && item.href) {
      try {
        const book = renditionRef.current.book;
        if (book && book.spine) {
          const sec = book.spine.get(item.href);
          let targetIdx = sec && typeof sec.index === 'number' ? sec.index : -1;
          if (targetIdx === -1 && book.spine.spineItems) {
            const normTarget = normalizeHref(item.href);
            targetIdx = book.spine.spineItems.findIndex(
              (s) => s.href && normalizeHref(s.href) === normTarget
            );
          }
          if (targetIdx !== -1) {
            lastAppendedIndexRef.current = targetIdx;
            appendedSectionsRef.current.clear();
            appendedSectionsRef.current.add(targetIdx);
          }
        }
        const isBookRtlNow = isRtl || ['ar', 'he', 'fa', 'ur'].includes(bookLanguageRef.current);
        let displayTarget = item.href;
        // In RTL paginated chapters, epub.js's moveTo(#fragment) subtracts view width
        // and lands on the last page of the chapter. Strip redundant #fragment when
        // navigating to a chapter file that isn't shared by multiple TOC entries.
        if (
          isBookRtlNow &&
          !isMobile &&
          readerSettingsRef.current?.readingMode !== 'scrolled' &&
          displayTarget.includes('#')
        ) {
          const baseHref = displayTarget.split('#')[0];
          const sameFileCount = (toc || []).filter(
            (t) => t?.href && t.href.split('#')[0] === baseHref
          ).length;
          if (sameFileCount <= 1) {
            displayTarget = baseHref;
          }
        }
        const dispPromise = renditionRef.current.display(displayTarget);
        if (
          isBookRtlNow &&
          !isMobile &&
          readerSettingsRef.current?.readingMode !== 'scrolled' &&
          dispPromise &&
          typeof dispPromise.then === 'function'
        ) {
          dispPromise
            .then(() => {
              const resetRtlChapterStart = () => {
                const mgr = renditionRef.current?.manager;
                const c = mgr?.container || viewerRef.current?.querySelector('.epub-container');
                if (!c) return;
                const mgrDir = mgr?.settings?.direction || c.getAttribute('dir');
                if (mgrDir === 'rtl') {
                  const startX =
                    mgr?.settings?.rtlScrollType === 'default'
                      ? Math.max(0, c.scrollWidth - c.clientWidth)
                      : 0;
                  c.scrollLeft = startX;
                } else {
                  c.scrollLeft = Math.max(0, c.scrollWidth - c.clientWidth);
                }
                try {
                  renditionRef.current?.reportLocation?.();
                } catch (_) {}
              };
              resetRtlChapterStart();
              requestAnimationFrame(resetRtlChapterStart);
              setTimeout(resetRtlChapterStart, 80);
            })
            .catch(() => {});
        }
      } catch (e) {
        console.warn('TOC navigation error:', e);
      }
    }
    onClose();
  };

  const isSplitSectionHref = (href) => Boolean(href && /_sec_[a-z]+\.x?html(?:$|[#?])/i.test(href));

  const renderItems = (items, depth = 0) => {
    if (!items || !Array.isArray(items) || items.length === 0) return null;
    return items.map((item, index) => {
      const cleanLabel = item.label
        ? item.label.replace(/[\n\r\t]+/g, ' ').trim()
        : `Chapter ${index + 1}`;
      const hasChildren = Boolean(item.subitems && item.subitems.length > 0);
      const hasSplitChildren = hasChildren && item.subitems.some((sub) => isSplitSectionHref(sub?.href));
      const isNonClickableParent = hasChildren && (!item.href || hasSplitChildren);

      return (
        <React.Fragment key={`${depth}-${index}`}>
          {isNonClickableParent ? (
            <div
              className="toc-item toc-parent-header"
              aria-disabled="true"
              style={{
                paddingInlineStart: `${16 + depth * 16}px`,
                cursor: 'default',
                paddingTop: '10px',
                paddingBottom: '6px',
                fontWeight: 600,
                opacity: 0.72,
                pointerEvents: 'none',
              }}
            >
              {cleanLabel}
            </div>
          ) : (
            <div
              className="toc-item"
              style={{
                paddingInlineStart: `${16 + depth * 16}px`,
                cursor: 'pointer',
                paddingTop: '10px',
                paddingBottom: '10px',
              }}
              onClick={() => handleSelectItem(item)}
            >
              {cleanLabel}
            </div>
          )}
          {hasChildren && renderItems(item.subitems, depth + 1)}
        </React.Fragment>
      );
    });
  };

  return (
    <div className="toc-overlay" onClick={onClose}>
      <div className="toc-panel glass-panel" onClick={(e) => e.stopPropagation()}>
        <div className="toc-header">
          <h3>Table of Contents</h3>
          <button className="close-toc" onClick={onClose}>&times;</button>
        </div>
        <div className="toc-list" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
          {renderItems(toc)}
        </div>
      </div>
    </div>
  );
}
