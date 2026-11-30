(() => {
  const CHAPTER_ID = /^lecture-(?:[1-9]|1[01])$/;
  const EXCLUDED = [
    'nav', 'button', 'input', 'select', 'textarea', 'audio', 'video',
    'script', 'style', 'template', '[hidden]', '[aria-hidden="true"]',
    '[data-highlight-exclude]'
  ].join(',');
  const HIGHLIGHT_NAME = 'study-highlights';
  const MAX_QUOTE_LENGTH = 2000;
  const CONTEXT_LENGTH = 32;
  const supportsPainting = typeof window.Highlight === 'function' && Boolean(window.CSS?.highlights);

  function containingElement(node) {
    return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  }

  function getChapter(element) {
    const chapter = element?.closest('.chapter');
    return chapter && CHAPTER_ID.test(chapter.id) ? chapter : null;
  }

  function indexChapter(chapter) {
    const walker = document.createTreeWalker(chapter, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return node.length && !node.parentElement.closest(EXCLUDED)
          ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    const chunks = [];
    const entries = [];
    let offset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      entries.push({ node, start: offset, end: offset + node.length });
      chunks.push(node.data);
      offset += node.length;
    }
    return { text: chunks.join(''), entries };
  }

  function isInsideClosedAnswer(node, chapter) {
    for (let parent = containingElement(node); parent && parent !== chapter; parent = parent.parentElement) {
      if (parent.matches('details:not([open])')) {
        const summary = parent.querySelector(':scope > summary');
        if (!summary?.contains(node)) return true;
      }
    }
    return false;
  }

  function splitsSurrogate(text, offset) {
    const left = text.charCodeAt(offset - 1);
    const right = text.charCodeAt(offset);
    return left >= 0xD800 && left <= 0xDBFF && right >= 0xDC00 && right <= 0xDFFF;
  }

  function capture(selection = window.getSelection()) {
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
    const selected = selection.getRangeAt(0);
    const startElement = containingElement(selected.startContainer);
    const endElement = containingElement(selected.endContainer);
    const chapter = getChapter(startElement);
    if (!chapter || getChapter(endElement) !== chapter) return null;
    if (startElement.closest(EXCLUDED) || endElement.closest(EXCLUDED)) return null;

    const { text, entries } = indexChapter(chapter);
    let start = null;
    let end = null;
    for (const entry of entries) {
      if (!selected.intersectsNode(entry.node)) continue;
      const first = selected.startContainer === entry.node ? selected.startOffset : 0;
      const last = selected.endContainer === entry.node ? selected.endOffset : entry.node.length;
      if (first >= last) continue;
      if (isInsideClosedAnswer(entry.node, chapter)) {
        if (entry.node.data.slice(first, last).trim()) return null;
        continue;
      }
      if (start === null) start = entry.start + first;
      end = entry.start + last;
    }
    if (start === null || end === null) return null;

    const untrimmed = text.slice(start, end);
    start += untrimmed.length - untrimmed.trimStart().length;
    end -= untrimmed.length - untrimmed.trimEnd().length;
    if (splitsSurrogate(text, start)) start -= 1;
    if (splitsSurrogate(text, end)) end += 1;
    if (end <= start || end - start > MAX_QUOTE_LENGTH) return null;

    let prefixStart = Math.max(0, start - CONTEXT_LENGTH);
    let suffixEnd = Math.min(text.length, end + CONTEXT_LENGTH);
    if (splitsSurrogate(text, prefixStart)) prefixStart += 1;
    if (splitsSurrogate(text, suffixEnd)) suffixEnd -= 1;

    return {
      chapter: chapter.id,
      start_offset: start,
      end_offset: end,
      quote: text.slice(start, end),
      prefix: text.slice(prefixStart, start),
      suffix: text.slice(end, suffixEnd)
    };
  }

  function findOffset(anchor, text) {
    const { start_offset: start, end_offset: end, quote, prefix, suffix } = anchor;
    if (!Number.isInteger(start) || start < 0 || end !== start + quote.length) return null;

    function hasPrefix(at) {
      return at >= prefix.length && text.slice(at - prefix.length, at) === prefix;
    }

    function hasSuffix(at) {
      const afterQuote = at + quote.length;
      return text.slice(afterQuote, afterQuote + suffix.length) === suffix;
    }

    if (text.slice(start, end) === quote && hasPrefix(start) && hasSuffix(start)) return start;

    const first = text.indexOf(quote);
    if (first === -1) return null;
    const second = text.indexOf(quote, first + 1);
    if (second === -1) {
      return (prefix.trim() && hasPrefix(first)) || (suffix.trim() && hasSuffix(first)) ? first : null;
    }

    // An old offset can become a different occurrence after a chapter changes.
    // Only move repeated text when both sides identify a single passage.
    if (!prefix.trim() || !suffix.trim()) return null;
    let candidate = null;
    for (let position = first; position !== -1; position = text.indexOf(quote, position + 1)) {
      if (!hasPrefix(position) || !hasSuffix(position)) continue;
      if (candidate !== null) return null;
      candidate = position;
    }
    return candidate;
  }

  function resolve(row, indices = new Map()) {
    if (!row || !CHAPTER_ID.test(row.chapter) || typeof row.quote !== 'string' || !row.quote.trim()
      || row.quote.length > MAX_QUOTE_LENGTH || typeof row.prefix !== 'string'
      || typeof row.suffix !== 'string' || row.prefix.length > CONTEXT_LENGTH
      || row.suffix.length > CONTEXT_LENGTH) return null;
    const chapter = document.getElementById(row.chapter);
    if (!chapter?.classList.contains('chapter')) return null;
    if (!indices.has(chapter)) indices.set(chapter, indexChapter(chapter));
    const { text, entries } = indices.get(chapter);
    const start = findOffset(row, text);
    if (start === null) return null;

    const end = start + row.quote.length;
    const ranges = [];
    for (const entry of entries) {
      if (entry.end <= start) continue;
      if (entry.start >= end) break;
      const range = new Range();
      range.setStart(entry.node, Math.max(start - entry.start, 0));
      range.setEnd(entry.node, Math.min(end - entry.start, entry.node.length));
      ranges.push(range);
    }
    return ranges.length ? { ranges, element: containingElement(ranges[0].startContainer) } : null;
  }

  function paint(rows) {
    const indices = new Map();
    const results = new Map();
    const highlight = supportsPainting ? new Highlight() : null;
    for (const row of rows) {
      const resolved = resolve(row, indices);
      results.set(row.id, resolved);
      if (highlight && resolved) {
        for (const range of resolved.ranges) highlight.add(range);
      }
    }
    if (highlight) CSS.highlights.set(HIGHLIGHT_NAME, highlight);
    return results;
  }

  function clear() {
    if (supportsPainting) CSS.highlights.delete(HIGHLIGHT_NAME);
  }

  function jump(resolution) {
    if (!resolution?.element?.isConnected) return;
    for (const range of resolution.ranges) {
      for (let parent = containingElement(range.startContainer); parent; parent = parent.parentElement) {
        if (parent.matches('details')) parent.open = true;
      }
    }
    resolution.element.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  window.StudyHighlightAnchors = { capture, resolve, paint, clear, jump, supportsPainting };
})();
