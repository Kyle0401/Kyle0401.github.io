export function createSelectionPopup(button) {
  const viewport = window.visualViewport;
  const preferBelow = window.matchMedia('(pointer: coarse)');
  const edge = 8;
  const gap = 10;
  let range;
  let backward = false;
  let frame;

  function hide() {
    range = undefined;
    button.hidden = true;
  }

  function reposition() {
    if (!range || !range.startContainer.isConnected || !range.endContainer.isConnected) {
      button.hidden = true;
      return;
    }

    // Fixed coordinates are relative to the layout viewport. On pinch zoom, only
    // the portion covered by the visual viewport is visible on screen.
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? document.documentElement.clientWidth);
    const bottom = top + (viewport?.height ?? document.documentElement.clientHeight);
    const visibleRects = Array.from(range.getClientRects()).filter((rect) =>
      rect.width > 0 && rect.height > 0 &&
      rect.right > left && rect.left < right && rect.bottom > top && rect.top < bottom
    );

    if (!visibleRects.length) {
      button.hidden = true;
      return;
    }

    const anchor = backward ? visibleRects[0] : visibleRects[visibleRects.length - 1];
    let selectionTop = anchor.top;
    let selectionBottom = anchor.bottom;
    for (const rect of visibleRects) {
      selectionTop = Math.min(selectionTop, rect.top);
      selectionBottom = Math.max(selectionBottom, rect.bottom);
    }
    const anchorCenter = (Math.max(anchor.left, left) + Math.min(anchor.right, right)) / 2;

    button.hidden = false;
    const width = button.offsetWidth;
    const height = button.offsetHeight;
    if (width + 2 * edge > right - left || height + 2 * edge > bottom - top) {
      button.hidden = true;
      return;
    }

    const above = selectionTop - height - gap;
    const below = selectionBottom + gap;
    const fitsAbove = above >= top + edge;
    const fitsBelow = below + height <= bottom - edge;
    if (!fitsAbove && !fitsBelow) {
      button.hidden = true;
      return;
    }

    const x = Math.max(left + edge, Math.min(anchorCenter - width / 2, right - edge - width));
    const y = fitsBelow && (preferBelow.matches || !fitsAbove) ? below : above;
    button.style.left = x + 'px';
    button.style.top = y + 'px';
  }

  function scheduleReposition() {
    if (!range || frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      reposition();
    });
  }

  function update(selection = window.getSelection(), available = false) {
    if (!available || !selection || selection.rangeCount !== 1 || selection.isCollapsed) {
      hide();
      return;
    }

    const selectedRange = selection.getRangeAt(0);
    range = selectedRange.cloneRange();
    backward = selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset;
    scheduleReposition();
  }

  window.addEventListener('scroll', scheduleReposition, { capture: true, passive: true });
  window.addEventListener('resize', scheduleReposition);
  viewport?.addEventListener('scroll', scheduleReposition, { passive: true });
  viewport?.addEventListener('resize', scheduleReposition);
  return { update, hide, reposition };
}
