import { highlightConfig } from './highlight-config.js';
import { createSelectionPopup } from './highlight-selection-popup.js';

const anchors = window.StudyHighlightAnchors;
const byId = (suffix) => document.getElementById('highlight-' + suffix);
const toolbar = byId('toolbar');
const dialog = byId('dialog');
const openButton = byId('open');
const addButton = byId('add');
const popupButton = byId('selection-popup');
const popup = createSelectionPopup(popupButton);
const loginButton = byId('login');
const logoutButton = byId('logout');
const retryButton = byId('retry');
const panelRetry = byId('panel-retry');
const list = byId('list');
const notice = byId('notice');
const status = byId('status');
const caption = byId('caption');
const configured = Boolean(highlightConfig.url && highlightConfig.publishableKey);
const canPaint = Boolean(anchors?.supportsPainting);

let store;
let owner = null;
let starting = configured && canPaint;
let selected = null;
let clickSelection = null;
let popupPressed = false;
let rows = [];
let resolutions = new Map();
let loaded = false;
let synchronizing = false;
let pending = false;
let failedOperation = null;
let problem = '';
let generation = 0;
let readSequence = 0;
let noticeTimeout;

function setNotice(message, sticky = false) {
  clearTimeout(noticeTimeout);
  notice.textContent = message;
  if (message && !sticky) {
    noticeTimeout = setTimeout(() => { notice.textContent = ''; }, 3000);
  }
}

function renderControls() {
  const signedIn = Boolean(owner);
  addButton.hidden = !(signedIn && selected);
  addButton.disabled = pending;
  if (!popupPressed) {
    const selection = window.getSelection();
    const available = signedIn && Boolean(selected) && !pending && !document.querySelector('dialog[open]');
    popup.update(selection, available);
  }
  loginButton.hidden = !(configured && canPaint && store && !signedIn);
  loginButton.disabled = starting || pending;
  logoutButton.hidden = !signedIn;
  logoutButton.disabled = pending;
  retryButton.hidden = !failedOperation || !signedIn || dialog.open;
  panelRetry.hidden = !problem || !signedIn;
  retryButton.disabled = pending;
  panelRetry.disabled = pending || synchronizing;
  status.textContent = problem;
  if (!canPaint) {
    caption.textContent = '当前浏览器不支持文字高亮。请用新版浏览器打开讲义。';
  } else if (!configured) {
    caption.textContent = '跨设备同步尚未启用。';
  } else if (starting) {
    caption.textContent = '正在检查登录状态…';
  } else if (!signedIn) {
    caption.textContent = '用 Kyle0401 的 GitHub 账号登录后，可保存并同步个人高亮。';
  } else {
    caption.textContent = loaded
      ? 'Kyle0401 · 已同步 ' + rows.length + ' 条。划选讲义文字后，可添加高亮。'
      : 'Kyle0401 · 正在读取高亮。划选讲义文字后，可添加高亮。';
  }
}

function button(label, className = '') {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.className = className;
  return element;
}

function renderRows() {
  list.replaceChildren();
  if (!owner) return;
  if (loaded && !rows.length) {
    const empty = document.createElement('p');
    empty.textContent = '还没有高亮。划选一个词或一句话试试。';
    list.append(empty);
    return;
  }

  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.chapter)) groups.set(row.chapter, []);
    groups.get(row.chapter).push(row);
  }
  const order = (chapter) => Number(chapter.slice('lecture-'.length));
  for (const [chapter, highlights] of [...groups].sort(([left], [right]) => order(left) - order(right))) {
    const group = document.createElement('section');
    group.className = 'highlight-group';
    const heading = document.createElement('h3');
    const title = document.querySelector('#' + chapter + ' .chapter-head h2')?.textContent;
    heading.textContent = '第 ' + order(chapter) + ' 讲' + (title ? ' · ' + title : '');
    const entries = document.createElement('ul');
    highlights.sort((left, right) => (right.created_at || '').localeCompare(left.created_at || ''));
    for (const row of highlights) {
      const entry = document.createElement('li');
      entry.className = 'highlight-entry';
      const resolution = resolutions.get(row.id);
      const excerpt = row.quote.trim().replace(/\s+/g, ' ');
      const display = excerpt.length > 125 ? excerpt.slice(0, 125) + '…' : excerpt;
      if (resolution) {
        const jump = button(display, 'highlight-excerpt');
        jump.title = '跳回原文';
        jump.addEventListener('click', () => {
          closePanel();
          anchors.jump(resolution);
        });
        entry.append(jump);
      } else {
        const stale = document.createElement('p');
        stale.className = 'highlight-excerpt';
        stale.textContent = display;
        const label = document.createElement('span');
        label.textContent = '原文位置已变化';
        stale.append(label);
        entry.append(stale);
      }

      const remove = button('删除');
      remove.setAttribute('aria-label', '删除高亮 · ' + display);
      remove.addEventListener('click', () => { void write({ type: 'remove', id: row.id }); });
      entry.append(remove);
      entries.append(entry);
    }
    group.append(heading, entries);
    list.append(group);
  }
}

function closePanel() {
  dialog.close();
  openButton.focus();
}

function updateRows(nextRows) {
  const changed = !loaded || rows.length !== nextRows.length
    || rows.some((row, index) => row.id !== nextRows[index].id || row.created_at !== nextRows[index].created_at);
  rows = nextRows;
  loaded = true;
  if (changed) {
    resolutions = anchors.paint(rows);
    renderRows();
  }
}

function changeOwner(nextOwner, error) {
  if (nextOwner?.id !== owner?.id) {
    generation += 1;
    owner = nextOwner;
    selected = null;
    clickSelection = null;
    popupPressed = false;
    pending = false;
    synchronizing = false;
    rows = [];
    loaded = false;
    resolutions.clear();
    anchors.clear();
    failedOperation = null;
    problem = '';
    setNotice('');
    renderRows();
  }
  if (error) problem = error.message;
  starting = false;
  renderControls();
  if (owner) void synchronize();
}

async function synchronize() {
  if (!owner || synchronizing || pending) return;
  const currentGeneration = generation;
  const sequence = ++readSequence;
  synchronizing = true;
  renderControls();
  try {
    const latest = await store.list();
    if (generation !== currentGeneration || readSequence !== sequence) return;
    updateRows(latest);
    if (!failedOperation) problem = '';
  } catch (error) {
    if (generation === currentGeneration && readSequence === sequence && !failedOperation) problem = error.message;
  } finally {
    if (generation === currentGeneration && readSequence === sequence) {
      synchronizing = false;
      renderControls();
    }
  }
}

async function write(operation) {
  if (!owner || pending) return;
  const currentGeneration = generation;
  readSequence += 1;
  synchronizing = false;
  pending = true;
  problem = '';
  failedOperation = null;
  setNotice(operation.type === 'add' ? '正在保存高亮…' : '正在删除高亮…', true);
  renderControls();
  try {
    if (operation.type === 'add') await store.add(operation.row);
    else await store.remove(operation.id);
    if (generation !== currentGeneration) return;

    // Only draw a new highlight after the server accepts the write.
    const confirmed = operation.type === 'add'
      ? [{ ...operation.row, created_at: new Date().toISOString() }, ...rows.filter((row) => row.id !== operation.row.id)]
      : rows.filter((row) => row.id !== operation.id);
    updateRows(confirmed);
    setNotice(operation.type === 'add' ? '高亮已同步' : '高亮已删除');
  } catch (error) {
    if (generation !== currentGeneration) return;
    failedOperation = operation;
    problem = error.message;
    setNotice(problem, true);
  } finally {
    if (generation === currentGeneration) {
      pending = false;
      renderControls();
      if (!failedOperation) void synchronize();
    }
  }
}

function captureSelection() {
  if (!owner || dialog.open) return;
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) selected = anchors.capture(selection);
  renderControls();
}

function retry() {
  if (failedOperation) void write(failedOperation);
  else void synchronize();
}

async function initialize() {
  if (!starting) return;
  try {
    const { createHighlightStore } = await import('./highlight-store.js?v=2');
    store = await createHighlightStore(highlightConfig);
    await store.start(changeOwner);
  } catch (error) {
    changeOwner(null, error);
  }
}

openButton.addEventListener('click', () => {
  setNotice('');
  dialog.showModal();
  renderControls();
  if (owner) void synchronize();
});
byId('close').addEventListener('click', closePanel);
dialog.addEventListener('close', renderControls);
retryButton.addEventListener('click', retry);
panelRetry.addEventListener('click', retry);
loginButton.addEventListener('click', async () => {
  if (pending || !store) return;
  pending = true;
  problem = '';
  renderControls();
  try {
    await store.signIn();
  } catch (error) {
    problem = error.message;
  } finally {
    pending = false;
    renderControls();
  }
});
logoutButton.addEventListener('click', async () => {
  if (pending || !store) return;
  pending = true;
  renderControls();
  try {
    await store.signOut();
    changeOwner(null);
  } catch (error) {
    problem = error.message;
  } finally {
    pending = false;
    renderControls();
  }
});

function submitHighlight(selection) {
  if (pending || !owner || !selection) return;
  selected = null;
  clickSelection = null;
  popupPressed = false;
  popup.hide();
  window.getSelection()?.removeAllRanges();

  const duplicate = rows.find((row) => row.chapter === selection.chapter
    && row.start_offset === selection.start_offset && row.end_offset === selection.end_offset
    && row.quote === selection.quote);
  if (duplicate) {
    setNotice('这段文字已经标记。');
    renderControls();
    return;
  }
  void write({ type: 'add', row: { ...selection, id: crypto.randomUUID() } });
}

document.addEventListener('selectionchange', captureSelection);
document.addEventListener('pointerdown', (event) => {
  if (toolbar.contains(event.target) || dialog.contains(event.target) || popupButton.contains(event.target)) return;
  selected = null;
  clickSelection = null;
  popupPressed = false;
  renderControls();
});
document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]') || event.defaultPrevented || event.isComposing) return;
  if (event.key === 'Escape') {
    selected = null;
    clickSelection = null;
    popupPressed = false;
    renderControls();
    return;
  }
  if (event.code !== 'KeyH' || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.repeat) return;
  if (!owner || pending || event.target.closest?.('input, textarea, select, [contenteditable]')) return;
  const selection = anchors.capture();
  if (!selection) return;
  event.preventDefault();
  submitHighlight(selection);
});

function rememberSelection(event) {
  clickSelection = anchors.capture() || selected;
  if (event.pointerType === 'mouse') event.preventDefault();
}

function releasePopup() {
  if (!popupPressed) return;
  popupPressed = false;
  renderControls();
}

addButton.addEventListener('pointerdown', rememberSelection);
addButton.addEventListener('click', () => {
  submitHighlight(anchors.capture() || clickSelection || selected);
});
popupButton.addEventListener('pointerdown', (event) => {
  popupPressed = true;
  rememberSelection(event);
});
window.addEventListener('pointercancel', releasePopup);
window.addEventListener('pointerup', () => {
  if (popupPressed) window.setTimeout(releasePopup, 0);
});
popupButton.addEventListener('click', () => {
  const selection = anchors.capture() || clickSelection || selected;
  popupPressed = false;
  submitHighlight(selection);
  renderControls();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void synchronize();
});
window.addEventListener('online', () => { void synchronize(); });
setInterval(() => {
  if (!document.hidden) void synchronize();
}, 20_000);

if (typeof dialog.showModal === 'function') {
  toolbar.hidden = false;
  renderControls();
  void initialize();
}
