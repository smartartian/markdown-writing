import './style.css';
// KaTeX 的排版样式与字体：只在真的出现公式时浏览器才去取字体文件
import 'katex/dist/katex.min.css';

import { version as APP_VERSION } from '../package.json';
import {
  hostLabel,
  installWindowDrag,
  onBeforeClose,
  onEvent,
  onFileDrop,
  openExternal,
} from './services/platform.js';
import { bootstrapApplication } from './app/bootstrap';
import { hasExternalConflict, isExternalModificationError, syncDirtyState } from './core/dirty-state.js';
import { state } from './core/state';
import { t } from './i18n';
import { createMarkdownAssetResolver } from './markdown/assets.js';
import { createMarkdownRenderer } from './markdown/renderer.js';
import { sanitizeMarkdownHtml } from './markdown/sanitizer.js';
import {
  applyModelSelection,
  createPosition,
  createSelection,
  domSelectionToModel,
  inlinePositionToTextOffset,
  nextHeadStep,
  textOffsetToInlinePosition,
} from './editor-core/selection/index.js';
import { createCompositionController } from './editor-core/composition/index.js';
import {
  AUTO_CLOSERS,
  pairFor,
  shouldDeletePair,
  shouldPair,
  shouldSkipOver,
} from './editor-core/input/auto-pair.js';
import { createBuiltinCommands } from './editor-core/commands/index.js';
import { parsePastedBlocks, shouldPasteAsBlocks } from './editor-core/commands/index.js';
import { decorateMath } from './markdown/math.js';
import { decorateMermaid } from './markdown/mermaid.js';
import { filterCommands } from './ui/command-palette/filter.js';
import { detectStructured } from './editor-core/preview/structured.js';
import { BLOCK_TYPES } from './editor-core/model/types.js';
import {
  continueList,
  exitEmptyListItem,
  indentListLine,
  isListRaw,
  lineAtItemIndex,
  lineOffsetToRawOffset,
  mergeBlockMarkdown,
  outdentListLine,
  renumberOrderedList,
  trimTrailingEmptyListItems,
} from './editor-core/lists.js';
import { parseMarkdown } from './editor-core/parser/block-parser.js';
import { createEditorSession } from './editor-core/session/index.js';
import { serializeDocument } from './editor-core/serializer/markdown-serializer.js';
import { createParserWorkerClient } from './editor-core/worker/index.js';
import {
  createEditorCore,
  createMarkdownSeparatorBlock,
  preserveBlockBoundaryNewlines,
} from './modules/editor';
import { createExportModule } from './modules/export';
import { createFileTreeModule } from './modules/file-tree';
import { createSafetyModule } from './modules/safety';
import { createSettingsModule, matchesShortcut } from './modules/settings';
import { createAppPluginRuntime } from './plugin-runtime';
import { createWorkspaceSaveAdapter, isLegacyWorkspaceSaveError } from './plugin-runtime/workspace-save.js';
import { isBrowserMode, storage } from './services/document-store';
import { historyStore } from './services/history-store';
import { formatSnapshotTime } from './services/history-model';
import { brandHeroHtml, DEFAULT_LOGO_ID, getLogoUrl } from './ui/brand';
import { autoResizeTextarea, debounce, escapeHtml, qs } from './ui/dom';
import { renderSearchResultsHtml, renderSearchSummary } from './ui/search-view.js';
import { findTextMatches, isValidRegex, replaceAllText, replacementText, replaceTextRange } from './ui/editor/find-replace';
import { renderIcons as lucideIcons } from './ui/icons';
import { createSplitter } from './ui/splitter';
import {
  buildOutlineTree,
  headingsFromDocument,
  headingsFromMarkdown,
  renderOutlineTree,
} from './ui/outline';
import { expandDocumentParents } from './ui/paths.js';
import {
  getEditableTextOffset,
  getRenderedTextLength,
  htmlToMarkdown,
  isLayoutWhitespaceNode,
} from './ui/wysiwyg.js';

const {
  selectDocumentDir: NativeSelectDocumentDir,
  listDocuments: NativeListDocuments,
  listDocumentTree: NativeListDocumentTree,
  readDocument: NativeReadDocument,
  openRecentDocument: OpenRecentDocument,
  readImageAsset: NativeReadImageAsset,
  writeDocument: NativeWriteDocument,
  writeDocumentIfUnchanged: NativeWriteDocumentIfUnchanged,
  writeImageAsset: NativeWriteImageAsset,
  deleteDocument: NativeDeleteDocument,
  listRecycleBin: NativeListRecycleBin,
  restoreRecycleItem: NativeRestoreRecycleItem,
  purgeRecycleItem: NativePurgeRecycleItem,
  renameDocument: RenameDocument,
  revealDocument: RevealDocument,
  openDocumentFile: OpenDocumentFile,
  acceptDroppedDocument: AcceptDroppedDocument,
  saveDocumentAs: NativeSaveDocumentAs,
  saveExportFile: SaveExportFile,
  addRecentFile: AddRecentFile,
  listRecentFiles: ListRecentFiles,
  removeRecentFile: RemoveRecentFile,
  searchDocuments: SearchDocuments,
  getAppState: GetAppState,
  getAppVersion: GetAppVersion,
  saveAppSetting: SaveAppSetting,
  loadAppSettings: LoadAppSettings,
  saveRecoveryState: SaveRecoveryState,
  loadRecoveryState: LoadRecoveryState,
  clearRecoveryState: ClearRecoveryState,
  setPendingChanges: SetPendingChanges,
  confirmClose: ConfirmClose,
} = storage;

const SaveDocumentAs = (content, avoidPath = '') => NativeSaveDocumentAs(content, avoidPath);

let pluginRuntime = null;

function pluginServiceProxy(serviceName, method, fallback) {
  return (...args) => {
    if (pluginRuntime) return pluginRuntime.invokeService(serviceName, method, fallback, ...args);
    return fallback(...args);
  };
}

const SelectDocumentDir = pluginServiceProxy('workspace', 'selectDirectory', NativeSelectDocumentDir);
const ListDocuments = pluginServiceProxy('workspace', 'listDocuments', NativeListDocuments);
const ListDocumentTree = pluginServiceProxy('workspace', 'listDocumentTree', NativeListDocumentTree);
const ReadDocument = pluginServiceProxy('workspace', 'readDocument', NativeReadDocument);
const WriteDocument = pluginServiceProxy('workspace', 'writeDocument', NativeWriteDocument);
const WriteDocumentIfUnchanged = createWorkspaceSaveAdapter({
  getService: () => pluginRuntime?.getService('workspace'),
  nativeWriteDocument: NativeWriteDocument,
  nativeWriteDocumentIfUnchanged: NativeWriteDocumentIfUnchanged,
});
const WriteImageAsset = pluginServiceProxy('workspace', 'writeImageAsset', NativeWriteImageAsset);
const DeleteDocument = pluginServiceProxy('documentStore', 'deleteDocument', NativeDeleteDocument);
const ListRecycleBin = pluginServiceProxy('documentStore', 'listRecycleBin', NativeListRecycleBin);
const RestoreRecycleItem = pluginServiceProxy('documentStore', 'restoreRecycleItem', NativeRestoreRecycleItem);
const PurgeRecycleItem = pluginServiceProxy('documentStore', 'purgeRecycleItem', NativePurgeRecycleItem);

const APP_REPO = 'smartartian/Markdown-writing';

// Tauri 版走内置 updater（读 GitHub Releases 的 latest.json，校验签名后原地升级）；
// Wails/浏览器版仍然只比对 GitHub API 的 tag，把用户送到发布页手动下载。
async function checkForUpdate() {
  if (storage.name === 'tauri' && typeof storage.updateCheck === 'function') {
    try {
      const info = await storage.updateCheck();
      return {
        latest: info.latest,
        current: info.currentVersion,
        hasUpdate: Boolean(info.available),
        notes: info.notes,
        native: true,
      };
    } catch (error) {
      const message = String((error && (error.message || error)) || '');
      // 仓库还没有发布过带 latest.json 的版本时，updater 会因取不到清单而报错，
      // 这种情况按“尚无发布版本”处理，别让用户以为网络坏了。
      if (/404|not[ _-]?found|could not fetch/i.test(message)) {
        return { latest: null, current: APP_VERSION, hasUpdate: false, noRelease: true };
      }
      return { error: '无法获取更新信息' };
    }
  }
  try {
    const resp = await fetch(`https://api.github.com/repos/${APP_REPO}/releases/latest`);
    if (resp.status === 404) {
      return {
        latest: null,
        current: APP_VERSION,
        hasUpdate: false,
        noRelease: true,
      };
    }
    if (!resp.ok) return { error: '无法获取更新信息' };
    const data = await resp.json();
    const latest = data.tag_name.replace(/^v/, '');
    const current = APP_VERSION;
    const hasUpdate = compareVersions(latest, current) > 0;
    return { latest, current, hasUpdate, url: data.html_url, notes: data.body };
  } catch (e) {
    return { error: '网络请求失败' };
  }
}

function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = pa[i] || 0, nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

// ============================================================
// 状态持久化
// ============================================================
async function saveAppState() {
  try {
    const data = {
      lastView: state.view,
      docDir: state.docDir,
      sidebarWidth: Math.round(state.sidebarWidth),
      // 写作视图开关跟窗口走：下次打开还是上次的专注/打字机/只读
      viewModes: { ...(state.viewModes || {}) },
    };
    if (state.currentDoc) {
      if (state.currentDoc.id) data.lastDocId = state.currentDoc.id;
      if (state.currentDoc.path) data.lastDocPath = state.currentDoc.path;
      data.lastDocName = state.currentDoc.name;
    }
    try {
      await SaveAppSetting('lastState', JSON.stringify(data));
    } catch (e) {
      try { localStorage.setItem('primemark_lastState', JSON.stringify(data)); } catch (e) {}
    }
  } catch (e) { /* ignore save errors in dev mode */ }
}

  // 恢复侧栏宽度，越界值一律忽略并退回默认宽度
  function restorePanelWidths(data) {
    const sidebar = Number(data?.sidebarWidth);
    if (Number.isFinite(sidebar) && sidebar >= 180 && sidebar <= 480) {
      state.sidebarWidth = Math.round(sidebar);
    }
  }

async function restoreAppState() {
  let raw = null;
  try {
    const settings = await LoadAppSettings();
    if (settings && settings.lastState) raw = settings.lastState;
  } catch (e) {}
  if (!raw) {
    try { raw = localStorage.getItem('primemark_lastState') || localStorage.getItem('md_editor_lastState'); } catch (e) {}
  }
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    return data;
  } catch (e) { return null; }
}

// ============================================================
// DOM 引用
// ============================================================
let $app;

// ============================================================
// 工具
// ============================================================
const CJK_CHAR_PATTERN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;
const LATIN_WORD_PATTERN = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
const PUNCTUATION_PATTERN = /\p{P}/gu;

function computeStats(text) {
  const source = String(text || '');
  const cjk = (source.match(CJK_CHAR_PATTERN) || []).length;
  const latinWords = (source.match(LATIN_WORD_PATTERN) || []).length;
  return {
    // 词数：中日韩字符数 + 英文单词数
    words: cjk + latinWords,
    characters: source.length,
    charactersNoSpaces: source.replace(/\s+/g, '').length,
    cjk,
    charactersNoPunctuation: source.replace(PUNCTUATION_PATTERN, '').length,
    lines: source.split('\n').length,
  };
}

function formatStatNumber(value) {
  return Number(value || 0).toLocaleString('en-US');
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split(' ');
  if (parts.length === 2) {
    const d = parts[0].split('-');
    const t = parts[1].split(':');
    return `${d[1]}月${d[2]}日`;
  }
  return dateStr;
}

function fileNameWithoutExt(name) {
  return name.replace(/\.md$/i, '');
}

const sanitizeHtml = sanitizeMarkdownHtml;
const markdownRenderer = createMarkdownRenderer({ sanitize: sanitizeHtml });
const markdownAssetResolver = createMarkdownAssetResolver({
  getContext: () => {
    const documentPath = state.currentDoc?.path;
    if (storage.name === 'browser' || typeof NativeReadImageAsset !== 'function' || !documentPath) {
      return null;
    }
    return {
      documentPath,
      imageDir: getSetting('files.imageDir', 'assets'),
    };
  },
  resolveAsset: ({ documentPath, imageDir, source }) =>
    NativeReadImageAsset(documentPath, imageDir, source),
  getRoot: () => $app || document.body,
});

// ============================================================
// 块级编辑器（Typora 风格）
// 光标停留在块上显示 Markdown 源码，移开显示渲染后的富文本
// ============================================================

let activeBlockIndex = 0;
const {
  parseMarkdownBlocks,
  getBlockClassName,
  renderBlockHtml,
  buildBlockEditorHtml,
  collectBlocksMarkdown,
  getLastParseResult,
  resetParseResult,
} = createEditorCore({
  marked: markdownRenderer.marked,
  renderMarkdown: markdownRenderer.render,
  escapeHtml,
  getActiveBlockIndex: () => activeBlockIndex,
  setActiveBlockIndex: index => { activeBlockIndex = index; },
});

const compositionController = createCompositionController({
  onCommit: result => {
    state.lastCompositionTransaction = result;
  },
});

const editorCommands = createBuiltinCommands();
const parserWorker = createParserWorkerClient();

async function scheduleEditorShadowComparison(markdown) {
  if (!import.meta.env.DEV) return;
  try {
    const { scheduleShadowComparison } = await import('./dev-tools/markdown-shadow/markdown-shadow.js');
    scheduleShadowComparison(markdown);
  } catch (error) {
    console.warn('Editor shadow comparison unavailable:', error);
  }
}

// 重新渲染块编辑器（保留当前激活块的位置）
function refreshBlockEditor() {
  const container = qs('#block-editor');
  if (!container) return;
  const md = collectBlocksMarkdown();
  activeBlockIndex = Math.max(0, activeBlockIndex);
  container.innerHTML = buildBlockEditorHtml(md);
  hookBlockEvents();
  // 聚焦激活块
  const activeEl = container.querySelector('.block.active .block-rendered');
  if (activeEl && activeEl.contentEditable === 'true') {
    activeEl.focus();
    // 光标放到末尾
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(activeEl);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

// 激活指定块
function activateBlock(index) {
  const container = qs('#block-editor');
  if (!container) return;
  // 只读模式：块不进入编辑态，连 active 都不加，避免键盘一按又改到模型
  if (isReadOnlyMode()) return;
  const blocks = container.querySelectorAll('.block');
  if (index < 0) index = 0;
  if (index >= blocks.length) index = blocks.length - 1;

  // 先同步当前激活块的 Markdown
  const prevActive = container.querySelector('.block.active');
  if (prevActive) {
    prevActive.classList.remove('active');
    const prevSource = prevActive.querySelector('.block-source');
    if (prevSource) {
      prevSource.contentEditable = 'false';
      // 重新渲染上一块的 HTML
      const raw = (prevSource.textContent || '').replace(/\u200B/g, '').trim();
      prevActive.__raw = raw;
      const rendered = renderBlockHtml(parseSingleBlock(raw, prevActive));
      const renderedEl = prevActive.querySelector('.block-rendered');
      if (renderedEl) {
        renderedEl.innerHTML = rendered;
        renderedEl.contentEditable = 'false';
      }
    }
  }

  activeBlockIndex = index;
  const nextBlock = blocks[index];
  if (nextBlock) {
    nextBlock.classList.add('active');
    const rendered = nextBlock.querySelector('.block-rendered');
    if (rendered) {
      rendered.contentEditable = 'true';
      collapseCodeHighlight(rendered);
      rendered.focus();
      // 光标放到末尾
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(rendered);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }
}

function parseSingleBlock(raw, blockEl) {
  const parsed = parseMarkdownBlocks(raw || '')[0];
  return { ...parsed, raw: raw || '' };
}

/**
 * 代码块从阅读态切到编辑态时，把高亮 span 折回纯文本。
 * <span class="tok-*"> 会把光标落点、输入字符切碎，编辑态必须只有一个文本节点；
 * 离开编辑态后由 activateBlock / renderBlockFromSource 重新渲染，颜色会自己回来。
 */
function collapseCodeHighlight(rendered) {
  if (!rendered) return;
  rendered.querySelectorAll('pre.md-code > code').forEach(code => {
    if (code.firstElementChild) code.textContent = code.textContent;
  });
}

// 创建新块（在指定索引后）
function insertBlockAfter(index, raw = '') {
  const container = qs('#block-editor');
  if (!container) return;
  const blockEls = container.querySelectorAll('.block');
  const newEl = document.createElement('div');
  newEl.className = 'block block-paragraph';
  newEl.dataset.blockType = 'paragraph';
  newEl.innerHTML = `
    <div class="block-source" contenteditable="false" hidden>${escapeHtml(raw) || '&#8203;'}</div>
    <div class="block-rendered" contenteditable="true" spellcheck="true"><p><br></p></div>
  `;

  if (index + 1 < blockEls.length) {
    container.insertBefore(newEl, blockEls[index + 1]);
  } else {
    container.appendChild(newEl);
  }

  // 更新所有 data-block-index
  container.querySelectorAll('.block').forEach((el, i) => {
    el.dataset.blockIndex = i;
  });

  hookBlockEvents();
  return index + 1;
}

// 删除块
function removeBlock(index) {
  const container = qs('#block-editor');
  if (!container) return;
  const blockEls = container.querySelectorAll('.block');
  if (blockEls.length <= 1) return; // 至少保留一个块
  if (index >= blockEls.length) index = blockEls.length - 1;
  blockEls[index].remove();

  // 更新索引
  container.querySelectorAll('.block').forEach((el, i) => {
    el.dataset.blockIndex = i;
  });

  hookBlockEvents();
  return Math.min(index, container.querySelectorAll('.block').length - 1);
}

// 块事件绑定
function hookBlockEvents() {
  const container = qs('#block-editor');
  if (!container) return;

  // 点击块 → 激活
  container.querySelectorAll('.block').forEach(el => {
    el.removeEventListener('click', onBlockClick);
    el.addEventListener('click', onBlockClick);

    const source = el.querySelector('.block-source');
    if (source) {
      source.removeEventListener('input', onBlockInput);
      source.addEventListener('input', onBlockInput);
      source.removeEventListener('beforeinput', onBlockBeforeInput);
      source.addEventListener('beforeinput', onBlockBeforeInput);
      source.removeEventListener('keydown', onBlockKeydown);
      source.addEventListener('keydown', onBlockKeydown);
      source.removeEventListener('compositionstart', onBlockCompositionStart);
      source.addEventListener('compositionstart', onBlockCompositionStart);
      source.removeEventListener('compositionupdate', onBlockCompositionUpdate);
      source.addEventListener('compositionupdate', onBlockCompositionUpdate);
      source.removeEventListener('compositionend', onBlockCompositionEnd);
      source.addEventListener('compositionend', onBlockCompositionEnd);
      source.removeEventListener('blur', onBlockCompositionCancel);
      source.addEventListener('blur', onBlockCompositionCancel);
      source.removeEventListener('dragover', onBlockDragOver);
      source.addEventListener('dragover', onBlockDragOver);
      source.removeEventListener('drop', onBlockDrop);
      source.addEventListener('drop', onBlockDrop);
      source.removeEventListener('paste', onBlockPaste);
      source.addEventListener('paste', onBlockPaste);
    }

    const rendered = el.querySelector('.block-rendered');
    if (rendered) {
      rendered.removeEventListener('input', onRenderedBlockInput);
      rendered.addEventListener('input', onRenderedBlockInput);
      rendered.removeEventListener('keydown', onRenderedBlockKeydown);
      rendered.addEventListener('keydown', onRenderedBlockKeydown);
      rendered.removeEventListener('pointerdown', onRenderedBlockPointerDown);
      rendered.addEventListener('pointerdown', onRenderedBlockPointerDown);
      rendered.removeEventListener('paste', onRenderedBlockPaste);
      rendered.addEventListener('paste', onRenderedBlockPaste);
      rendered.removeEventListener('drop', onRenderedBlockDrop);
      rendered.addEventListener('drop', onRenderedBlockDrop);
      rendered.removeEventListener('blur', onRenderedBlockBlur);
      rendered.addEventListener('blur', onRenderedBlockBlur);
      rendered.removeEventListener('compositionend', onRenderedCompositionEnd);
      rendered.addEventListener('compositionend', onRenderedCompositionEnd);
      rendered.removeEventListener('beforeinput', onRenderedBlockBeforeInput);
      rendered.addEventListener('beforeinput', onRenderedBlockBeforeInput);
    }
  });

  // 点击空白区域 → 激活最后一个块
  container.removeEventListener('click', onContainerClick);
  container.addEventListener('click', onContainerClick);
  container.removeEventListener('copy', onEditorCopy);
  container.addEventListener('copy', onEditorCopy);
  container.removeEventListener('cut', onEditorCut);
  container.addEventListener('cut', onEditorCut);
}

/* ============================================================
   跨块复制
   只有激活块是 contenteditable，浏览器默认会按「渲染后的 HTML」复制，
   跨块选中时粘出去是带样式的碎片。这里把选区按块切开：
   整块包含的直接用块源码（`.block-source` 里就是该块的 Markdown），
   首尾被切开的块取被选中那一段，最后按空行拼成一个 Markdown 片段。
   ============================================================ */

function blockOfNode(node) {
  const el = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  return el?.closest?.('.block') || null;
}

/** 选中一个块的整段渲染文本（Cmd+A 的第一档）。 */
function selectRenderedText(rendered) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(rendered);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** 当前选区是不是刚好盖住了这一块的整段文本。 */
function selectionCoversBlock(rendered) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  if (!rendered.contains(range.startContainer) || !rendered.contains(range.endContainer)) return false;
  const start = getEditableTextOffset(rendered, range.startContainer, range.startOffset);
  const end = getEditableTextOffset(rendered, range.endContainer, range.endOffset);
  return start === 0 && end >= getRenderedTextLength(rendered);
}

/** 选中整篇：借跨块扩选那套「临时摘掉 contenteditable」的办法绕过编辑根。 */
function selectWholeDocument() {
  const container = qs('#block-editor');
  const blocks = [...(container?.querySelectorAll('.block') || [])];
  if (!blocks.length) return false;
  const first = blocks[0].querySelector('.block-rendered');
  const last = blocks[blocks.length - 1].querySelector('.block-rendered');
  if (!first || !last) return false;
  const total = getRenderedTextLength(last);
  const anchorDom = renderedPointAt(first, 0);
  const headDom = renderedPointAt(last, total);
  if (!anchorDom || !headDom) return false;
  suspendEditingForRange();
  if (blockRangeSession) {
    blockRangeSession.anchorModel = { index: 0, offset: 0 };
    blockRangeSession.headModel = { index: blocks.length - 1, offset: total };
  }
  window.getSelection().setBaseAndExtent(anchorDom.node, anchorDom.offset, headDom.node, headDom.offset);
  return true;
}

/** 选区跨了几块：返回块区间和原始 DOM range，单块/无选区返回 null。 */
function selectionBlockSpan() {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const startBlock = blockOfNode(range.startContainer);
  const endBlock = blockOfNode(range.endContainer);
  // 单块内的操作交给浏览器，行内格式和富文本粘贴都靠原生
  if (!startBlock || !endBlock || startBlock === endBlock) return null;
  const blocks = [...(qs('#block-editor')?.querySelectorAll('.block') || [])];
  const from = blocks.indexOf(startBlock);
  const to = blocks.indexOf(endBlock);
  if (from < 0 || to < 0 || to < from) return null;
  return { range, blocks, from, to, startBlock, endBlock };
}

/* ============================================================
   键盘跨块扩选
   每个块是各自独立的 contenteditable，原生 Shift+↑/↓ 走到块边界就停，
   选区伸不出这个可编辑根。这里不抢按键：先让浏览器自己走一步，它一步都没
   走成（说明已经顶着块边界）时，才把 head 挪到相邻块。
   目标位置由 editor-core 的 nextHeadStep 算，落地只用 Selection.extend。
   ============================================================ */

/** rendered 里第 offset 个可见字符的 DOM 落点；零宽字符和排版空白都不算字符。 */
function renderedPointAt(root, offset) {
  if (!root) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, Number(offset) || 0);
  let fallback = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (isLayoutWhitespaceNode(node)) continue;
    const text = node.textContent || '';
    for (let index = 0; index < text.length; index += 1) {
      if (text.charAt(index) === '\u200B') continue;
      if (remaining === 0) return { node, offset: index };
      remaining -= 1;
    }
    fallback = { node, offset: text.length };
    if (remaining === 0) return fallback;
  }
  return fallback;
}

function blockRenderedPoint(blockEl, node, nodeOffset) {
  const rendered = blockEl?.querySelector('.block-rendered');
  if (!rendered) return null;
  return {
    rendered,
    offset: getEditableTextOffset(rendered, node, nodeOffset),
  };
}

/** 跨块扩选的临时状态：为了让选区能跨出编辑根，当前块会临时退出可编辑。 */
let blockRangeSession = null;

function suspendEditingForRange() {
  if (blockRangeSession) return;
  const active = qs('#block-editor .block.active .block-rendered[contenteditable="true"]');
  if (!active) return;
  blockRangeSession = { el: active, anchorModel: null, headModel: null };
  // 只摘属性，不动内容、不重渲染：WKWebView 只要选区里有一个编辑根，
  // 跨块 Range 就会被夹回插入点（实测 type=Caret/text=0）。
  active.setAttribute('contenteditable', 'false');
}

/** 退出跨块扩选：块恢复可编辑；caret=true 时插入点落到选区的 head 上（和原生一致）。 */
function endBlockRangeSelect({ caret = false } = {}) {
  const session = blockRangeSession;
  if (!session) return;
  blockRangeSession = null;
  const { el, headModel } = session;
  if (el?.isConnected) el.setAttribute('contenteditable', 'true');
  if (!caret) return;

  const container = qs('#block-editor');
  const blocks = [...(container?.querySelectorAll('.block') || [])];
  const headBlock = headModel ? blocks[headModel.index] : null;
  const rendered = headBlock?.querySelector('.block-rendered');
  if (rendered && headBlock !== el) {
    const index = Number(headBlock.dataset.blockIndex);
    if (Number.isInteger(index)) activateBlock(index);
  }
  const target = headBlock?.querySelector('.block-rendered') || (el?.isConnected ? el : null);
  if (!target) return;
  if (target.getAttribute('contenteditable') !== 'true') target.setAttribute('contenteditable', 'true');
  target.focus({ preventScroll: true });
  const offset = headModel?.offset ?? 0;
  setContentEditableSelection(target, offset, offset);
}

/** 把选区 head 往相邻块挪一步；按键由我们接管，返回 true 表示已处理。 */
function nudgeCrossBlockSelection(direction) {
  const container = qs('#block-editor');
  const selection = window.getSelection();
  if (!container || !selection?.rangeCount) return false;
  const blocks = [...container.querySelectorAll('.block')];
  if (blocks.length < 2) return false;

  // 第一次按：从当前选区取 anchor/head；之后都以会话里记的为准，
  // 免得重渲染把 DOM 选区挪走时扩选跟着乱跳。
  let anchor = blockRangeSession?.anchorModel || null;
  let head = blockRangeSession?.headModel || null;
  if (!head) {
    const headBlock = blockOfNode(selection.focusNode);
    const headIndex = blocks.indexOf(headBlock);
    const headPoint = headIndex >= 0
      ? blockRenderedPoint(headBlock, selection.focusNode, selection.focusOffset)
      : null;
    if (!headPoint) return false;
    const anchorBlock = blockOfNode(selection.anchorNode);
    const anchorIndex = blocks.indexOf(anchorBlock);
    const anchorPoint = anchorIndex >= 0
      ? blockRenderedPoint(anchorBlock, selection.anchorNode, selection.anchorOffset)
      : null;
    head = { index: headIndex, offset: headPoint.offset };
    anchor = anchorPoint ? { index: anchorIndex, offset: anchorPoint.offset } : head;
  }

  const lengths = blocks.map(block => getRenderedTextLength(block.querySelector('.block-rendered')));
  const step = nextHeadStep({ lengths, head, anchor, direction });
  // 到头了就吃掉按键：留着让浏览器走，插入点会在块里乱跳
  if (!step) return true;

  const anchorDom = renderedPointAt(blocks[anchor.index].querySelector('.block-rendered'), anchor.offset);
  const headDom = renderedPointAt(blocks[step.index].querySelector('.block-rendered'), step.offset);
  if (!anchorDom || !headDom) return false;

  suspendEditingForRange();
  if (blockRangeSession) {
    blockRangeSession.anchorModel = anchor;
    blockRangeSession.headModel = step;
  }

  const live = window.getSelection();
  live.setBaseAndExtent(anchorDom.node, anchorDom.offset, headDom.node, headDom.offset);
  blocks[step.index].scrollIntoView({ block: 'nearest' });
  return true;
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn']);

// Shift+↑/↓ 在文档层接管：跨块选区期间焦点已不在块里，块自己的 keydown 收不到。
document.addEventListener('keydown', event => {
  if (event.isComposing || state.sourceMode) return;
  const isArrow = event.key === 'ArrowDown' || event.key === 'ArrowUp';
  const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
  if (plain && event.shiftKey && isArrow) {
    const inBlock = event.target?.closest?.('.block-rendered');
    if (!blockRangeSession && !inBlock) return;
    if (isReadOnlyMode()) return;
    if (nudgeCrossBlockSelection(event.key === 'ArrowDown' ? 1 : -1)) event.preventDefault();
    return;
  }
  // 只剩修饰键的 keydown（单独按下的 Shift）不能算「换个动作」，否则会话一按就散
  const modifierOnly = MODIFIER_KEYS.has(event.key);
  // Cmd+C / Cmd+F 这类要拿当前选区干活的快捷键也不能把选区收掉
  if (blockRangeSession && !modifierOnly && !event.metaKey && !event.ctrlKey) {
    endBlockRangeSelect({ caret: true });
  }
}, true);

document.addEventListener('mousedown', () => {
  if (blockRangeSession) endBlockRangeSelect();
}, true);

// 跨块扩选期间当前块退出了可编辑，焦点不在块里，容器上的 copy 监听收不到，
// 原生复制又只能拿到单个根里的那段文字。这里在文档层补一次。
document.addEventListener('copy', event => {
  if (!blockRangeSession || event.defaultPrevented || !event.clipboardData) return;
  const span = selectionBlockSpan();
  if (!span) return;
  const markdown = collectSelectionMarkdown(span);
  if (!markdown) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', markdown);
}, true);

document.addEventListener('cut', event => {
  if (!blockRangeSession || event.defaultPrevented || !event.clipboardData) return;
  const span = selectionBlockSpan();
  if (!span) return;
  const markdown = collectSelectionMarkdown(span);
  if (!markdown) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', markdown);
  endBlockRangeSelect();
  void deleteAcrossBlocks();
}, true);

// 选区跨块时粘贴：块自己的 beforeinput 收不到（跨块扩选期间当前块退出了可编辑），
// 原生粘贴只能落进一个可编辑根，整段文字会被塞回一块、`##` 变字面量。这里在文档层接管。
document.addEventListener('paste', event => {
  if (event.defaultPrevented || !event.clipboardData) return;
  if (state.sourceMode || isReadOnlyMode()) return;
  if (!selectionBlockSpan()) return;
  const text = event.clipboardData.getData('text/plain');
  if (text == null) return;
  event.preventDefault();
  void pasteOverBlockSpan(text);
}, true);

/** 代码块和表格切一半就不是合法 Markdown 了，边界落在里面时整块丢。 */
function isAtomicBlock(element) {
  return element?.dataset.blockType === 'code' || element?.dataset.blockType === 'table';
}

/** 把选区按块拼成 Markdown：整块用块源码，首尾被切开的取选中片段。 */
function collectSelectionMarkdown(span) {
  const { range, blocks, from, to } = span;
  const parts = [];
  for (let index = from; index <= to; index += 1) {
    const block = blocks[index];
    const rendered = block.querySelector('.block-rendered');
    const source = block.querySelector('.block-source');
    if (!rendered) continue;
    const raw = (source?.textContent || '').replace(/\u200B/g, '').trim();

    if (index > from && index < to) {
      if (raw) parts.push(raw);
      continue;
    }

    const partial = document.createRange();
    if (index === from) {
      partial.setStart(range.startContainer, range.startOffset);
      partial.setEnd(rendered, rendered.childNodes.length);
    } else {
      partial.setStart(rendered, 0);
      partial.setEnd(range.endContainer, range.endOffset);
    }
    const text = partial.toString().replace(/\u200B/g, '').trim();
    if (!text) continue;
    // 整块都被选中时用源码，保住 **加粗**、列表符号这些标记
    const coversWholeBlock = text === rendered.textContent.replace(/\u200B/g, '').trim();
    parts.push(coversWholeBlock && raw ? raw : text);
  }
  return parts.join('\n\n');
}

function onEditorCopy(event) {
  if (!event.clipboardData) return;
  const span = selectionBlockSpan();
  if (!span) return;
  const markdown = collectSelectionMarkdown(span);
  if (!markdown) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', markdown);
}

function onEditorCut(event) {
  if (!event.clipboardData) return;
  const span = selectionBlockSpan();
  if (!span) return;
  const markdown = collectSelectionMarkdown(span);
  if (!markdown) return;
  // 先占住剪贴板，再改模型：cut 默认行为只会删掉当前可编辑块里那一段
  event.preventDefault();
  event.clipboardData.setData('text/plain', markdown);
  void deleteAcrossBlocks();
}

/**
 * 跨块删除：首块留选区之前的部分，尾块留选区之后的部分，中间整块删掉，
 * 全部塞进一个事务（撤销一步就回来了）。
 */
/** 选区起点之前那段可见文字的长度：剪切后光标要落在这里，而不是块首。 */
function renderedPrefixLength(rendered, range) {
  if (!rendered || !range) return 0;
  try {
    const probe = document.createRange();
    probe.setStart(rendered, 0);
    probe.setEnd(range.startContainer, range.startOffset);
    return probe.toString().replace(/\u200B/g, '').length;
  } catch {
    return 0;
  }
}

async function deleteAcrossBlocks() {
  const span = selectionBlockSpan();
  if (!span) return false;
  const session = state.editorSession;
  if (!session?.document) return false;
  const { range, blocks, from, to, startBlock, endBlock } = span;

  const startId = startBlock.dataset.blockId;
  const endId = endBlock.dataset.blockId;
  const startRendered = startBlock.querySelector('.block-rendered');
  const endRendered = endBlock.querySelector('.block-rendered');
  if (!startId || !endId || !startRendered || !endRendered) return false;

  const prefix = isAtomicBlock(startBlock)
    ? ''
    : await blockFragmentMarkdown(startRendered, 'start', { node: range.startContainer, offset: range.startOffset });
  const suffix = isAtomicBlock(endBlock)
    ? ''
    : await blockFragmentMarkdown(endRendered, { node: range.endContainer, offset: range.endOffset }, 'end');

  const keepFirst = Boolean(prefix.trim());
  const keepLast = Boolean(suffix.trim());

  const transaction = session.createTransaction({ source: 'delete' });
  if (keepFirst) transaction.replace(startId, prefix);
  if (keepLast) transaction.replace(endId, suffix);

  // 至少留一块承接光标：整段都被选中时，首块清空留下
  const keepsAtLeastOne = keepFirst || keepLast;
  if (!keepsAtLeastOne) transaction.replace(startId, '');
  for (let index = from; index <= to; index += 1) {
    const id = blocks[index].dataset.blockId;
    if (keepFirst && id === startId) continue;
    if (keepLast && id === endId) continue;
    if (!keepsAtLeastOne && id === startId) continue;
    transaction.remove(id);
  }

  const result = session.apply(transaction);
  state.currentContent = serializeDocument(result.document);
  // 光标落点：留着前缀就回首块，只剩后缀就落到尾块
  const caretBlockId = keepFirst || !keepLast ? startId : endId;
  // 光标落在剪切点（前缀末尾）而不是块首，接着打字才对
  const caretOffset = keepFirst ? renderedPrefixLength(startRendered, range) : 0;
  state.selection = createSelection(
    createPosition(caretBlockId, caretOffset),
    createPosition(caretBlockId, caretOffset),
  );
  session.selection = state.selection;
  syncIncrementalBlocks(result.changedBlockIds);
  updateWordCount();
  updateTitleDirty();
  scheduleAutoSave();

  // activateBlock 会把光标放到块尾：前缀块尾 = 删掉那段的起点；
  // 只剩后缀时尾块整块还在，光标放到块首更贴近直觉。
  const target = qs(`#block-editor [data-block-id="${caretBlockId}"]`);
  const index = target ? Number(target.dataset.blockIndex) : -1;
  if (Number.isInteger(index) && index >= 0) {
    activateBlock(index);
    if (!keepFirst && keepLast) {
      const rendered = target.querySelector('.block-rendered');
      if (rendered) {
        const range = document.createRange();
        range.setStart(rendered, 0);
        range.collapse(true);
        const domSelection = window.getSelection();
        domSelection.removeAllRanges();
        domSelection.addRange(range);
      }
    }
  }
  return true;
}

/**
 * 跨块选区上粘贴。
 *
 * 选区跨了好几块时，块自己的 beforeinput 收不到（跨块扩选期间当前块已退出可编辑），
 * 原生粘贴又只能落进一个可编辑根，结果是整段文字被塞回某一块、`##` 这些标记变字面量。
 * 这里按选区合成「首块前缀 + 粘贴文本 + 尾块后缀」，整篇重新解析成块，一个事务落地。
 */
async function pasteOverBlockSpan(text) {
  const span = selectionBlockSpan();
  if (!span) return false;
  const session = state.editorSession;
  if (!session?.document) return false;
  const { range, blocks, from, to, startBlock, endBlock } = span;
  const startId = startBlock.dataset.blockId;
  const endId = endBlock.dataset.blockId;
  const startRendered = startBlock.querySelector('.block-rendered');
  const endRendered = endBlock.querySelector('.block-rendered');
  if (!startId || !endId || !startRendered || !endRendered) return false;
  const index = session.document.getBlockIndex(startId);
  if (index < 0) return false;

  const prefix = isAtomicBlock(startBlock)
    ? ''
    : await blockFragmentMarkdown(startRendered, 'start', {
      node: range.startContainer,
      offset: range.startOffset,
    });
  const suffix = isAtomicBlock(endBlock)
    ? ''
    : await blockFragmentMarkdown(endRendered, {
      node: range.endContainer,
      offset: range.endOffset,
    }, 'end');
  const merged = `${prefix}${text}${suffix}`;

  const parsed = shouldPasteAsBlocks(BLOCK_TYPES.PARAGRAPH, text)
    ? parsePastedBlocks(merged)
    : null;

  const transaction = session.createTransaction({ source: 'paste' });
  for (let position = from + 1; position <= to; position += 1) {
    const id = blocks[position].dataset.blockId;
    if (id) transaction.remove(id);
  }
  const target = parsed
    ? [...parsed].reverse().find(block => !block.attrs?.separator) || parsed[parsed.length - 1]
    : null;
  if (parsed) {
    transaction.remove(startId);
    parsed.forEach((block, position) => transaction.insert(index + position, block));
  } else {
    transaction.replace(startId, merged);
  }
  const caretId = target?.id || startId;
  const caretOffset = target ? target.raw.replace(/\r?\n$/, '').length : merged.length;
  state.selection = createSelection(
    createPosition(caretId, caretOffset),
    createPosition(caretId, caretOffset),
  );
  transaction.setSelection(state.selection);

  endBlockRangeSelect();
  const result = session.apply(transaction);
  state.currentContent = serializeDocument(result.document);
  const visibleBlocks = result.document.blocks.filter(item => !item.attrs?.separator);
  state.selectionIndex = visibleBlocks.findIndex(item => item.id === caretId);
  session.selection = state.selection;
  syncIncrementalBlocks(result.changedBlockIds);
  updateWordCount();
  updateTitleDirty();
  scheduleAutoSave();
  const editor = qs('#block-editor');
  if (editor) {
    editor.dataset.editorRevision = String(result.document.version);
    editor.dataset.lastTransaction = 'paste';
  }
  const element = qs(`#block-editor [data-block-id="${caretId}"]`);
  const position = element ? Number(element.dataset.blockIndex) : -1;
  if (Number.isInteger(position) && position >= 0) {
    activateBlock(position);
    if (target) {
      const rendered = element.querySelector('.block-rendered');
      if (rendered) {
        const caret = document.createRange();
        caret.selectNodeContents(rendered);
        caret.collapse(false);
        const domSelection = window.getSelection();
        domSelection.removeAllRanges();
        domSelection.addRange(caret);
      }
    }
  }
  return true;
}

/** 取一个块里指定区间的 Markdown；边界用 'start'/'end' 表示块的起止。 */
async function blockFragmentMarkdown(rendered, startPoint, endPoint) {
  const fragmentRange = document.createRange();
  if (startPoint === 'start') fragmentRange.setStart(rendered, 0);
  else fragmentRange.setStart(startPoint.node, startPoint.offset);
  if (endPoint === 'end') fragmentRange.setEnd(rendered, rendered.childNodes.length);
  else fragmentRange.setEnd(endPoint.node, endPoint.offset);
  if (fragmentRange.collapsed) return '';

  const holder = document.createElement('div');
  holder.appendChild(fragmentRange.cloneContents());
  holder.querySelectorAll('.block-source').forEach(node => node.remove());
  // 只剩空白或者只剩图片/分隔线的时候也要保留（纯文本判断会把它当成空）
  if (!holder.textContent.trim() && !holder.querySelector('img, hr')) return '';

  const markdown = await htmlToMarkdown(holder.innerHTML);
  return (markdown || '').replace(/\u200B/g, '').trim();
}

function onBlockClick(e) {
  const block = e.currentTarget;
  const idx = parseInt(block.dataset.blockIndex);
  if (Number.isNaN(idx)) return;
  // 只比索引不够：切回渲染模式、撤销重建块之后 DOM 上可能没有 active，
  // 索引却正好等于 activeBlockIndex，这时点下去就永远进不了编辑态。
  if (idx === activeBlockIndex && block.classList.contains('active')) return;
  captureBlockSelection();
  activateBlock(idx);
  // activateBlock 会把光标放到块尾；用户是点着某一格/某一行进来的，
  // 这里按点击坐标把光标还回原处，否则点表格第二列会跑到最后一格。
  placeCaretFromPointer(e);
}

function placeCaretFromPointer(event) {
  const x = event?.clientX;
  const y = event?.clientY;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  let range = null;
  if (typeof document.caretRangeFromPoint === 'function') {
    range = document.caretRangeFromPoint(x, y);
  } else if (typeof document.caretPositionFromPoint === 'function') {
    const position = document.caretPositionFromPoint(x, y);
    if (position) {
      range = document.createRange();
      range.setStart(position.offsetNode, position.offset);
      range.collapse(true);
    }
  }
  const active = qs('#block-editor .block.active .block-rendered');
  if (!range || !active || !active.contains(range.startContainer)) return;
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function onRenderedBlockPointerDown(event) {
  const rendered = event.currentTarget;
  if (rendered) recordPointerHint(rendered, event);
}

function onBlockInput(e) {
  if (state.suppressNextInput) {
    state.suppressNextInput = false;
    return;
  }
  state.isDirty = true;
  updateTitleDirty();
  const source = e.target;
  const block = source.closest('.block');
  if (!block) return;

  if (compositionController.isActive()) {
    updateWordCount();
    return;
  }

  const editedRaw = (source.textContent || '').replace(/\u200B/g, '');
  if (state.editorSession?.document) {
    const block = source.closest('.block');
    const blockId = block?.dataset.blockId;
    const modelBlock = state.editorSession.document.getBlock(blockId);
    const nextRaw = modelBlock
      ? preserveBlockBoundaryNewlines(modelBlock.raw, editedRaw)
      : editedRaw;
    if (blockId && modelBlock && modelBlock.raw !== nextRaw) {
      state.editorSession.selection = state.selection;
      const transaction = state.editorSession
        .createTransaction({ source: 'input' })
        .replace(blockId, nextRaw);
      const result = state.editorSession.apply(transaction, {
        coalesceKey: `input:${blockId}`,
      });
      state.currentContent = serializeDocument(result.document);
      const editor = qs('#block-editor');
      if (editor) {
        editor.dataset.editorRevision = String(result.document.version);
        editor.dataset.lastTransaction = 'input';
      }
    }
  }

  renderBlockFromSource(source, block);
  captureBlockSelection();
  if (state.editorSession) state.editorSession.selection = state.selection;
  updateWordCount();
  scheduleAutoSave();
}

function renderedBlockToMarkdown(rendered) {
  // MDX 组件行是用等宽文本展示的原文，反推成 Markdown 会变成 ``` 代码块、语义被改掉，
  // 这里直接取纯文本，保持它还是一行组件。
  const mdxBlock = rendered.querySelector?.('.mdx-block');
  if (mdxBlock) {
    return (mdxBlock.textContent || '').replace(/\u200B/g, '').trim();
  }
  const html = rendered.innerHTML;
  const hasRichMarkup = /<(?:strong|em|code|a|img|mark|del|ul|ol|li|blockquote|pre|table|br)\b/i
    .test(html);
  const isPlainParagraph = /^\s*<p(?:\s[^>]*)?>[\s\S]*<\/p>\s*$/i.test(html);
  if (isPlainParagraph && !hasRichMarkup) {
    return (rendered.textContent || '').replace(/\u200B/g, '').trimEnd();
  }
  return htmlToMarkdown(html);
}

async function syncRenderedBlock(block) {
  if (!block || !state.editorSession?.document) return;
  const rendered = block.querySelector('.block-rendered');
  const source = block.querySelector('.block-source');
  const blockId = block.dataset.blockId;
  if (!rendered || !source || !blockId) return;

  const token = String(Number(block.dataset.richSyncToken || 0) + 1);
  block.dataset.richSyncToken = token;
  const modelBlock = state.editorSession.document.getBlock(blockId);
  const raw = await renderedBlockToMarkdown(rendered);
  if (block.dataset.richSyncToken !== token) return;
  const nextRaw = modelBlock
    ? trimTrailingEmptyListItems(preserveBlockBoundaryNewlines(modelBlock.raw, raw))
    : raw;
  if (source.textContent === nextRaw && modelBlock?.raw === nextRaw) return;

  source.textContent = nextRaw;
  let transactionResult = null;
  if (modelBlock && modelBlock.raw !== nextRaw) {
    const transaction = state.editorSession
      .createTransaction({ source: 'wysiwyg' })
      .replace(blockId, nextRaw);
    transactionResult = state.editorSession.apply(transaction, {
      coalesceKey: `wysiwyg:${blockId}`,
    });
    state.currentContent = serializeDocument(transactionResult.document);
    const editor = qs('#block-editor');
    if (editor) {
      editor.dataset.editorRevision = String(transactionResult.document.version);
      editor.dataset.lastTransaction = 'wysiwyg';
    }
  }

  const selection = window.getSelection();
  if (selection?.anchorNode && rendered.contains(selection.anchorNode)) {
    const offset = getEditableTextOffset(rendered, selection.anchorNode, selection.anchorOffset);
    state.selection = createSelection(
      createPosition(blockId, offset),
      createPosition(blockId, offset),
    );
    state.editorSession.selection = state.selection;
  }
  const nextModelBlock = transactionResult?.document.getBlock(blockId);
  if (nextModelBlock && nextModelBlock.type !== modelBlock?.type) {
    syncIncrementalBlocks(transactionResult.changedBlockIds);
  }
  state.isDirty = true;
  updateTitleDirty();
  updateWordCount();
  scheduleAutoSave();
}

function onRenderedBlockInput(event) {
  if (isReadOnlyMode()) return;
  if (event.isComposing || compositionController.isActive()) return;
  const block = event.target.closest('.block');
  if (!block) return;
  void syncRenderedBlock(block);
  // 打字机模式：每次输入后把光标行拉回视口中线附近
  if (state.viewModes?.typewriter) scheduleTypewriterCenter();
}

function onRenderedCompositionEnd(event) {
  const block = event.target.closest('.block');
  if (!block) return;
  pairAfterComposition(block.querySelector('.block-rendered'));
  void syncRenderedBlock(block);
}

function onRenderedBlockBlur(event) {
  const block = event.target.closest('.block');
  if (!block) return;
  // 块已经被粘贴拆块/撤销重做换掉：元素脱离了文档，模型里也没有这个 id。
  // 这时回写只会把旧内容盖回新状态，还会触发整片重渲染，把刚放好的焦点顶掉。
  if (!block.isConnected) return;
  const blockId = block.dataset.blockId;
  if (blockId && !state.editorSession?.document?.getBlock(blockId)) return;
  void syncRenderedBlock(block);
}

/**
 * 可视区粘贴：多行 Markdown 要在落地前拦下来。
 *
 * 不拦的话 WebKit 会把它当富文本塞进当前可编辑根——粘进标题块时每一行都被
 * 复制成 `<h1>`，回写就成了 `# 甲段。`；粘进段落块时 `##`、`- ` 又都变字面量。
 * 这里先按块重新解析，解析不出来（单行、代码块里）再让浏览器自己插。
 */
function onRenderedBlockPaste(event) {
  if (event.defaultPrevented) return;
  const block = event.target?.closest?.('.block');
  const blockId = block?.dataset.blockId;
  const modelBlock = blockId ? state.editorSession?.document?.getBlock(blockId) : null;
  const text = event.clipboardData?.getData('text/plain');
  if (!isReadOnlyMode()
    && modelBlock
    && shouldPasteAsBlocks(modelBlock.type, text)) {
    const selection = domSelectionToModel(qs('#block-editor'));
    if (selection && selection.anchor.blockId === blockId && selection.head.blockId === blockId) {
      const start = Math.min(selection.anchor.offset, selection.head.offset);
      const end = Math.max(selection.anchor.offset, selection.head.offset);
      const merged = modelBlock.raw.slice(0, start) + text + modelBlock.raw.slice(end);
      event.preventDefault();
      if (pasteMarkdownAsBlocks(blockId, merged)) return;
    }
  }
  requestAnimationFrame(() => {
    const current = document.activeElement?.closest?.('.block');
    if (current) void syncRenderedBlock(current);
  });
}

function onRenderedBlockDrop() {
  requestAnimationFrame(() => {
    const block = document.activeElement?.closest?.('.block');
    if (block) void syncRenderedBlock(block);
  });
}

/* ============================================================
   括号自动配对
   每个块是独立 contenteditable，浏览器不会替我们补另一半。判定在
   editor-core/input/auto-pair.js，这里只负责 DOM 落地，改完派发 input
   事件，交给已有的 syncRenderedBlock 回写模型。
   ============================================================ */

function autoPairEnabled() {
  return getSetting('editor.autoPair', true) !== false;
}

/** 光标左右各一个字符（附所在节点与偏移），配对判定都用它。 */
function charAfterCaret(rendered) {
  // 用 Range 直接取光标右侧第一个字符：块里被拆成多个文本节点时，
  // 按「文本偏移 + 节点反查」容易对不上，Range 不会。
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return '';
  const range = selection.getRangeAt(0);
  if (!rendered.contains(range.startContainer)) return '';
  const probe = document.createRange();
  probe.setStart(range.startContainer, range.startOffset);
  probe.setEnd(rendered, rendered.childNodes.length);
  return probe.toString().charAt(0);
}

function charBeforeCaret(rendered) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return '';
  const range = selection.getRangeAt(0);
  if (!rendered.contains(range.startContainer)) return '';
  const probe = document.createRange();
  probe.setStart(rendered, 0);
  probe.setEnd(range.startContainer, range.startOffset);
  const text = probe.toString();
  return text.charAt(text.length - 1);
}

function placeCaret(node, offset) {
  if (!node?.isConnected) return;
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  const clamped = Math.max(0, Math.min(offset, node.nodeType === Node.TEXT_NODE ? node.textContent.length : node.childNodes.length));
  range.setStart(node, clamped);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function notifyRenderedChange(rendered) {
  rendered.dispatchEvent(new Event('input', { bubbles: true }));
}

/** 光标两边插一对括号，光标落在中间。 */
function insertEmptyPair(rendered, open, close) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const openNode = document.createTextNode(open);
  const closeNode = document.createTextNode(close);
  range.insertNode(closeNode);
  range.insertNode(openNode);
  placeCaret(openNode, open.length);
  notifyRenderedChange(rendered);
  return true;
}

/** 有选区时用括号包起来，包完仍然选中原来的内容。 */
function wrapSelectionWithPair(rendered, open, close) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  if (range.collapsed) return false;
  const inner = range.extractContents();
  const openNode = document.createTextNode(open);
  const closeNode = document.createTextNode(close);
  range.insertNode(closeNode);
  range.insertNode(inner);
  range.insertNode(openNode);
  const wrapped = document.createRange();
  wrapped.setStartAfter(openNode);
  wrapped.setEndBefore(closeNode);
  selection.removeAllRanges();
  selection.addRange(wrapped);
  notifyRenderedChange(rendered);
  return true;
}

function onRenderedBlockBeforeInput(event) {
  if (event.isComposing || compositionController.isActive() || isReadOnlyMode()) return;
  if (!autoPairEnabled()) return;
  if (event.inputType !== 'insertText' || !event.data || event.data.length !== 1) return;
  const rendered = event.target.closest?.('.block-rendered');
  if (!rendered) return;
  const typed = event.data;
  const after = charAfterCaret(rendered);

  // 闭符：右边已经有一个就跳过去，不重复插
  if (shouldSkipOver({ typed, after })) {
    event.preventDefault();
    window.getSelection()?.modify('move', 'forward', 'character');
    return;
  }

  const selection = window.getSelection();
  const wrapping = Boolean(selection && !selection.isCollapsed);
  if (!wrapping) {
    if (!shouldPair({ typed, before: charBeforeCaret(rendered), after })) return;
  } else if (!pairFor(typed)) {
    return;
  }

  event.preventDefault();
  const close = pairFor(typed);
  if (!wrapping) insertEmptyPair(rendered, typed, close);
  else wrapSelectionWithPair(rendered, typed, close);
}

/**
 * 输入法上屏后的补全：中文引号、全角括号是 IME 直接塞进 DOM 的，
 * 不走 beforeinput，只能在 compositionend 之后补。
 */
function pairAfterComposition(rendered) {
  if (!rendered || !autoPairEnabled() || isReadOnlyMode()) return;
  const typed = charBeforeCaret(rendered);
  if (!pairFor(typed)) return;
  if (!shouldPair({ typed, before: '', after: charAfterCaret(rendered) })) return;
  // 让浏览器自己插，光标位置、撤销栈都跟着走
  document.execCommand('insertText', false, pairFor(typed));
}

/** 光标所在 <li> 的文字长度（同一把尺子，去掉零宽字符）。 */
function plainTextBeforeCaret(li, range) {
  try {
    const prefix = document.createRange();
    prefix.selectNodeContents(li);
    prefix.setEnd(range.startContainer, range.startOffset);
    return prefix.toString().replace(/\u200B/g, '').length;
  } catch {
    return 0;
  }
}

/** 最近一次点击命中/落点所在的列表项，用来兜住「光标只在容器层」的情况。 */
const pointerHints = new WeakMap();

function recordPointerHint(rendered, event) {
  const items = [...rendered.querySelectorAll('li')];
  if (!items.length) return;
  const target = event.target instanceof Element ? event.target : null;
  const li = target?.closest?.('li');
  let index = li && rendered.contains(li) ? items.indexOf(li) : -1;
  if (index < 0 && Number.isFinite(event.clientY)) {
    items.forEach((item, at) => {
      const rect = item.getBoundingClientRect();
      if (event.clientY >= rect.top && event.clientY <= rect.bottom) index = at;
    });
  }
  if (index >= 0) pointerHints.set(rendered, { index, at: Date.now() });
}

/** 光标在列表块里的上下文：块、原始文本、所在行、行内纯文本偏移。 */
function listCaretContext(block) {
  const rendered = block?.querySelector('.block-rendered');
  const blockId = block?.dataset?.blockId;
  if (!rendered || !blockId || !state.editorSession?.document) return null;
  const modelBlock = state.editorSession.document.getBlock(blockId);
  if (modelBlock?.type !== BLOCK_TYPES.LIST) return null;
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!rendered.contains(range.startContainer)) return null;

  const items = [...rendered.querySelectorAll('li')];
  if (!items.length) return null;
  const node = range.startContainer;
  const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const li = element?.closest?.('li');
  const inItem = Boolean(li) && rendered.contains(li);
  let itemIndex = inItem ? items.indexOf(li) : -1;
  if (itemIndex < 0) {
    // 光标停在容器层时（例如刚点进来），只有最近真实点击命中的那一项才可信。
    const hint = pointerHints.get(rendered);
    if (hint && Date.now() - hint.at < 4000 && hint.index < items.length) itemIndex = hint.index;
  }
  if (itemIndex < 0) return null;

  const hit = lineAtItemIndex(modelBlock.raw, itemIndex);
  if (!hit?.item) return null;
  const plainInLine = inItem ? plainTextBeforeCaret(li, range) : hit.plainLength;
  return {
    rendered, blockId, modelBlock, itemIndex, plainInLine, hit,
  };
}

/** 把光标放到块内第 itemIndex 个列表项，plainOffset 是在该项可见文本里的偏移。 */
function setCaretInListItem(rendered, li, plainOffset = 0) {
  const range = document.createRange();
  const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, Number(plainOffset) || 0);
  let placed = false;
  let node = walker.nextNode();
  while (node) {
    if (node.parentElement?.closest('li') === li) {
      const length = node.textContent.length;
      if (remaining <= length) {
        range.setStart(node, remaining);
        placed = true;
        break;
      }
      remaining -= length;
    }
    node = walker.nextNode();
  }
  if (!placed) {
    // 空的列表项没有文本节点，光标只能落到元素上，接着打字会插到相邻项去。
    // 塞一个零宽空格当锚点：反推 Markdown 时会被去掉，不影响块内容。
    const filler = document.createTextNode('\u200B');
    li.appendChild(filler);
    range.setStart(filler, 0);
  }
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function focusListLine(block, itemIndex, plainOffset = 0) {
  requestAnimationFrame(() => {
    const rendered = block?.querySelector('.block-rendered');
    if (!rendered) return;
    const items = [...rendered.querySelectorAll('li')];
    if (!items.length) return;
    const li = items[Math.max(0, Math.min(itemIndex, items.length - 1))];
    rendered.focus();
    setCaretInListItem(rendered, li, plainOffset);
  });
}

/** 判断这次按键应不应该按「列表行」处理。 */
function isListCaret(block) {
  return Boolean(listCaretContext(block));
}

/**
 * 在列表块内编辑当前行：
 * - continue：回车续写下一项（保持缩进、有序编号 +1），不再拆块插空行
 * - indent / outdent：Tab / Shift+Tab 调整层级，形成 1.1 这样的子列表
 */
async function editListAtCaret(block, mode) {
  const context = listCaretContext(block);
  if (!context) return false;

  await syncRenderedBlock(block);
  const source = block.querySelector('.block-source');
  const raw = source?.textContent ?? context.modelBlock.raw;
  const hit = lineAtItemIndex(raw, context.itemIndex);
  if (!hit?.item) return false;

  if (mode === 'continue') {
    let outcome = continueList(raw, hit.lineIndex, lineOffsetToRawOffset(hit, context.plainInLine));
    if (outcome?.kind === 'empty') outcome = exitEmptyListItem(raw, hit.lineIndex);
    if (!outcome) return false;

    if (outcome.kind === 'exit') {
      // 空列表项再回车：把这一行去掉，再按原有拆分逻辑在下方新起一个空段落块。
      const lines = raw.split('\n');
      lines.splice(hit.lineIndex, 1);
      const trimmed = lines.join('\n');
      applyModelBlockUpdate(context.blockId, trimmed, trimmed.length, { source: 'keyboard' });
      const nextRendered = block.querySelector('.block-rendered');
      if (!nextRendered) return true;
      nextRendered.focus();
      const endRange = document.createRange();
      endRange.selectNodeContents(nextRendered);
      endRange.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(endRange);
      await splitRenderedBlock(block);
      return true;
    }

    applyModelBlockUpdate(context.blockId, renumberOrderedList(outcome.raw), 0, {
      source: 'keyboard',
    });
    focusListLine(block, outcome.newItemIndex ?? context.itemIndex + 1, 0);
    return true;
  }

  const outcome = mode === 'indent'
    ? indentListLine(raw, hit.lineIndex)
    : outdentListLine(raw, hit.lineIndex);
  if (!outcome || outcome.kind === 'exit') return false;
  applyModelBlockUpdate(context.blockId, renumberOrderedList(outcome.raw), 0, { source: 'keyboard' });
  focusListLine(block, context.itemIndex, context.plainInLine);
  return true;
}


async function splitRenderedBlock(block) {
  if (!block || !state.editorSession?.document) return;
  const rendered = block.querySelector('.block-rendered');
  const source = block.querySelector('.block-source');
  const blockId = block.dataset.blockId;
  const selection = window.getSelection();
  if (!rendered || !source || !blockId || !selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!rendered.contains(range.startContainer)) return;

  await syncRenderedBlock(block);
  const raw = source.textContent || '';
  const modelBlock = state.editorSession.document.getBlock(blockId);
  if (!modelBlock) return;
  if (!raw.trim()) {
    const visibleBlocks = [...block.parentElement.querySelectorAll('.block')];
    const currentIndex = visibleBlocks.indexOf(block);
    const nextBlockElement = visibleBlocks[currentIndex + 1];
    if (nextBlockElement) {
      block.classList.remove('active');
      const currentRendered = block.querySelector('.block-rendered');
      if (currentRendered) currentRendered.contentEditable = 'false';
      nextBlockElement.classList.add('active');
      const nextRendered = nextBlockElement.querySelector('.block-rendered');
      if (nextRendered) {
        nextRendered.contentEditable = 'true';
        nextRendered.focus();
      }
    }
    return;
  }
  const textOffset = getEditableTextOffset(rendered, range.endContainer, range.endOffset);
  const textLength = (rendered.textContent || '').replace(/\u200B/g, '').length;
  const prefix = modelBlock.type === 'heading'
    ? (raw.match(/^#{1,6}\s+/) || [''])[0].length
    : modelBlock.type === 'blockquote'
      ? (raw.match(/^>\s+/) || [''])[0].length
      : modelBlock.type === 'list'
        ? (raw.match(/^(?:[-*+]|\d+\.)\s+/) || [''])[0].length
        : 0;
  const cursor = textOffset >= textLength
    ? raw.length
    : Math.min(raw.length, textOffset + prefix);
  const documentIndex = state.editorSession.document.getBlockIndex(blockId);
  const transaction = state.editorSession
    .createTransaction({ source: 'keyboard' })
    .split(blockId, cursor);
  transaction.insert(documentIndex + 1, createMarkdownSeparatorBlock());
  const result = state.editorSession.apply(transaction);
  state.currentContent = serializeDocument(result.document);
  const rightBlock = result.document.blocks
    .slice(documentIndex + 1)
    .find(candidate => !candidate.attrs?.separator);
  if (rightBlock) {
    state.selection = createSelection(
      createPosition(rightBlock.id, 0),
      createPosition(rightBlock.id, 0),
    );
    state.selectionIndex = documentIndex + 1;
    activeBlockIndex = documentIndex + 1;
  }
  syncIncrementalBlocks([...result.changedBlockIds, rightBlock?.id].filter(Boolean));
  let nextBlockElement = rightBlock
    ? qs(`#block-editor [data-block-id="${rightBlock.id}"]`)
    : null;
  if (!nextBlockElement && rightBlock) {
    const newIndex = insertBlockAfter(documentIndex, rightBlock.raw || '');
    nextBlockElement = qs(`#block-editor .block[data-block-index="${newIndex}"]`);
    if (nextBlockElement) nextBlockElement.dataset.blockId = rightBlock.id;
  }
  const current = block;
  current.classList.remove('active');
  const currentRendered = current.querySelector('.block-rendered');
  if (currentRendered) currentRendered.contentEditable = 'false';
  if (nextBlockElement) {
    nextBlockElement.classList.add('active');
    const nextRendered = nextBlockElement.querySelector('.block-rendered');
    if (nextRendered) nextRendered.contentEditable = 'true';
  }
  updateWordCount();
  scheduleAutoSave();
  requestAnimationFrame(() => {
    const next = nextBlockElement?.querySelector('.block-rendered');
    if (next) {
      next.focus();
      const nextSelection = window.getSelection();
      const nextRange = document.createRange();
      nextRange.selectNodeContents(next);
      nextRange.collapse(false);
      nextSelection.removeAllRanges();
      nextSelection.addRange(nextRange);
    }
  });
}

/* ============================================================
   表格：单元格导航与行列编辑
   表格是块内的原生 <table>，改完 DOM 由 syncRenderedBlock 反推回 Markdown。
   这里只做三件事：Tab 在单元格间走、Enter 下移一行、Mod(+Shift)+Enter 加行/加列。
   ============================================================ */

function tableCells(table) {
  return [...table.querySelectorAll('tr')]
    .flatMap(row => [...row.children])
    .filter(cell => cell.tagName === 'TH' || cell.tagName === 'TD');
}

function tableColumnCount(table) {
  return [...table.querySelectorAll('tr')]
    .reduce((max, row) => Math.max(max, row.children.length), 0);
}

function focusTableCell(cell) {
  if (!cell) return;
  const range = document.createRange();
  range.selectNodeContents(cell);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function addTableRow(table, referenceRow, position = 'after') {
  const columns = Math.max(1, tableColumnCount(table));
  const row = document.createElement('tr');
  for (let index = 0; index < columns; index += 1) {
    // 空单元格不能放 <br>：反推 Markdown 时它会变成换行，把表格行拆坏
    row.appendChild(document.createElement('td'));
  }
  const parent = referenceRow?.parentNode || table.querySelector('tbody') || table;
  if (referenceRow && position === 'before') parent.insertBefore(row, referenceRow);
  else if (referenceRow) parent.insertBefore(row, referenceRow.nextSibling);
  else parent.appendChild(row);
  return row;
}

function addTableColumn(table, referenceCell) {
  const rows = [...table.querySelectorAll('tr')];
  const at = referenceCell ? [...referenceCell.parentNode.children].indexOf(referenceCell) + 1 : -1;
  const align = referenceCell?.getAttribute('align');
  let created = null;
  for (const row of rows) {
    const isHeaderRow = row.parentNode?.tagName === 'THEAD';
    const cell = document.createElement(isHeaderRow ? 'th' : 'td');
    // 沿用参考列的对齐方式，否则新列在重排前会突然改成左对齐
    if (align) cell.setAttribute('align', align);
    if (isHeaderRow) cell.setAttribute('scope', 'col');
    const index = at >= 0 ? Math.min(at, row.children.length) : row.children.length;
    row.insertBefore(cell, row.children[index] || null);
    if (referenceCell && row === referenceCell.parentNode) created = cell;
  }
  return created;
}

/**
 * 返回 true 表示按键已被表格消费。
 */
function handleTableKeydown(event, cell, { isCommand = false } = {}) {
  const table = cell.closest('table');
  const block = cell.closest('.block');
  if (!table || !block) return false;

  if (event.key === 'Tab' && !isCommand && !event.altKey) {
    event.preventDefault();
    const cells = tableCells(table);
    const delta = event.shiftKey ? -1 : 1;
    const next = cells[cells.indexOf(cell) + delta];
    if (next) {
      focusTableCell(next);
    } else if (delta > 0) {
      // 最后一个单元格再 Tab：补一行，落在新行同列
      const column = [...cell.parentNode.children].indexOf(cell);
      const row = addTableRow(table, cell.closest('tr'), 'after');
      focusTableCell(row.children[column] || row.firstElementChild);
    } else {
      focusTableCell(cells[0]);
    }
    void syncRenderedBlock(block);
    return true;
  }

  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    if (isCommand && event.shiftKey) {
      focusTableCell(addTableColumn(table, cell));
    } else if (isCommand) {
      const row = addTableRow(table, cell.closest('tr'), 'after');
      focusTableCell(row.children[[...cell.parentNode.children].indexOf(cell)] || row.firstElementChild);
    } else {
      // 回车 = 下移一行同列（Markdown 单元格里放不下换行，别让它拆块）
      const rows = [...table.querySelectorAll('tr')];
      const column = [...cell.parentNode.children].indexOf(cell);
      const below = rows[rows.indexOf(cell.closest('tr')) + 1];
      if (below) {
        focusTableCell(below.children[column] || below.firstElementChild);
      } else {
        const row = addTableRow(table, cell.closest('tr'), 'after');
        focusTableCell(row.children[column] || row.firstElementChild);
      }
    }
    void syncRenderedBlock(block);
    return true;
  }
  return false;
}

function onRenderedBlockKeydown(event) {
  handleRenderedBlockKeydown(event);
  // 这些分支自己改模型、自己改 DOM，不会触发 input 事件，
  // 所以脏标记与自动保存必须在这里补上，否则 Cmd+S 会被 isDirty 拦掉。
  if (!event.defaultPrevented) return;
  state.isDirty = true;
  updateTitleDirty();
  if (state.editorSession?.document) {
    state.currentContent = serializeDocument(state.editorSession.document);
  }
  scheduleAutoSave();
}

function handleRenderedBlockKeydown(event) {
  const isCommand = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();
  // 只读：除了复制、查找这类只读操作，一律不接
  if (isReadOnlyMode() && !(isCommand && (key === 'c' || key === 'a' || key === 'f'))) return;
  if (matchesShortcut(event, getSetting('shortcuts.toggleSource', 'Cmd+/'))) {
    event.preventDefault();
    toggleSourceMode();
    return;
  }
  if (matchesShortcut(event, getSetting('shortcuts.undo', 'Cmd+Z'))) {
    event.preventDefault();
    undoEditor();
    return;
  }
  if (matchesShortcut(event, getSetting('shortcuts.redo', 'Cmd+Shift+Z'))
    || (isCommand && key === 'y' && !event.altKey)) {
    event.preventDefault();
    redoEditor();
    return;
  }
  // Cmd+A 两档：先全选当前块，已经是整块了再放大到整篇
  if (isCommand && key === 'a' && !event.shiftKey && !event.altKey && !isReadOnlyMode()) {
    const rendered = event.target.closest?.('.block-rendered');
    if (rendered) {
      event.preventDefault();
      if (!selectionCoversBlock(rendered)) selectRenderedText(rendered);
      else if (selectionBlockSpan() || !selectWholeDocument()) selectRenderedText(rendered);
      return;
    }
  }
  // 跨块选区上按删除：浏览器只会删当前 contenteditable 里那一段，
  // 中间的块原样留着。这里整段按块算，一次事务改完。
  if (!isCommand && !event.altKey
    && (event.key === 'Backspace' || event.key === 'Delete')
    && selectionBlockSpan()) {
    event.preventDefault();
    void deleteAcrossBlocks();
    return;
  }
  // 表格：光标在单元格里时，方向键/回车/Tab 归表格自己管，
  // 否则 Enter 会被当成「拆块」，一按表格就散架。
  const tableCell = event.target.closest?.('td, th');
  if (tableCell && handleTableKeydown(event, tableCell, { isCommand })) return;
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    const block = event.target.closest('.block');
    event.preventDefault();
    if (isListCaret(block)) {
      // 列表里回车是续写下一项，不能走「拆块 + 插空行」，否则列表会被切断。
      void editListAtCaret(block, 'continue');
      return;
    }
    void splitRenderedBlock(block);
    return;
  }
  if (event.key === 'Tab' && !isCommand && !event.altKey && !event.shiftKey && autoPairEnabled()) {
    // 右边紧跟着闭符：Tab 跳过它，而不是把焦点丢给下一个控件
    const rendered = event.target.closest?.('.block-rendered');
    if (rendered && !event.target.closest('li') && AUTO_CLOSERS.has(charAfterCaret(rendered))) {
      event.preventDefault();
      window.getSelection()?.modify('move', 'forward', 'character');
      return;
    }
  }
  if (event.key === 'Tab' && !isCommand && !event.altKey) {
    const block = event.target.closest('.block');
    if (isListCaret(block)) {
      event.preventDefault();
      void editListAtCaret(block, event.shiftKey ? 'outdent' : 'indent');
      return;
    }
  }
  if (isCommand && key === 'b') {
    event.preventDefault();
    document.execCommand('bold');
    void syncRenderedBlock(event.target.closest('.block'));
    return;
  }
  if (isCommand && key === 'i') {
    event.preventDefault();
    document.execCommand('italic');
    void syncRenderedBlock(event.target.closest('.block'));
    return;
  }
  if (isCommand && event.shiftKey && key === 's') {
    event.preventDefault();
    document.execCommand('strikeThrough');
    void syncRenderedBlock(event.target.closest('.block'));
    return;
  }
  // 结构 / 行内命令：这些快捷键以前只绑在隐藏的源码块上，可视区按下去毫无反应，
  // 想改标题、加引用、插表格只能切到源码模式手写 Markdown。
  if (runRenderedStructureShortcut(event)) {
    event.preventDefault();
    return;
  }
  if (event.key === 'Backspace' && autoPairEnabled() && !event.isComposing) {
    // 光标卡在一对空括号中间：一次删掉整对，别留半拉
    const renderedEl = event.target.closest?.('.block-rendered');
    if (renderedEl
      && shouldDeletePair({ before: charBeforeCaret(renderedEl), after: charAfterCaret(renderedEl) })) {
      event.preventDefault();
      const selection = window.getSelection();
      // extend 只动 focus、锚点原地不动，所以先把光标挪到开符前，再往右扩两格
      selection.modify('move', 'backward', 'character');
      selection.modify('extend', 'forward', 'character');
      selection.modify('extend', 'forward', 'character');
      const range = selection.getRangeAt(0);
      range.deleteContents();
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      notifyRenderedChange(renderedEl);
      return;
    }
  }
  if (event.key === 'Backspace') {
    const rendered = event.target;
    const block = rendered.closest('.block');
    const selection = window.getSelection();
    const atStart = Boolean(block) && selection?.isCollapsed
      && caretAtBlockStart(rendered, selection.anchorNode, selection.anchorOffset);
    if (atStart) {
      const index = Number(block.dataset.blockIndex);
      if (index > 0 && state.editorSession?.document) {
        event.preventDefault();
        mergeBlockIntoPrevious(block, index);
      }
    }
  }
}

/**
 * 可视区的结构 / 行内命令快捷键。
 * 这些分支原本只存在于隐藏的 `.block-source` 上（onBlockKeydown），
 * 用户在可视块里按 Cmd+Shift+Q、Option+Cmd+1 毫无反应，只能切源码模式手写 Markdown。
 */
function runRenderedStructureShortcut(event) {
  const hit = (key, fallback) => matchesShortcut(event, getSetting(key, fallback));
  let name = null;
  let args = {};
  if (hit('shortcuts.inlineCode', 'Cmd+E')) name = 'toggleInlineCode';
  else if (hit('shortcuts.highlight', 'Cmd+Shift+H')) name = 'toggleHighlight';
  else if (hit('shortcuts.link', 'Cmd+Shift+K')) name = 'insertLink';
  else if (hit('shortcuts.codeBlock', 'Cmd+Shift+C')) name = 'toggleCodeBlock';
  else if (hit('shortcuts.quote', 'Cmd+Alt+Q')) name = 'toggleQuote';
  else if (hit('shortcuts.unorderedList', 'Cmd+Shift+U')) name = 'toggleUnorderedList';
  else if (hit('shortcuts.orderedList', 'Cmd+Shift+O')) name = 'toggleOrderedList';
  else if (hit('shortcuts.taskList', 'Cmd+Shift+T')) name = 'toggleTaskList';
  else if (hit('shortcuts.insertTable', 'Option+Cmd+T')) name = 'insertTable';
  else if (hit('shortcuts.formatCjk', 'Option+Cmd+F')) name = 'formatCjk';
  else if (hit('shortcuts.insertMdx', 'Cmd+Shift+M')) name = 'insertMdx';
  else if (hit('shortcuts.paragraph', 'Option+Cmd+0')) {
    name = 'setHeading';
    args = { level: 0 };
  } else {
    for (let level = 1; level <= 6; level += 1) {
      if (hit(`shortcuts.h${level}`, `Option+Cmd+${level}`)) {
        name = 'setHeading';
        args = { level };
        break;
      }
    }
  }
  if (!name && (event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'd') {
    name = 'duplicateBlock';
  }
  if (!name && event.altKey && event.key === 'ArrowUp') name = 'moveBlockUp';
  if (!name && event.altKey && event.key === 'ArrowDown') name = 'moveBlockDown';
  if (!name) return false;
  executeEditorCommand(name, args);
  // 命令改完模型后块会被重建，DOM 光标随之丢失，必须按模型选区重新落位。
  requestAnimationFrame(() => restoreBlockSelection());
  return true;
}

/**
 * 光标是否停在块首。空块的 `<p><br></p>` 会让 getEditableTextOffset 返回 1，
 * 所以这里按「光标之前的文本去掉换行/零宽后为空」来判断。
 */
function caretAtBlockStart(rendered, node, offset) {
  if (!rendered || !node) return false;
  try {
    const range = document.createRange();
    range.selectNodeContents(rendered);
    range.setEnd(node, offset);
    return range.toString().replace(/[\u200B\u00A0\n\r]/g, '').trim() === '';
  } catch {
    return false;
  }
}

/**
 * 块首退格：把这一块并进上一块的末尾，光标停在拼接处。
 * 直接删块会把这一块的内容一起丢掉，所以这里必须做真正的合并。
 */
function mergeBlockIntoPrevious(block, index) {
  const session = state.editorSession;
  if (!session?.document) return;
  const blockId = block?.dataset?.blockId;
  const current = blockId ? session.document.getBlock(blockId) : null;
  if (!current) return;
  const modelIndex = session.document.getBlockIndex(blockId);
  if (modelIndex <= 0) return;
  // 块之间的空行是独立的 separator 块，必须跳过它们找真正的上一段内容，
  // 否则空块退格会把内容并进分隔块里，看起来毫无反应。
  const dropIds = [];
  let prevIndex = modelIndex - 1;
  while (prevIndex >= 0 && session.document.blocks[prevIndex]?.attrs?.separator) {
    dropIds.push(session.document.blocks[prevIndex].id);
    prevIndex -= 1;
  }
  const previous = prevIndex >= 0 ? session.document.blocks[prevIndex] : null;
  const previousId = previous?.id;
  if (!previous || previousId === blockId) return;

  // 同类型块直接接上；跨类型（段落 ← 列表等）用换行隔开，宁可丢格式也别丢内容。
  const { raw: merged, caret: caretOffset } = mergeBlockMarkdown(
    previous.raw,
    current.raw,
    previous.type === current.type,
  );

  session.selection = state.selection;
  const transaction = session
    .createTransaction({ source: 'delete' })
    .replace(previousId, merged);
  for (const dropId of dropIds) transaction.remove(dropId);
  transaction.remove(blockId);
  const result = session.apply(transaction);
  state.currentContent = serializeDocument(result.document);

  const updated = result.document.getBlock(previousId);
  const inlinePosition = updated?.children?.length
    ? textOffsetToInlinePosition(updated.children, caretOffset)
    : { path: [], offset: caretOffset };
  state.selection = createSelection(
    createPosition(previousId, inlinePosition.offset, inlinePosition.path),
    createPosition(previousId, inlinePosition.offset, inlinePosition.path),
  );
  session.selection = state.selection;
  const visible = result.document.blocks.filter(item => !item.attrs?.separator);
  state.selectionIndex = visible.findIndex(item => item.id === previousId);
  activeBlockIndex = state.selectionIndex;
  syncIncrementalBlocks(result.changedBlockIds);
  updateWordCount();
  scheduleAutoSave();
  requestAnimationFrame(() => {
    const previous = qs(`#block-editor .block[data-block-id="${previousId}"] .block-rendered`);
    if (!previous) return;
    previous.focus();
    setContentEditableSelection(previous, inlinePosition.offset, inlinePosition.offset);
  });
}

function applyModelBlockUpdate(blockId, raw, caretOffset, {
  source = 'input',
  coalesceKey = null,
  selection = null,
} = {}) {
  if (!state.editorSession?.document) return null;
  const block = state.editorSession.document.getBlock(blockId);
  if (!block || block.raw === raw) return null;
  state.editorSession.selection = selection || state.selection;
  const transaction = state.editorSession
    .createTransaction({ source })
    .replace(blockId, raw);
  const result = state.editorSession.apply(transaction, { coalesceKey });
  state.currentContent = serializeDocument(result.document);
  const updatedBlock = result.document.getBlock(blockId);
  const inlinePosition = updatedBlock?.children?.length
    ? textOffsetToInlinePosition(updatedBlock.children, caretOffset)
    : { path: [], offset: caretOffset };
  state.selection = createSelection(
    createPosition(blockId, inlinePosition.offset, inlinePosition.path),
    createPosition(blockId, inlinePosition.offset, inlinePosition.path),
  );
  state.editorSession.selection = state.selection;
  const visibleBlocks = result.document.blocks.filter(item => !item.attrs?.separator);
  state.selectionIndex = visibleBlocks.findIndex(item => item.id === blockId);
  syncIncrementalBlocks(result.changedBlockIds);
  updateWordCount();
  scheduleAutoSave();
  const editor = qs('#block-editor');
  if (editor) {
    editor.dataset.editorRevision = String(result.document.version);
    editor.dataset.lastTransaction = source;
  }
  return result;
}

/**
 * 多行粘贴：把合并后的整块文本重新解析成多个块。
 *
 * 返回 false 表示没落地（解析不出多块、目标块找不到等），调用方退回逐字插入。
 * 解析出的是完整块列表，含空行分隔块，序列化回来与原文一致。
 */
function pasteMarkdownAsBlocks(blockId, merged) {
  const session = state.editorSession;
  const documentModel = session?.document;
  if (!documentModel) return false;
  const index = documentModel.getBlockIndex(blockId);
  if (index < 0) return false;
  const parsed = parsePastedBlocks(merged);
  if (!parsed) return false;

  const transaction = session.createTransaction({ source: 'paste' });
  transaction.remove(blockId);
  parsed.forEach((block, position) => transaction.insert(index + position, block));
  const last = [...parsed].reverse().find(block => !block.attrs?.separator) || parsed[parsed.length - 1];
  const caret = last.raw.replace(/\r?\n$/, '').length;
  state.selection = createSelection(
    createPosition(last.id, caret),
    createPosition(last.id, caret),
  );
  transaction.setSelection(state.selection);

  const result = session.apply(transaction);
  state.currentContent = serializeDocument(result.document);
  const visibleBlocks = result.document.blocks.filter(item => !item.attrs?.separator);
  state.selectionIndex = visibleBlocks.findIndex(item => item.id === last.id);
  syncIncrementalBlocks(result.changedBlockIds);
  updateWordCount();
  scheduleAutoSave();
  const editor = qs('#block-editor');
  if (editor) {
    editor.dataset.editorRevision = String(result.document.version);
    editor.dataset.lastTransaction = 'paste';
  }
  // 光标落到粘贴进来的最后一块末尾，用户接着往下写就行。
  requestAnimationFrame(() => {
    const container = qs('#block-editor');
    if (!container) return;
    const position = [...container.querySelectorAll('.block')]
      .findIndex(element => element.dataset.blockId === last.id);
    if (position >= 0) activateBlock(position);
  });
  return true;
}

function deleteCodePointBackward(text, offset) {
  if (offset <= 0) return 0;
  const previous = text.charCodeAt(offset - 1);
  const beforePrevious = text.charCodeAt(offset - 2);
  if (previous >= 0xDC00 && previous <= 0xDFFF && beforePrevious >= 0xD800 && beforePrevious <= 0xDBFF) {
    return offset - 2;
  }
  return offset - 1;
}

function deleteCodePointForward(text, offset) {
  if (offset >= text.length) return text.length;
  const current = text.charCodeAt(offset);
  const next = text.charCodeAt(offset + 1);
  if (current >= 0xD800 && current <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) {
    return offset + 2;
  }
  return offset + 1;
}

function onBlockBeforeInput(e) {
  if (compositionController.isActive() || e.isComposing) return;
  const source = e.target;
  const block = source.closest('.block');
  if (!block || !state.editorSession?.document) return;
  const blockId = block.dataset.blockId;
  const modelBlock = state.editorSession.document.getBlock(blockId);
  if (!modelBlock) return;
  const root = qs('#block-editor');
  const selection = domSelectionToModel(root);
  if (!selection || selection.anchor.blockId !== blockId || selection.head.blockId !== blockId) return;
  const start = Math.min(selection.anchor.offset, selection.head.offset);
  const end = Math.max(selection.anchor.offset, selection.head.offset);
  const raw = modelBlock.raw;

  if (e.inputType === 'insertText') {
    e.preventDefault();
    const data = e.data || '';
    const nextRaw = raw.slice(0, start) + data + raw.slice(end);
    applyModelBlockUpdate(blockId, nextRaw, start + data.length, {
      source: 'input',
      coalesceKey: `input:${blockId}`,
      selection,
    });
    state.suppressNextInput = true;
    return;
  }

  if (e.inputType === 'insertParagraph') {
    e.preventDefault();
    if (modelBlock.type === 'code') {
      const nextRaw = raw.slice(0, start) + '\n' + raw.slice(end);
      applyModelBlockUpdate(blockId, nextRaw, start + 1, {
        source: 'input',
        coalesceKey: `input:${blockId}`,
        selection,
      });
      state.suppressNextInput = true;
      return;
    }
    const transaction = state.editorSession
      .createTransaction({ source: 'keyboard' })
      .split(blockId, start);
    const result = state.editorSession.apply(transaction);
    state.currentContent = serializeDocument(result.document);
    const documentIndex = result.document.getBlockIndex(blockId);
    const right = result.document.blocks[documentIndex + 1];
    if (right) {
      state.selection = createSelection(
        createPosition(right.id, 0),
        createPosition(right.id, 0),
      );
    }
    syncIncrementalBlocks(result.changedBlockIds);
    updateWordCount();
    scheduleAutoSave();
    state.suppressNextInput = true;
    return;
  }

  if (e.inputType === 'insertFromPaste') {
    let text = e.dataTransfer?.getData('text/plain');
    if (text == null) return;
    e.preventDefault();
    // 复制整行时末尾几乎总带一个换行，在列表里会凭空多出一项编号。
    if (isListRaw(raw)) text = text.replace(/(?:\r?\n)+$/, '');
    const nextRaw = raw.slice(0, start) + text + raw.slice(end);
    // 多行粘贴要按块重新解析：全塞进一个块的话，## 、- 这些标记都会变成字面量，
    // 整篇看着就是一大段，导出 PDF / HTML 也跟着退化。代码块里换行是内容本身，不拆。
    const targetBlock = state.editorSession?.document?.getBlock?.(blockId);
    if (shouldPasteAsBlocks(targetBlock?.type, text)
      && pasteMarkdownAsBlocks(blockId, nextRaw)) {
      state.suppressNextInput = true;
      return;
    }
    applyModelBlockUpdate(blockId, nextRaw, start + text.length, {
      source: 'paste',
      coalesceKey: null,
      selection,
    });
    state.suppressNextInput = true;
    return;
  }

  if (e.inputType === 'deleteContentBackward' || e.inputType === 'deleteWordBackward') {
    e.preventDefault();
    if (start !== end) {
      applyModelBlockUpdate(blockId, raw.slice(0, start) + raw.slice(end), start, {
        source: 'delete',
        selection,
      });
      state.suppressNextInput = true;
      return;
    }
    if (start === 0) {
      const visibleBlocks = state.editorSession.document.blocks.filter(item => !item.attrs?.separator);
      const index = visibleBlocks.findIndex(item => item.id === blockId);
      const previous = visibleBlocks[index - 1];
      if (!previous) return;
      const transaction = state.editorSession.createTransaction({ source: 'delete' });
      transaction.replace(previous.id, previous.raw + raw);
      transaction.remove(blockId);
      const result = state.editorSession.apply(transaction);
      state.currentContent = serializeDocument(result.document);
      state.selection = createSelection(
        createPosition(previous.id, previous.raw.length),
        createPosition(previous.id, previous.raw.length),
      );
      syncIncrementalBlocks(result.changedBlockIds);
      updateWordCount();
      scheduleAutoSave();
      state.suppressNextInput = true;
      return;
    }
    const deleteStart = deleteCodePointBackward(raw, start);
    applyModelBlockUpdate(blockId, raw.slice(0, deleteStart) + raw.slice(end), deleteStart, {
      source: 'delete',
      selection,
    });
    state.suppressNextInput = true;
    return;
  }

  if (e.inputType === 'deleteContentForward' || e.inputType === 'deleteWordForward') {
    e.preventDefault();
    if (start !== end) {
      applyModelBlockUpdate(blockId, raw.slice(0, start) + raw.slice(end), start, {
        source: 'delete',
        selection,
      });
      state.suppressNextInput = true;
      return;
    }
    const deleteEnd = deleteCodePointForward(raw, end);
    applyModelBlockUpdate(blockId, raw.slice(0, start) + raw.slice(deleteEnd), start, {
      source: 'delete',
      selection,
    });
    state.suppressNextInput = true;
  }
}

function renderBlockFromSource(source, block) {
  const raw = (source.textContent || '').replace(/\u200B/g, '');
  const blockType = parseSingleBlock(raw, block);
  const wasActive = block.classList.contains('active');
  block.className = getBlockClassName(blockType, wasActive);
  block.dataset.blockType = blockType.type;
  const newHtml = blockType.raw
    ? markdownRenderer.render(blockType.raw, { plainCode: wasActive })
    : '<p><br></p>';
  const renderedEl = block.querySelector('.block-rendered');
  if (renderedEl) {
    renderedEl.innerHTML = newHtml || '<p><br></p>';
    if (wasActive) collapseCodeHighlight(renderedEl);
    renderedEl.contentEditable = wasActive ? 'true' : 'false';
  }
  // 当前正在编辑的块要保留源码原样（$x$ 就是 $x$），其它块才补画公式
  if (!wasActive) scheduleMathDecorate();
}

function onBlockCompositionStart(e) {
  const source = e.target;
  const block = source.closest('.block');
  if (!block) return;
  compositionController.start({
    blockId: block.dataset.blockId,
    raw: source.textContent || '',
  });
}

function onBlockCompositionUpdate(e) {
  compositionController.update(e.data || '');
  updateWordCount();
}

function onBlockCompositionEnd(e) {
  const source = e.target;
  const block = source.closest('.block');
  if (!block || !compositionController.isActive()) return;
  const result = compositionController.end({
    raw: source.textContent || '',
  });
  if (result?.changed && state.editorSession?.document) {
    const transaction = state.editorSession
      .createTransaction({ source: 'composition' })
      .replace(result.blockId, result.afterRaw);
    const sessionResult = state.editorSession.apply(transaction);
    state.currentContent = serializeDocument(sessionResult.document);
    state.suppressNextInput = true;
  }
  renderBlockFromSource(source, block);
  const selection = window.getSelection();
  if (selection) {
    const range = document.createRange();
    range.selectNodeContents(source);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  captureBlockSelection();
  updateWordCount();
  scheduleAutoSave();
  if (result?.transaction) {
    block.dataset.compositionCommitted = 'true';
  }
}

function onBlockCompositionCancel() {
  if (!compositionController.isActive()) return;
  compositionController.cancel();
  updateTitleDirty();
}

function onBlockDragOver(e) {
  if (e.dataTransfer?.types?.includes('Files') || e.dataTransfer?.types?.includes('text/plain')) {
    e.preventDefault();
  }
}

async function onBlockDrop(e) {
  const source = e.target.closest?.('.block-source');
  const block = source?.closest?.('.block');
  if (!source || !block || !state.editorSession?.document) return;
  const modelBlock = state.editorSession.document.getBlock(block.dataset.blockId);
  if (!modelBlock) return;
  const files = [...(e.dataTransfer?.files || [])];
  const text = e.dataTransfer?.getData('text/plain') || '';
  if (!text && files.length === 0) return;
  e.preventDefault();
  const selection = domSelectionToModel(qs('#block-editor'));
  const offset = selection?.anchor.offset ?? modelBlock.raw.length;
  let inserted = text;
  if (!inserted && files.length > 0) {
    const file = files[0];
    if (file.type.startsWith('image/')) {
      inserted = await createImageMarkdown(file);
    } else {
      inserted = await file.text();
    }
  }
  if (!inserted) return;
  const raw = modelBlock.raw.slice(0, offset) + inserted + modelBlock.raw.slice(offset);
  applyModelBlockUpdate(modelBlock.id, raw, offset + inserted.length, {
    source: 'drop',
    coalesceKey: null,
    selection,
  });
}

async function onBlockPaste(e) {
  const imageItem = [...(e.clipboardData?.items || [])]
    .find(item => item.type.startsWith('image/'));
  if (!imageItem) return;
  const file = imageItem.getAsFile();
  if (!file) return;
  e.preventDefault();

  const source = e.target.closest?.('.block-source');
  const block = source?.closest?.('.block');
  if (!source || !block || !state.editorSession?.document) return;
  const modelBlock = state.editorSession.document.getBlock(block.dataset.blockId);
  if (!modelBlock) return;

  const inserted = await createImageMarkdown(file);
  if (!inserted) return;
  const selection = domSelectionToModel(qs('#block-editor'));
  const offset = selection?.anchor.offset ?? modelBlock.raw.length;
  const raw = modelBlock.raw.slice(0, offset) + inserted + modelBlock.raw.slice(offset);
  applyModelBlockUpdate(modelBlock.id, raw, offset + inserted.length, {
    source: 'paste',
    coalesceKey: null,
    selection,
  });
}

async function createImageMarkdown(file) {
  const encoded = await fileToBase64(file);
  const imageDir = getSetting('files.imageDir', 'assets');
  const documentPath = state.currentDoc?.path;
  const alt = String(file.name || 'image').replace(/[\[\]]/g, '');

  if (documentPath && typeof WriteImageAsset === 'function') {
    try {
      const relativePath = await WriteImageAsset(documentPath, imageDir, file.name || 'image.png', encoded);
      return `![${alt}](${relativePath})`;
    } catch (error) {
      console.error('保存图片资源失败，回退为内嵌图片:', error);
    }
  }

  const mime = file.type || 'image/png';
  return `![${alt}](data:${mime};base64,${encoded})`;
}

async function fileToBase64(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function onBlockKeydown(e) {
  const source = e.target;
  const block = source.closest('.block');
  if (!block) return;
  const idx = parseInt(block.dataset.blockIndex);
  const isCmd = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();

  if (matchesShortcut(e, getSetting('shortcuts.toggleSource', 'Cmd+/'))) {
    e.preventDefault();
    toggleSourceMode();
    return;
  }

  if (matchesShortcut(e, getSetting('shortcuts.undo', 'Cmd+Z'))) {
    e.preventDefault();
    undoEditor();
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.redo', 'Cmd+Shift+Z')) || (isCmd && key === 'y' && !e.altKey)) {
    e.preventDefault();
    redoEditor();
    return;
  }

  if (matchesShortcut(e, getSetting('shortcuts.bold', 'Cmd+B'))) {
    e.preventDefault();
    executeEditorCommand('toggleStrong');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.italic', 'Cmd+I'))) {
    e.preventDefault();
    executeEditorCommand('toggleEmphasis');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.strike', 'Cmd+Shift+S'))) {
    e.preventDefault();
    executeEditorCommand('toggleStrike');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.inlineCode', 'Cmd+E'))) {
    e.preventDefault();
    executeEditorCommand('toggleInlineCode');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.highlight', 'Cmd+Shift+H'))) {
    e.preventDefault();
    executeEditorCommand('toggleHighlight');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.link', 'Cmd+Shift+K'))) {
    e.preventDefault();
    executeEditorCommand('insertLink');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.formatCjk', 'Option+Cmd+F'))) {
    e.preventDefault();
    executeEditorCommand('formatCjk');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.codeBlock', 'Cmd+Shift+C'))) {
    e.preventDefault();
    executeEditorCommand('toggleCodeBlock');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.quote', 'Cmd+Alt+Q'))) {
    e.preventDefault();
    executeEditorCommand('toggleQuote');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.unorderedList', 'Cmd+Shift+U'))) {
    e.preventDefault();
    executeEditorCommand('toggleUnorderedList');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.orderedList', 'Cmd+Shift+O'))) {
    e.preventDefault();
    executeEditorCommand('toggleOrderedList');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.taskList', 'Cmd+Shift+T'))) {
    e.preventDefault();
    executeEditorCommand('toggleTaskList');
    return;
  }

  for (let level = 1; level <= 6; level += 1) {
    if (matchesShortcut(e, getSetting(`shortcuts.h${level}`, `Option+Cmd+${level}`))) {
      e.preventDefault();
      executeEditorCommand('setHeading', { level });
      return;
    }
  }
  if (matchesShortcut(e, getSetting('shortcuts.paragraph', 'Option+Cmd+0'))) {
    e.preventDefault();
    executeEditorCommand('setHeading', { level: 0 });
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.insertMdx', 'Cmd+Shift+M'))) {
    e.preventDefault();
    executeEditorCommand('insertMdx');
    return;
  }
  if (matchesShortcut(e, getSetting('shortcuts.insertTable', 'Option+Cmd+T'))) {
    e.preventDefault();
    executeEditorCommand('insertTable');
    return;
  }
  if (isCmd && e.shiftKey && key === 'd') {
    e.preventDefault();
    executeEditorCommand('duplicateBlock');
    return;
  }
  if (e.altKey && e.key === 'ArrowUp') {
    e.preventDefault();
    executeEditorCommand('moveBlockUp');
    return;
  }
  if (e.altKey && e.key === 'ArrowDown') {
    e.preventDefault();
    executeEditorCommand('moveBlockDown');
    return;
  }
  if (e.key === 'Tab' && state.editorSession?.document) {
    const modelBlock = state.editorSession.document.getBlock(block.dataset.blockId);
    if (modelBlock?.type === 'list') {
      e.preventDefault();
      executeEditorCommand(e.shiftKey ? 'outdentList' : 'indentList', {
        size: Number(getSetting('editor.indentSize', 2)) || 2,
      });
      return;
    }
    if (modelBlock?.type === 'code') {
      e.preventDefault();
      const selection = domSelectionToModel(qs('#block-editor'));
      const offset = selection?.anchor.offset ?? (source.textContent || '').length;
      const spaces = e.shiftKey ? '' : ' '.repeat(getSetting('editor.indentSize', 2));
      const raw = modelBlock.raw.slice(0, offset) + spaces + modelBlock.raw.slice(offset);
      applyModelBlockUpdate(modelBlock.id, raw, offset + spaces.length, {
        source: 'input',
        coalesceKey: `input:${modelBlock.id}`,
      });
      return;
    }
  }

  // Enter → 在下方分割出新块
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (state.editorSession?.document) {
      const blockId = block.dataset.blockId;
      const raw = source.textContent || '';
      const selection = window.getSelection();
      const cursorPos = selection?.rangeCount
        ? selection.getRangeAt(0).endOffset
        : raw.length;
      const transaction = state.editorSession
        .createTransaction({ source: 'keyboard' })
        .split(blockId, cursorPos);
      const result = state.editorSession.apply(transaction);
      state.currentContent = serializeDocument(result.document);
      const documentIndex = result.document.getBlockIndex(blockId);
      const rightBlock = result.document.blocks[documentIndex + 1];
      if (rightBlock) {
        state.selection = createSelection(
          createPosition(rightBlock.id, 0),
          createPosition(rightBlock.id, 0),
        );
        const visibleIndex = result.document.blocks
          .filter(item => !item.attrs?.separator)
          .findIndex(item => item.id === rightBlock.id);
        state.selectionIndex = visibleIndex;
        activeBlockIndex = visibleIndex;
      }
      syncIncrementalBlocks(result.changedBlockIds);
      updateWordCount();
      scheduleAutoSave();
      return;
    }
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const cursorPos = range.endOffset;
    const text = source.textContent || '';
    const beforeCursor = text.substring(0, cursorPos);
    const afterCursor = text.substring(cursorPos);

    // 更新当前块内容
    source.textContent = beforeCursor;
    block.classList.remove('active');
    block.dataset.blockIndex = idx;
    source.contentEditable = 'false';

    // 渲染当前块的 HTML
    const raw = (beforeCursor || '').replace(/\u200B/g, '');
    if (!raw.trim()) {
      const renderedEl = block.querySelector('.block-rendered');
      if (renderedEl) renderedEl.innerHTML = '<p><br></p>';
    }

    // 插入新块
    const newIdx = insertBlockAfter(idx, afterCursor || '');
    if (newIdx !== undefined) {
      activeBlockIndex = newIdx;
      const container = qs('#block-editor');
      const newBlock = container.querySelectorAll('.block')[newIdx];
      if (newBlock) {
        newBlock.classList.add('active');
        const newSource = newBlock.querySelector('.block-source');
        if (newSource) {
          newSource.contentEditable = 'true';
          newSource.focus();
        }
      }
    }
    return;
  }

  // Backspace 在空块开头 → 合并到上一个块
  if (e.key === 'Backspace') {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (range.startOffset === 0 && range.collapsed) {
      const text = (source.textContent || '').replace(/\u200B/g, '');
      if (text === '' && idx > 0) {
        e.preventDefault();
        if (state.editorSession?.document) {
          const blockId = block.dataset.blockId;
          const transaction = state.editorSession
            .createTransaction({ source: 'keyboard' })
            .remove(blockId);
          const result = state.editorSession.apply(transaction);
          state.currentContent = serializeDocument(result.document);
          const visibleBlocks = result.document.blocks.filter(item => !item.attrs?.separator);
          const previous = visibleBlocks[Math.max(0, idx - 1)];
          if (previous) {
            state.selection = createSelection(
              createPosition(previous.id, previous.raw.length),
              createPosition(previous.id, previous.raw.length),
            );
            state.selectionIndex = Math.max(0, idx - 1);
            activeBlockIndex = state.selectionIndex;
          }
          syncIncrementalBlocks(result.changedBlockIds);
          updateWordCount();
          scheduleAutoSave();
          return;
        }
        // 删除当前块
        const container = qs('#block-editor');
        const blockEls = container.querySelectorAll('.block');
        const newIdx = idx - 1;
        blockEls[idx].remove();
        container.querySelectorAll('.block').forEach((el, i) => {
          el.dataset.blockIndex = i;
        });
        hookBlockEvents();
        activeBlockIndex = newIdx;
        // 激活上一个块并移到末尾
        const prevBlock = container.querySelectorAll('.block')[newIdx];
        if (prevBlock) {
          prevBlock.classList.add('active');
          const prevSource = prevBlock.querySelector('.block-source');
          if (prevSource) {
            prevSource.contentEditable = 'true';
            prevSource.focus();
            const sr = document.createRange();
            sr.selectNodeContents(prevSource);
            sr.collapse(false);
            sel.removeAllRanges();
            sel.addRange(sr);
          }
        }
        return;
      }
    }
  }

  // ArrowUp → 激活上一个块（Shift+↑ 是扩选，不走这里）
  if (e.key === 'ArrowUp' && !e.shiftKey) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (range.startOffset === 0 && range.collapsed && idx > 0) {
      e.preventDefault();
      activateBlock(idx - 1);
      return;
    }
  }

  // ArrowDown → 激活下一个块（Shift+↓ 是扩选，不走这里）
  if (e.key === 'ArrowDown' && !e.shiftKey) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const container = qs('#block-editor');
    const blockEls = container.querySelectorAll('.block');
    if (range.endOffset >= (source.textContent || '').length && range.collapsed && idx < blockEls.length - 1) {
      e.preventDefault();
      activateBlock(idx + 1);
      return;
    }
  }
}

function onContainerClick(e) {
  // 点击块编辑器空白区域 → 激活最后一个块
  if (e.target.id !== 'block-editor') return;
  const container = qs('#block-editor');
  const blocks = container.querySelectorAll('.block');
  if (blocks.length > 0) {
    activateBlock(blocks.length - 1);
  }
}

// ============================================================
// 首页（启动画面）
// ============================================================
async function resolveExternalConflictBeforeNavigation() {
  if (!hasExternalConflict(state)) {
    state.externalConflictPath = null;
    return true;
  }
  const choice = await safety.confirmAction({
    title: t('main.externalConflictTitle'),
    message: t('main.externalConflictSwitchMessage'),
    confirmLabel: t('main.saveDraftAsCopy'),
    cancelLabel: t('main.keepDraft'),
  });
  if (!choice) return false;
  await saveCurrentDoc(true);
  return !state.externalConflictPath;
}

async function openDocumentByPath(path, { reader = ReadDocument } = {}) {
  if (!await resolveExternalConflictBeforeNavigation()) return false;
  const content = await reader(path);
  const name = path.split('/').pop().replace(/\\/g, '/').split('/').pop();
  const dir = path.substring(0, path.lastIndexOf('/')) || '/';

  state.docDir = dir;
  state.currentDoc = { name, path, size: content.length, modTime: '' };
  state.currentContent = content;
  state.persistedContent = content;
  state.externalConflictPath = null;
  state.view = 'editor';
  state.isEditor = true;
  state.sidebarCollapsed = false;
  state.expandedDirs.clear();
  try { AddRecentFile(path, name); } catch (e) {}
  try {
    state.docs = (await ListDocuments(dir) || []).filter(d => d.name.endsWith('.md') || d.isDir);
    state.docTree = await ListDocumentTree(dir) || [];
  } catch (e) {
    state.docs = [];
    state.docTree = [];
  }
  expandDocumentParents(path, state.docDir, state.expandedDirs);
  renderEditor();
  return true;
}

// 最近文件按路径记录，文件被移动或删除后点不动。加载时剔除失效条目并清掉记录，
// 点击时仍然失败则给出明确提示，避免“点了没反应”。
function pruneMissingRecentFiles(recentFiles) {
  const existing = [];
  for (const file of recentFiles) {
    if (file.modTime) {
      existing.push(file);
      continue;
    }
    try { RemoveRecentFile(file.path); } catch (e) {}
  }
  return existing;
}

async function openRecentFile(path, itemEl) {
  try {
    return await openDocumentByPath(path, { reader: OpenRecentDocument });
  } catch (error) {
    console.error('打开最近文件失败:', error);
    try { RemoveRecentFile(path); } catch (e) {}
    if (itemEl?.isConnected) itemEl.remove();
    const name = path.split('/').pop() || path;
    showAppToast(t('main.recentFileUnavailable', { name }), { error: true });
    return false;
  }
}

async function loadHomeRecentFiles() {
  const listEl = qs('#home-recent-list');
  if (!listEl) return;
  try {
    const recentFiles = pruneMissingRecentFiles(await ListRecentFiles(8) || []);
    listEl.innerHTML = recentFiles.length > 0
      ? recentFiles.map(file => `
        <button class="home-recent-item" data-path="${escapeHtml(file.path)}">
          <svg data-lucide="file-text" width="14" height="14" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
          <span class="home-recent-name">${escapeHtml(file.name)}</span>
          <span class="home-recent-path">${escapeHtml(file.path)}</span>
        </button>
      `).join('')
      : `<span class="home-recent-empty">${t('main.noRecent')}</span>`;
  } catch (e) {
    listEl.innerHTML = `<span class="home-recent-empty">${t('main.noRecent')}</span>`;
  }
  lucideIcons();
}

function renderHome() {
  state.view = 'home';

  $app.innerHTML = `
    <div class="home-shell app-shell-page home-page">
      <section class="app-panel home-surface" id="home-surface">
        <div class="home-center">
          <header class="home-hero">
            <img class="home-logo" src="${getLogoUrl(getSetting('appearance.logo', DEFAULT_LOGO_ID))}" alt="">
            <p class="home-subtitle">${t('main.homeSubtitle')}</p>
          </header>
          <div class="home-actions">
            <button class="home-pill" id="home-action-new-doc">
              <svg data-lucide="file-plus" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.6"></svg>
              <span>${t('main.newDoc')}</span>
            </button>
            <button class="home-pill" id="home-action-open-file">
              <svg data-lucide="file-up" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.6"></svg>
              <span>${t('main.openFile')}</span>
            </button>
            <button class="home-pill" id="home-action-open-folder">
              <svg data-lucide="folder-open" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.6"></svg>
              <span>${t('main.openWorkspace')}</span>
            </button>
          </div>
          <section class="home-recent-block">
            <h2 class="home-recent-heading">${t('main.recentFiles')}</h2>
            <div class="home-recent-list" id="home-recent-list">
              <span class="home-recent-empty">${t('main.loading')}</span>
            </div>
          </section>
        </div>
        <div class="home-drop-overlay" id="home-drop-overlay" aria-hidden="true">
          <div class="home-drop-indicator">
            <svg data-lucide="file-up" width="28" height="28" stroke="currentColor" fill="none" stroke-width="1.6"></svg>
            <strong>${t('main.homeDropTitle')}</strong>
            <span>${t('main.homeDropHint')}</span>
          </div>
        </div>
      </section>
    </div>
  `;

  lucideIcons();
  hookHomeDropEvents();

  // 首页按钮与命令面板共用同一套动作，省得两边行为漂移
  qs('#home-action-new-doc')?.addEventListener('click', () => { void newDocument(); });
  qs('#home-action-open-file')?.addEventListener('click', () => { void pickDocument(); });
  qs('#home-action-open-folder')?.addEventListener('click', () => { void pickWorkspace(); });

  qs('#home-recent-list')?.addEventListener('click', async event => {
    const item = event.target.closest('.home-recent-item');
    if (!item) return;
    // Cmd/Ctrl + 单击：在独立窗口里打开，首页保持不动
    if ((event.metaKey || event.ctrlKey) && typeof storage.openDocumentWindow === 'function') {
      event.preventDefault();
      try {
        await storage.openDocumentWindow(item.dataset.path);
      } catch (error) {
        showAppToast(t('fileTree.openWindowFailed', { message: error?.message || String(error) }), { error: true });
      }
      return;
    }
    await openRecentFile(item.dataset.path, item);
  });

  void loadHomeRecentFiles();
}

// ============================================================
// 编辑器工作区初始化
// ============================================================
async function initLibrary() {
  state.view = 'editor';
  state.isEditor = true;
  state.currentDoc = null;
  state.currentContent = '';
  state.persistedContent = '';
  state.selection = null;
  state.selectionIndex = null;
  compositionController.cancel();
  state.editorSession = null;
  resetParseResult();

  const docs = await ListDocuments(state.docDir) || [];
  state.docs = docs.filter(d => d.name.endsWith('.md') || d.isDir);
  try {
    state.docTree = await ListDocumentTree(state.docDir) || [];
  } catch (e) {
    state.docTree = [];
  }
  renderEditor();
  saveAppState();
}

// ============================================================
// 编辑器视图
// ============================================================
async function newDocument() {
  if (!await resolveExternalConflictBeforeNavigation()) return;
  state.currentDoc = { id: null, name: `${t('main.untitled')}.md` };
  state.currentContent = '';
  state.persistedContent = '';
  state.externalConflictPath = null;
  state.isDirty = false;
  state.view = 'editor';
  renderEditor();
}

async function pickDocument() {
  try {
    const path = await OpenDocumentFile();
    if (path) await openDocumentByPath(path);
  } catch (error) {
    if (error?.message !== 'canceled') console.error(error);
  }
}

async function pickWorkspace() {
  try {
    if (!await resolveExternalConflictBeforeNavigation()) return;
    const dir = await SelectDocumentDir();
    if (!dir) return;
    state.docDir = dir;
    state.docs = (await ListDocuments(dir) || []).filter(d => d.name.endsWith('.md') || d.isDir);
    state.docTree = await ListDocumentTree(dir) || [];
    state.view = 'editor';
    renderEditor();
  } catch (error) {
    if (error?.message !== 'canceled') console.error(error);
  }
}

async function openEditor(doc) {
  if (doc?.path !== state.currentDoc?.path &&
      !await resolveExternalConflictBeforeNavigation()) return false;
  state.currentDoc = doc;
  state.externalConflictPath = null;
  state.view = 'editor';
  state.isEditor = true;
  state.selection = null;
  state.selectionIndex = null;
  compositionController.cancel();
  state.editorSession = null;
  resetParseResult();

  if (doc.path) {
    try {
      state.currentContent = await ReadDocument(doc.path);
      state.persistedContent = state.currentContent;
    } catch (e) {
      state.currentContent = '';
      state.persistedContent = '';
    }
    // 记录最近打开文件
    try { AddRecentFile(doc.path, doc.name); } catch (e) {}
    // 打开某个文档时自动展开其所在的所有父级目录
    expandDocumentParents(doc.path, state.docDir, state.expandedDirs);
  }

  renderEditor();
  saveAppState();
  return true;
}

async function openDroppedFiles(paths) {
  hideHomeDropIndicator();
  const markdownPath = (paths || []).find(path => /\.(md|markdown)$/i.test(path));
  if (!markdownPath) {
    if (paths?.length) showAppToast(t('main.dropUnsupported'), { error: true });
    return;
  }
  try {
    if (!await resolveExternalConflictBeforeNavigation()) return false;
    await saveCurrentDoc();
    if (state.isDirty) return false;
    const document = await AcceptDroppedDocument(markdownPath);
    const dir = markdownPath.substring(0, markdownPath.lastIndexOf('/')) || '/';
    state.docDir = dir;
    state.expandedDirs.clear();
    try {
      state.docs = (await ListDocuments(dir) || []).filter(item => item.name.endsWith('.md') || item.isDir);
      state.docTree = await ListDocumentTree(dir) || [];
    } catch (error) {
      state.docs = [];
      state.docTree = [];
    }
    const opened = await openEditor(document);
    if (opened) showAppToast(t('main.dropOpened', { name: document.name }));
    return opened;
  } catch (error) {
    showAppToast(t('main.dropFailed', { message: error?.message || error }), { error: true });
    return false;
  }
}

async function openBrowserDroppedFiles(files) {
  hideHomeDropIndicator();
  const markdownFile = [...(files || [])].find(file => /\.(md|markdown)$/i.test(file.name || ''));
  if (!markdownFile) {
    if (files?.length) showAppToast(t('main.dropUnsupported'), { error: true });
    return;
  }
  try {
    if (!await resolveExternalConflictBeforeNavigation()) return false;
    await saveCurrentDoc();
    if (state.isDirty) return false;
    const document = await storage.acceptBrowserDroppedDocument?.(markdownFile);
    if (!document) throw new Error('Browser file drop is unavailable');
    const dir = document.path.substring(0, document.path.lastIndexOf('/')) || '/';
    state.docDir = dir;
    state.expandedDirs.clear();
    state.docs = [{ ...document, isDir: false }];
    state.docTree = [{ ...document, isDir: false }];
    const opened = await openEditor(document);
    if (opened) showAppToast(t('main.dropOpened', { name: document.name }));
    return opened;
  } catch (error) {
    showAppToast(t('main.dropFailed', { message: error?.message || error }), { error: true });
    return false;
  }
}

let homeDropDepth = 0;

function setHomeDropIndicator(active) {
  qs('#home-surface')?.classList.toggle('is-dragging-file', active);
  qs('#home-drop-overlay')?.classList.toggle('visible', active);
  qs('#home-drop-overlay')?.setAttribute('aria-hidden', String(!active));
}

function hideHomeDropIndicator() {
  homeDropDepth = 0;
  setHomeDropIndicator(false);
}

function hookHomeDropEvents() {
  const zone = qs('#home-surface');
  if (!zone) return;
  const hasFiles = event => [...(event.dataTransfer?.types || [])].includes('Files');

  zone.addEventListener('dragenter', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    homeDropDepth += 1;
    setHomeDropIndicator(true);
  });
  zone.addEventListener('dragover', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setHomeDropIndicator(true);
  });
  zone.addEventListener('dragleave', event => {
    if (!hasFiles(event)) return;
    homeDropDepth = Math.max(0, homeDropDepth - 1);
    if (homeDropDepth === 0) setHomeDropIndicator(false);
  });
  zone.addEventListener('drop', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    hideHomeDropIndicator();
    if (isBrowserMode()) {
      void openBrowserDroppedFiles(event.dataTransfer?.files);
    }
  });
}

function exportDropdownHtml(id, extraClass = '') {
  return `
    <div class="export-dropdown ${extraClass} hidden" id="${id}">
      <button class="export-item" data-format="png"><svg data-lucide="image" width="14" height="14" stroke="currentColor" fill="none" stroke-width="1.5"></svg><span>${t('main.export.png')}</span></button>
      <button class="export-item" data-format="pdf"><svg data-lucide="file-text" width="14" height="14" stroke="currentColor" fill="none" stroke-width="1.5"></svg><span>${t('main.export.pdf')}</span></button>
      <button class="export-item" data-format="html"><svg data-lucide="code" width="14" height="14" stroke="currentColor" fill="none" stroke-width="1.5"></svg><span>${t('main.export.html')}</span></button>
      <button class="export-item" data-format="docx"><svg data-lucide="file-type" width="14" height="14" stroke="currentColor" fill="none" stroke-width="1.5"></svg><span>${t('main.export.docx')}</span></button>
      <button class="export-item" data-format="txt"><svg data-lucide="align-left" width="14" height="14" stroke="currentColor" fill="none" stroke-width="1.5"></svg><span>${t('main.export.txt')}</span></button>
    </div>
  `;
}

/**
 * 写作视图下拉：专注 / 打字机 / 只读。
 * 三个都只是 UI 状态（藏侧栏、暗化别的块、光标行居中、禁止编辑），不碰文档模型。
 */
function viewModeDropdownHtml() {
  const item = (mode, icon, labelKey, hintKey) => `
    <button class="export-item view-mode-item" type="button" data-view-mode="${mode}" aria-pressed="${state.viewModes?.[mode] ? 'true' : 'false'}">
      <svg data-lucide="${icon}" width="14" height="14" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
      <span class="view-mode-label">${t(labelKey)}</span>
      <span class="view-mode-check">${state.viewModes?.[mode] ? '✓' : ''}</span>
      <span class="view-mode-hint">${t(hintKey)}</span>
    </button>`;
  return `
    <div class="export-dropdown export-dropdown-up hidden" id="view-mode-dropdown">
      ${item('focus', 'target', 'main.viewMode.focus', 'main.viewMode.focusHint')}
      ${item('typewriter', 'align-center', 'main.viewMode.typewriter', 'main.viewMode.typewriterHint')}
      ${item('readOnly', 'lock', 'main.viewMode.readOnly', 'main.viewMode.readOnlyHint')}
    </div>`;
}

// 底部状态栏的字数按钮 + 点击展开的统计面板
function wordStatsHtml(stats) {
  const row = (id, key, labelKey) => `
                <div class="word-stats-row">
                  <dt data-i18n="${labelKey}">${t(labelKey)}</dt>
                  <dd id="${id}">${formatStatNumber(stats?.[key])}</dd>
                </div>`;
  return `
          <div class="word-stats-wrapper">
            <button class="word-stats-button" id="btn-word-stats" type="button" aria-haspopup="true" aria-expanded="false" title="${t('main.stats.title')}" data-i18n-title="main.stats.title">
              <span id="word-stats-label">${t('main.wordCount', { count: formatStatNumber(stats?.words) })}</span>
            </button>
            <div class="word-stats-panel hidden" id="word-stats-panel" role="dialog" aria-label="${t('main.stats.title')}">
              <div class="word-stats-heading" data-i18n="main.stats.title">${t('main.stats.title')}</div>
              <dl class="word-stats-list">
                ${row('stat-words', 'words', 'main.stats.words')}
                ${row('stat-characters', 'characters', 'main.stats.characters')}
                ${row('stat-characters-no-spaces', 'charactersNoSpaces', 'main.stats.charactersNoSpaces')}
                ${row('stat-characters-no-punctuation', 'charactersNoPunctuation', 'main.stats.charactersNoPunctuation')}
                ${row('stat-lines', 'lines', 'main.stats.lines')}
              </dl>
            </div>
          </div>`;
}

// 根据路径在文件树中查找文档节点
function renderEditor() {
  closeFindReplace({ restoreFocus: false });
  disposeWorkspacePanel?.();
  disposeWorkspacePanel = null;
  workspacePanel = 'files';
  currentSidebarView = 'filetree';
  const name = state.currentDoc ? fileNameWithoutExt(state.currentDoc.name) : t('main.untitled');
  const stats = computeStats(state.currentContent || '');
  const hasDoc = !!state.currentDoc;

  // 底部状态栏左下角的侧栏开关（有文档 / 无文档 共用，位置固定）
  const sidebarToggleHtml = `
          <button class="sidebar-icon${state.sidebarCollapsed ? '' : ' is-active'}" id="btn-toggle-panel" type="button" title="${t('main.toggleSidebar')}" data-i18n-title="main.toggleSidebar" aria-pressed="${state.sidebarCollapsed ? 'false' : 'true'}">
            <svg data-lucide="panel-left" width="15" height="15" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
          </button>`;

  // Build file tree (recursive from state.docTree)
  const fileTreeHtml = buildFileTreeHtml(state.docTree, 0);
  const hasWorkspaceDirectory = Boolean(state.docDir && state.docDir !== '/demo-docs');

  // Build right panel content
  let rightPanelHtml;
  if (hasDoc) {
    rightPanelHtml = `
      <header class="app-panel editor-titlebar" id="editor-view-titlebar">
        <div class="editor-titlebar-document">
          <div class="editor-document-copy">
            <span class="editor-document-name" id="editor-title">${escapeHtml(name)}.md${state.isDirty ? ' *' : ''}</span>
          </div>
        </div>
      </header>
      <section class="external-conflict-bar${state.externalConflictPath === state.currentDoc?.path ? '' : ' hidden'}" id="external-conflict-bar" role="alert">
        <span class="external-conflict-message">${t('main.externalConflictBarMessage')}</span>
        <span class="external-conflict-actions">
          <button class="btn-secondary" type="button" id="btn-conflict-reload">${t('main.reloadExternalVersion')}</button>
          <button class="btn-primary" type="button" id="btn-conflict-save-copy">${t('main.saveDraftAsCopy')}</button>
        </span>
      </section>

      <div class="editor-content" id="editor-scroll">
        <div class="app-panel editor-paper" id="editor-paper">
          <div id="block-editor">
            ${buildBlockEditorHtml(state.currentContent || '')}
          </div>
        </div>
        <textarea class="app-panel editor-source" id="editor-source" spellcheck="false">${escapeHtml(state.currentContent || '')}</textarea>
      </div>

      <footer class="app-panel editor-statusbar statusbar">
        <div class="statusbar-left">
          ${sidebarToggleHtml}
        </div>
        <div class="statusbar-right">
          ${wordStatsHtml(stats)}
          <span class="statusbar-divider">|</span>
          <button class="sidebar-icon" id="mode-indicator" type="button" title="${state.sourceMode ? t('main.mode.source') : t('main.mode.preview')}" data-i18n-title="${state.sourceMode ? 'main.mode.source' : 'main.mode.preview'}">
            <svg data-lucide="${state.sourceMode ? 'code' : 'eye'}" width="15" height="15" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
          </button>
          <div class="editor-titlebar-actions">
            <div class="export-wrapper" id="view-mode-wrapper">
              <button class="sidebar-icon" id="btn-view-mode" type="button" title="${t('main.viewMode')}" data-i18n-title="main.viewMode">
                <svg data-lucide="target" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
              </button>
              ${viewModeDropdownHtml()}
            </div>
            <button class="sidebar-icon" id="btn-history" title="${t('main.history')}">
              <svg data-lucide="history" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
            </button>
            <button class="sidebar-icon" id="btn-delete-doc" title="${t('main.delete')}">
              <svg data-lucide="trash-2" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
            </button>
            <div class="export-wrapper" id="export-wrapper">
              <button class="sidebar-icon" id="btn-export" data-export-button title="${t('main.export')}">
                <svg data-lucide="download" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
              </button>
              ${exportDropdownHtml('export-dropdown', 'export-dropdown-up')}
            </div>
          </div>
        </div>
      </footer>`;
  } else {
    // 无文档时的欢迎面板
    rightPanelHtml = `
      <div class="app-panel welcome-panel" id="welcome-panel">
        <div class="welcome-panel-inner welcome-dashboard">
          ${brandHeroHtml(getSetting('appearance.logo', DEFAULT_LOGO_ID))}
          <div class="welcome-action-grid" id="welcome-panel-actions">
            <button class="welcome-dashboard-action welcome-dashboard-action-primary" id="wp-new-doc">
              <span class="welcome-dashboard-icon">
                <svg data-lucide="file-plus" width="18" height="18" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
              </span>
              <span class="welcome-dashboard-copy">
                <strong>${t('main.newDoc')}</strong>
                <small>${t('main.newDocHint')}</small>
              </span>
            </button>
            <button class="welcome-dashboard-action" id="wp-open-file">
              <span class="welcome-dashboard-icon">
                <svg data-lucide="file-up" width="18" height="18" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
              </span>
              <span class="welcome-dashboard-copy">
                <strong>${t('main.openFile')}</strong>
                <small>${t('main.openFileHint')}</small>
              </span>
            </button>
            <button class="welcome-folder-action" id="wp-open-folder">
              <svg data-lucide="folder-open" width="18" height="18" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
              <span>
                <strong>${t('main.openFolder')}</strong>
                <small>${t('main.openFolderHint')}</small>
              </span>
              <svg class="welcome-folder-arrow" data-lucide="chevron-right" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
            </button>
          </div>
        </div>
      </div>

      <footer class="app-panel editor-statusbar statusbar">
        <div class="statusbar-left">
          ${sidebarToggleHtml}
        </div>
      </footer>`;
  }

  $app.innerHTML = `
    <div class="view-shell" id="editor-view">
      <div class="editor-body" style="--editor-sidebar-width:${state.sidebarCollapsed ? 0 : state.sidebarWidth}px">
        <!-- 文件树侧栏（含独立顶部标题栏） -->
        <aside class="app-panel editor-sidebar-panel file-tree ${state.sidebarCollapsed ? 'collapsed' : ''} ${hasWorkspaceDirectory ? '' : 'workspace-empty'}" id="file-tree-container">
          <header class="sidebar-titlebar with-traffic-lights">
            <div class="sidebar-header">
              <span class="sidebar-app-name" id="sidebar-title"></span>
            </div>
          </header>
          <nav class="workspace-nav workspace-nav-primary" aria-label="文档导航">
            <button class="workspace-nav-item active" type="button" data-workspace-nav="files">
              <svg data-lucide="folder" width="15" height="15"></svg>
              <span data-i18n="main.nav.files">${t('main.nav.files')}</span>
            </button>
            <button class="workspace-nav-item" type="button" data-workspace-nav="outline">
              <svg data-lucide="list" width="15" height="15"></svg>
              <span data-i18n="main.nav.outline">${t('main.nav.outline')}</span>
            </button>
          </nav>
          <div class="sidebar-document-context" id="sidebar-document-context">
            <div class="sidebar-context-header">
              <div class="sidebar-context-title">
                <span class="sidebar-section-kicker" id="sidebar-section-kicker">FILES</span>
                <span class="sidebar-section-title" id="sidebar-section-title" data-i18n="main.files">${t('main.files')}</span>
              </div>
              <button class="sidebar-icon" id="sidebar-search-btn" title="${t('main.search')}" data-i18n-title="main.search">
                <svg data-lucide="search" width="15" height="15" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
              </button>
              <button class="sidebar-icon" id="sidebar-new-file-btn" title="${t('fileTree.newFile')}" data-i18n-title="fileTree.newFile">
                <svg data-lucide="file-plus" width="15" height="15" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
              </button>
            </div>
            <div class="sidebar-search hidden" id="sidebar-search">
              <svg data-lucide="search" width="14" height="14" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
              <input type="text" class="sidebar-search-input" id="sidebar-search-input" placeholder="${t('main.searchContent')}" data-i18n-placeholder="main.searchContent" />
            </div>
            <div class="sidebar-search-results hidden" id="sidebar-search-results"></div>
            <nav class="file-tree-nav" id="file-tree-nav">
              ${fileTreeHtml || `<div class="sidebar-empty">${t('main.openFolder')}</div>`}
            </nav>
            <div class="file-tree-outline hidden" id="file-tree-outline">
              <div class="outline-list" id="outline-list"></div>
            </div>
          </div>
          <nav class="workspace-nav workspace-nav-footer" aria-label="应用导航">
            <button class="workspace-nav-item" type="button" data-workspace-nav="settings">
              <svg data-lucide="settings" width="15" height="15"></svg>
              <span data-i18n="main.nav.settings">${t('main.nav.settings')}</span>
            </button>
          </nav>
        </aside>

        <!-- 文件树与正文区之间的拖拽把手 -->
        <div class="panel-resizer editor-sidebar-resizer" id="sidebar-resizer" title="${t('main.dragSidebar')}"></div>

        <!-- 写作区 -->
        <div class="editor-writing-area">
          <div class="editor-document-view" id="editor-document-view">
            ${rightPanelHtml}
          </div>
          <div class="editor-workspace-host hidden" id="editor-workspace-host"></div>
        </div>
      </div>
    </div>
  `;

  lucideIcons();
  hookEditorEvents();
  updateExportPluginState();
  requestAnimationFrame(() => fileTree.revealActiveFileInTree());
  updateTitleDirty();

  if (hasDoc) {
    hookBlockEvents();
    restoreBlockSelection();
    scheduleMathDecorate();
    const parseResult = getLastParseResult();
    const blockEditor = qs('#block-editor');
    if (blockEditor) {
      blockEditor.dataset.parserStrategy = parseResult?.strategy || 'unknown';
      blockEditor.classList.toggle(
        'large-document',
        (parseResult?.document?.blocks?.length || 0) > 200,
      );
      if (parseResult?.error) {
        blockEditor.dataset.parserFallback = String(parseResult.error.message || parseResult.error);
      }
    }
    if (parseResult?.document) {
      const modelMarkdown = serializeDocument(parseResult.document);
      if (!state.editorSession || modelMarkdown !== state.currentContent) {
        state.editorSession = createEditorSession(parseResult.document, state.selection);
      }
      if (blockEditor) {
        blockEditor.dataset.sessionReady = String(Boolean(state.editorSession));
      }
    }

    // 处理源码模式初始状态
    if (state.sourceMode) {
      const paper = qs('#editor-paper');
      const sourceEditor = qs('#editor-source');
      if (paper) paper.style.display = 'none';
      if (sourceEditor) {
        sourceEditor.style.display = 'block';
        autoResizeTextarea(sourceEditor);
        sourceEditor.focus();
      }
    }

    // Focus the editor
    setTimeout(() => {
      if (state.sourceMode) {
        const se = qs('#editor-source');
        if (se) { se.focus(); autoResizeTextarea(se); }
      } else {
        const active = qs('#block-editor .block.active .block-rendered');
        if (active) active.focus();
      }
    }, 100);
  } else {
    // 欢迎面板事件 + 加载最近文件
    hookWelcomePanelEvents();
    loadWelcomePanelRecentFiles();
  }
}

// ============================================================
// 欢迎面板（无文档打开时显示在右侧）
// ============================================================
async function loadWelcomePanelRecentFiles() {
  const listEl = qs('#welcome-panel-recent-list');
  if (!listEl) return;
  try {
    const recentFiles = pruneMissingRecentFiles(await ListRecentFiles(15) || []);
    if (recentFiles.length > 0) {
      listEl.innerHTML = recentFiles.map(f => `
        <button class="welcome-panel-recent-item" data-path="${escapeHtml(f.path)}">
          <svg data-lucide="file-text" width="14" height="14" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
          <span class="welcome-panel-recent-name">${escapeHtml(f.name)}</span>
          <span class="welcome-panel-recent-path">${escapeHtml(f.path)}</span>
        </button>
      `).join('');
    } else {
      listEl.innerHTML = `
        <div class="welcome-recent-empty">
          <svg data-lucide="file-text" width="18" height="18" stroke="currentColor" fill="none" stroke-width="1.5"></svg>
          <strong>${t('main.noRecent')}</strong>
          <span>${t('main.noRecentHint')}</span>
        </div>
      `;
    }
    lucideIcons();
  } catch (e) {
    listEl.innerHTML = `<span class="welcome-panel-recent-empty">${t('main.noRecent')}</span>`;
  }
}

function hookWelcomePanelEvents() {
  const btn = qs('#wp-new-doc');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    if (!await resolveExternalConflictBeforeNavigation()) return;
    state.currentDoc = { id: null, name: `${t('main.untitled')}.md` };
    state.currentContent = '';
    state.persistedContent = '';
    state.externalConflictPath = null;
    state.isDirty = false;
    renderEditor();
  });

  const btnFile = qs('#wp-open-file');
  if (btnFile) {
    btnFile.addEventListener('click', async () => {
      try {
        const path = await OpenDocumentFile();
        if (path) await openDocumentByPath(path);
      } catch (e) { if (e && e.message !== 'canceled') console.error(e); }
    });
  }

  const btnFolder = qs('#wp-open-folder');
  if (btnFolder) {
    btnFolder.addEventListener('click', async () => {
      try {
        if (!await resolveExternalConflictBeforeNavigation()) return;
        const dir = await SelectDocumentDir();
        if (dir) {
          state.docDir = dir;
          state.docs = (await ListDocuments(dir) || []).filter(d => d.name.endsWith('.md') || d.isDir);
          state.docTree = (await ListDocumentTree(dir) || []);
          renderEditor();
        }
      } catch (e) { if (e && e.message !== 'canceled') console.error(e); }
    });
  }

  // 最近文件点击
  qs('#welcome-panel-recent-list')?.addEventListener('click', async (e) => {
    const item = e.target.closest('.welcome-panel-recent-item');
    if (!item) return;
    await openRecentFile(item.dataset.path, item);
  });
}

// ============================================================
// 编辑器事件绑定
// ============================================================
let autoSaveTimer = null;
let findReplaceSession = null;

let currentSidebarView = 'filetree';
let workspacePanel = 'files';
let disposeWorkspacePanel = null;
let editorDocumentEventsBound = false;

function toggleSidebarPanel() {
  state.sidebarCollapsed = !state.sidebarCollapsed;
  const container = qs('#file-tree-container');
  if (state.sidebarCollapsed) {
    container?.classList.add('collapsed');
    applySidebarWidth(0);
  } else {
    container?.classList.remove('collapsed');
    if (state.sidebarWidth < SIDEBAR_MIN_WIDTH) state.sidebarWidth = SIDEBAR_DEFAULT_WIDTH;
    applySidebarWidth(state.sidebarWidth);
  }
  syncSidebarToggleState();
}

function updateSidebarView() {
  const tree = qs('#file-tree-nav');
  const outline = qs('#file-tree-outline');
  const sectionTitle = qs('#sidebar-section-title');
  const sectionKicker = qs('#sidebar-section-kicker');
  const searchBtn = qs('#sidebar-search-btn');
  const newFileBtn = qs('#sidebar-new-file-btn');

  if (currentSidebarView === 'filetree') {
    tree?.classList.remove('hidden');
    outline?.classList.add('hidden');
    searchBtn?.classList.remove('icon-placeholder');
    newFileBtn?.classList.remove('hidden');
    if (sectionKicker) sectionKicker.textContent = 'FILES';
    if (sectionTitle) sectionTitle.textContent = t('main.files');
  } else {
    tree?.classList.add('hidden');
    outline?.classList.remove('hidden');
    searchBtn?.classList.add('icon-placeholder');
    newFileBtn?.classList.add('hidden');
    if (sectionKicker) sectionKicker.textContent = 'OUTLINE';
    if (sectionTitle) sectionTitle.textContent = t('main.outline');
    generateOutline();
  }
  // Hide search when switching views
  closeSearch();
}

function setWorkspacePanel(panel) {
  disposeWorkspacePanel?.();
  disposeWorkspacePanel = null;
  workspacePanel = panel;
  document.querySelectorAll('[data-workspace-nav]').forEach(item => {
    item.classList.toggle('active', item.dataset.workspaceNav === panel);
  });

  const documentContext = qs('#sidebar-document-context');
  const documentView = qs('#editor-document-view');
  const workspaceHost = qs('#editor-workspace-host');
  if (!documentView || !workspaceHost) return;

  if (panel === 'files' || panel === 'outline') {
    currentSidebarView = panel === 'files' ? 'filetree' : 'outline';
    documentContext?.classList.remove('hidden');
    documentView.classList.remove('hidden');
    workspaceHost.classList.add('hidden');
    workspaceHost.innerHTML = '';
    updateSidebarView();
    return;
  }

  documentContext?.classList.add('hidden');
  documentView.classList.add('hidden');
  workspaceHost.classList.remove('hidden');
  workspaceHost.innerHTML = '';

  if (panel === 'settings') {
    void openSettingsModal({
      container: workspaceHost,
      onClose: () => {
        setWorkspacePanel('files');
        renderEditor();
      },
    }).then(handle => {
      if (workspacePanel === 'settings') {
        disposeWorkspacePanel = () => handle?.dispose?.();
      }
    });
    return;
  }

}

function ensureFindReplacePanel() {
  const host = qs('#editor-document-view');
  if (!host) return null;
  let panel = qs('#find-replace-panel');
  if (panel) return panel;

  host.insertAdjacentHTML('beforeend', `
    <section class="find-replace-panel" id="find-replace-panel" aria-label="${t('find.query')} / ${t('find.replace')}">
      <div class="find-replace-row">
        <button class="find-replace-case" type="button" data-find-case title="${t('find.case')}" aria-pressed="false">Aa</button>
        <button class="find-replace-case" type="button" data-find-word title="${t('find.wholeWord')}" aria-pressed="false">ab</button>
        <button class="find-replace-case" type="button" data-find-regex title="${t('find.regex')}" aria-pressed="false">.*</button>
        <input class="find-replace-input" data-find-query type="text" placeholder="${t('find.query')}" autocomplete="off" spellcheck="false">
        <span class="find-replace-count" data-find-count>0 / 0</span>
        <button class="find-replace-icon" type="button" data-find-prev title="${t('find.previous')}" aria-label="${t('find.previous')}">
          <svg data-lucide="chevron-up" width="15" height="15"></svg>
        </button>
        <button class="find-replace-icon" type="button" data-find-next title="${t('find.next')}" aria-label="${t('find.next')}">
          <svg data-lucide="chevron-down" width="15" height="15"></svg>
        </button>
        <button class="find-replace-icon" type="button" data-find-close title="${t('common.close')}" aria-label="${t('common.close')}">
          <svg data-lucide="x" width="15" height="15"></svg>
        </button>
      </div>
      <div class="find-replace-row find-replace-replace-row hidden" data-find-replace-controls>
        <input class="find-replace-input" data-find-replacement type="text" placeholder="${t('find.replacement')}" autocomplete="off" spellcheck="false">
        <button class="find-replace-action" type="button" data-find-replace>${t('find.replace')}</button>
        <button class="find-replace-action" type="button" data-find-replace-all>${t('find.replaceAll')}</button>
      </div>
    </section>
  `);

  panel = qs('#find-replace-panel');
  panel.addEventListener('input', event => {
    if (!findReplaceSession) return;
    if (event.target.matches('[data-find-query]')) {
      findReplaceSession.query = event.target.value;
      refreshFindReplaceMatches({ resetIndex: true });
      return;
    }
    if (event.target.matches('[data-find-replacement]')) {
      findReplaceSession.replacement = event.target.value;
    }
  });

  panel.addEventListener('click', event => {
    if (event.target.closest('[data-find-close]')) {
      closeFindReplace();
      return;
    }
    if (event.target.closest('[data-find-case]')) {
      if (!findReplaceSession) return;
      findReplaceSession.caseSensitive = !findReplaceSession.caseSensitive;
      refreshFindReplaceMatches({ resetIndex: true });
      return;
    }
    if (event.target.closest('[data-find-word]')) {
      if (!findReplaceSession) return;
      findReplaceSession.wholeWord = !findReplaceSession.wholeWord;
      refreshFindReplaceMatches({ resetIndex: true });
      return;
    }
    if (event.target.closest('[data-find-regex]')) {
      if (!findReplaceSession) return;
      findReplaceSession.regex = !findReplaceSession.regex;
      refreshFindReplaceMatches({ resetIndex: true });
      return;
    }
    if (event.target.closest('[data-find-prev]')) {
      moveFindMatch(-1);
      return;
    }
    if (event.target.closest('[data-find-next]')) {
      moveFindMatch(1);
      return;
    }
    if (event.target.closest('[data-find-replace-all]')) {
      replaceAllFindMatches();
      return;
    }
    if (event.target.closest('[data-find-replace]')) {
      replaceCurrentFindMatch();
    }
  });

  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeFindReplace();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if ((event.metaKey || event.ctrlKey) && findReplaceSession?.replaceMode) {
      replaceAllFindMatches();
    } else if (event.altKey && findReplaceSession?.replaceMode) {
      replaceCurrentFindMatch();
    } else {
      moveFindMatch(event.shiftKey ? -1 : 1);
    }
  });

  lucideIcons();
  return panel;
}

function openFindReplace({ replace = false } = {}) {
  if (!state.currentDoc || state.view !== 'editor') return;
  const panel = ensureFindReplacePanel();
  if (!panel) return;

  if (!findReplaceSession) {
    findReplaceSession = {
      query: '',
      replacement: '',
      caseSensitive: false,
      wholeWord: false,
      regex: false,
      matches: [],
      index: 0,
      replaceMode: replace,
    };
  } else {
    findReplaceSession.replaceMode = replace;
  }

  panel.classList.remove('hidden');
  const replaceControls = panel.querySelector('[data-find-replace-controls]');
  replaceControls?.classList.toggle('hidden', !findReplaceSession.replaceMode);
  refreshFindReplaceMatches({ resetIndex: true });

  const focusTarget = findReplaceSession.replaceMode
    ? panel.querySelector('[data-find-replacement]')
    : panel.querySelector('[data-find-query]');
  focusTarget?.focus();
  focusTarget?.select();
}

function closeFindReplace({ restoreFocus = true } = {}) {
  const panel = qs('#find-replace-panel');
  panel?.remove();
  findReplaceSession = null;
  if (!restoreFocus) return;
  if (state.sourceMode) {
    qs('#editor-source')?.focus();
    return;
  }
  const activeBlock = qs('#block-editor .block.active .block-rendered');
  if (activeBlock instanceof HTMLElement) activeBlock.focus();
}

function refreshFindReplaceMatches({ resetIndex = false } = {}) {
  if (!findReplaceSession) return;
  const { query, caseSensitive, wholeWord, regex } = findReplaceSession;
  const options = { caseSensitive, wholeWord, regex };
  const matches = [];

  if (query) {
    if (state.sourceMode) {
      const source = qs('#editor-source');
      for (const match of findTextMatches(source?.value || '', query, options)) {
        matches.push({ ...match, kind: 'source' });
      }
    } else if (state.editorSession?.document) {
      for (const block of state.editorSession.document.blocks) {
        for (const match of findTextMatches(block.raw, query, options)) {
          matches.push({ ...match, kind: 'block', blockId: block.id });
        }
      }
    }
  }

  findReplaceSession.matches = matches;
  if (resetIndex) findReplaceSession.index = 0;
  if (matches.length === 0) findReplaceSession.index = 0;
  if (findReplaceSession.index >= matches.length) findReplaceSession.index = matches.length - 1;
  updateFindReplaceUi();
}

function updateFindReplaceUi() {
  const panel = qs('#find-replace-panel');
  if (!panel || !findReplaceSession) return;
  const count = panel.querySelector('[data-find-count]');
  const queryInput = panel.querySelector('[data-find-query]');
  const regexBroken = findReplaceSession.regex && !isValidRegex(findReplaceSession.query);
  const hasMatches = findReplaceSession.matches.length > 0;
  const position = hasMatches ? findReplaceSession.index + 1 : 0;
  if (count) {
    count.textContent = regexBroken
      ? t('find.invalidRegex')
      : `${position} / ${findReplaceSession.matches.length}`;
    count.classList.toggle('is-error', regexBroken);
  }
  queryInput?.classList.toggle('is-error', regexBroken);
  for (const [selector, key] of [['[data-find-case]', 'caseSensitive'], ['[data-find-word]', 'wholeWord'], ['[data-find-regex]', 'regex']]) {
    const button = panel.querySelector(selector);
    button?.classList.toggle('active', Boolean(findReplaceSession[key]));
    button?.setAttribute('aria-pressed', String(Boolean(findReplaceSession[key])));
  }
  panel.querySelectorAll('[data-find-prev], [data-find-next], [data-find-replace], [data-find-replace-all]')
    .forEach(button => { button.disabled = !hasMatches; });
}

function moveFindMatch(direction) {
  if (!findReplaceSession) return;
  refreshFindReplaceMatches();
  const matches = findReplaceSession.matches;
  if (!matches.length) return;
  findReplaceSession.index = (findReplaceSession.index + direction + matches.length) % matches.length;
  updateFindReplaceUi();
  focusFindMatch(matches[findReplaceSession.index]);
}

function focusFindMatch(match) {
  if (!match) return;
  if (match.kind === 'source' || state.sourceMode) {
    const source = qs('#editor-source');
    if (!source) return;
    source.focus();
    source.setSelectionRange(match.start, match.end);
    return;
  }

  const root = qs('#block-editor');
  if (!root) return;
  const block = [...root.querySelectorAll('.block')]
    .find(element => element.dataset.blockId === match.blockId);
  if (!block) return;
  const index = Number(block.dataset.blockIndex);
  if (Number.isInteger(index) && index !== activeBlockIndex) activateBlock(index);
  const rendered = block.querySelector('.block-rendered[contenteditable="true"]');
  if (rendered) {
    rendered.focus();
    setContentEditableSelection(rendered, match.start, match.end);
    rendered.scrollIntoView({ block: 'center' });
    return;
  }
  const source = block.querySelector('.block-source');
  if (!source) return;
  source.focus();
  setContentEditableSelection(source, match.start, match.end);
  source.scrollIntoView({ block: 'center' });
}

function setContentEditableSelection(root, start, end) {
  // 跨块扩选期间插入点是「被接管」的：重渲染/恢复选区把光标拽回块首会让扩选原地打转
  if (blockRangeSession) return;
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  let offset = 0;
  let startNode = null;
  let startOffset = 0;
  let endNode = null;
  let endOffset = 0;

  while (node) {
    const length = node.textContent?.length || 0;
    if (!startNode && start <= offset + length) {
      startNode = node;
      startOffset = Math.max(0, start - offset);
    }
    if (!endNode && end <= offset + length) {
      endNode = node;
      endOffset = Math.max(0, end - offset);
      break;
    }
    offset += length;
    node = walker.nextNode();
  }

  if (!startNode || !endNode) {
    range.selectNodeContents(root);
    range.collapse(false);
  } else {
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

function replaceCurrentFindMatch() {
  if (!findReplaceSession) return;
  refreshFindReplaceMatches();
  const match = findReplaceSession.matches[findReplaceSession.index];
  if (!match) return;
  const replacement = findReplaceSession.replacement;

  if (match.kind === 'source' || state.sourceMode) {
    const source = qs('#editor-source');
    if (!source) return;
    source.value = replaceTextRange(source.value, match, replacement);
    state.currentContent = source.value;
    state.isDirty = true;
    autoResizeTextarea(source);
    updateWordCount();
    scheduleAutoSave();
    refreshFindReplaceMatches();
    if (findReplaceSession.matches.length) {
      setTimeout(() => focusFindMatch(findReplaceSession.matches[findReplaceSession.index]), 0);
    }
    return;
  }

  const session = state.editorSession;
  const block = session?.document?.getBlock(match.blockId);
  if (!session || !block) return;
  const nextRaw = replaceTextRange(block.raw, match, replacement);
  const transaction = session.createTransaction({ source: 'find-replace' }).replace(block.id, nextRaw);
  const result = session.apply(transaction);
  const caret = match.start + replacementText(match, replacement).length;
  session.selection = createSelection(
    createPosition(block.id, caret),
    createPosition(block.id, caret),
  );
  state.selection = session.selection;
  state.currentContent = serializeDocument(result.document);
  state.isDirty = true;
  syncIncrementalBlocks(result.changedBlockIds);
  updateWordCount();
  scheduleAutoSave();
  refreshFindReplaceMatches();
  if (findReplaceSession.matches.length) {
    const nextIndex = Math.min(findReplaceSession.index, findReplaceSession.matches.length - 1);
    findReplaceSession.index = nextIndex;
    updateFindReplaceUi();
    setTimeout(() => focusFindMatch(findReplaceSession.matches[nextIndex]), 0);
  }
}

function replaceAllFindMatches() {
  if (!findReplaceSession) return;
  refreshFindReplaceMatches();
  const { query, replacement, caseSensitive, wholeWord, regex, matches } = findReplaceSession;
  if (!query || !matches.length) return;

  if (state.sourceMode) {
    const source = qs('#editor-source');
    if (!source) return;
    const result = replaceAllText(source.value, query, replacement, { caseSensitive, wholeWord, regex });
    if (!result.count) return;
    source.value = result.text;
    state.currentContent = source.value;
    state.isDirty = true;
    autoResizeTextarea(source);
    updateWordCount();
    scheduleAutoSave();
    refreshFindReplaceMatches({ resetIndex: true });
    return;
  }

  const session = state.editorSession;
  if (!session) return;
  const grouped = new Map();
  for (const match of matches) {
    if (!grouped.has(match.blockId)) grouped.set(match.blockId, []);
    grouped.get(match.blockId).push(match);
  }

  const transaction = session.createTransaction({ source: 'find-replace' });
  for (const [blockId, blockMatches] of grouped) {
    const block = session.document.getBlock(blockId);
    if (!block) continue;
    let raw = block.raw;
    for (let index = blockMatches.length - 1; index >= 0; index -= 1) {
      raw = replaceTextRange(raw, blockMatches[index], replacement);
    }
    transaction.replace(blockId, raw);
  }

  const result = session.apply(transaction);
  state.currentContent = serializeDocument(result.document);
  state.isDirty = true;
  syncIncrementalBlocks(result.changedBlockIds);
  updateWordCount();
  scheduleAutoSave();
  refreshFindReplaceMatches({ resetIndex: true });
}

let searchVisible = false;
let searchDebounceTimer = null;
let searchRequestSeq = 0;

const SEARCH_RESULT_LIMIT = 30;
const SEARCH_DEBOUNCE_MS = 180;

// 搜索框接管侧栏：有查询时用全文检索结果替换文件树，清空后恢复。
function setSearchResultMode(active) {
  // 大纲视图下文件树本来就隐藏，恢复时不能把它强行打开。
  const outline = qs('#file-tree-outline');
  const outlineActive = outline ? !outline.classList.contains('hidden') : false;
  qs('#file-tree-nav')?.classList.toggle('hidden', active || outlineActive);
  qs('#sidebar-search-results')?.classList.toggle('hidden', !active);
}

function renderSearchResultsPanel(result, query) {
  const panel = qs('#sidebar-search-results');
  if (!panel) return;
  const summary = renderSearchSummary(result, {
    format: values => t('main.searchSummary', values),
  });
  panel.innerHTML = summary
    ? `<div class="search-results-summary">${escapeHtml(summary)}</div>${renderSearchResultsHtml(result, {
      root: state.docDir,
      emptyText: t('main.searchNoResults'),
    })}`
    : renderSearchResultsHtml(result, { root: state.docDir, emptyText: t('main.searchNoResults') });
}

async function performSearch(query, { searcher = SearchDocuments } = {}) {
  const trimmed = String(query || '').trim();
  const panel = qs('#sidebar-search-results');
  if (!trimmed) {
    searchRequestSeq++;
    setSearchResultMode(false);
    if (panel) panel.innerHTML = '';
    return;
  }
  setSearchResultMode(true);
  const seq = ++searchRequestSeq;
  if (panel) panel.innerHTML = `<div class="search-results-empty">${escapeHtml(t('main.searching'))}</div>`;
  try {
    const result = await searcher(trimmed, SEARCH_RESULT_LIMIT);
    if (seq !== searchRequestSeq) return; // 丢弃过期响应，避免旧结果覆盖新查询
    if (result?.unsupported) {
      if (panel) panel.innerHTML = `<div class="search-results-empty">${escapeHtml(t('main.searchUnsupported'))}</div>`;
      return;
    }
    renderSearchResultsPanel(result, trimmed);
  } catch (err) {
    if (seq !== searchRequestSeq) return;
    if (panel) panel.innerHTML = `<div class="search-results-empty">${escapeHtml(t('main.searchFailed'))}</div>`;
  }
}

function scheduleSearch(query) {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => performSearch(query), SEARCH_DEBOUNCE_MS);
}

function closeSearch() {
  searchVisible = false;
  qs('#sidebar-search')?.classList.add('hidden');
  const input = qs('#sidebar-search-input');
  if (input) input.value = '';
  clearTimeout(searchDebounceTimer);
  searchRequestSeq++;
  setSearchResultMode(false);
  const panel = qs('#sidebar-search-results');
  if (panel) panel.innerHTML = '';
}

function toggleSearch() {
  searchVisible = !searchVisible;
  const searchBox = qs('#sidebar-search');
  if (searchVisible) {
    searchBox?.classList.remove('hidden');
    qs('#sidebar-search-input')?.focus();
  } else {
    closeSearch();
  }
}

async function openSearchResult(path) {
  if (!path) return;
  try {
    await openDocumentByPath(path);
  } catch (err) {
    showAppToast(t('main.recentFileUnavailable', { name: path.split('/').pop() }));
  }
}

function generateOutline() {
  const listDiv = qs('#outline-list');
  if (!listDiv) return;

  const collapsedKeys = new Set(
    [...listDiv.querySelectorAll('.outline-node.collapsed')]
      .map(node => node.dataset.outlineKey),
  );
  const headings = state.sourceMode
    ? headingsFromMarkdown(qs('#editor-source')?.value || state.currentContent)
    : headingsFromDocument(state.editorSession?.document);

  if (headings.length === 0) {
    listDiv.innerHTML = `<div class="sidebar-empty">${t('main.noHeadings')}</div>`;
    return;
  }

  const tree = buildOutlineTree(headings);
  listDiv.innerHTML = `<div class="outline-tree">${renderOutlineTree(tree, { collapsedKeys })}</div>`;
}

// 文件树侧栏宽度约束
const SIDEBAR_DEFAULT_WIDTH = 250;
const SIDEBAR_MIN_WIDTH = 180;
const SIDEBAR_MAX_WIDTH = 480;

// 侧栏宽度由 CSS 变量驱动，把手据此定位（与首页最近文档面板同构）
function applySidebarWidth(width) {
  const body = qs('#editor-view .editor-body');
  if (body) body.style.setProperty('--editor-sidebar-width', Math.round(width) + 'px');
}

// 侧栏开关按钮的选中态：侧栏展开时高亮
function syncSidebarToggleState() {
  const btn = qs('#btn-toggle-panel');
  if (!btn) return;
  const expanded = !state.sidebarCollapsed;
  btn.classList.toggle('is-active', expanded);
  btn.setAttribute('aria-pressed', String(expanded));
}

function hookSidebarResize() {
  const container = qs('#file-tree-container');
  const resizer = qs('#sidebar-resizer');

  if (!resizer || !container) return;

  // 拖动期间关闭侧栏宽度过渡，保证跟手（与首页面板一致）
  resizer.addEventListener('mousedown', () => container.classList.add('resizing'));
  document.addEventListener('mouseup', () => container.classList.remove('resizing'));

  createSplitter({
    handle: resizer,
    axis: 'x',
    side: 'left',
    min: SIDEBAR_MIN_WIDTH,
    max: SIDEBAR_MAX_WIDTH,
    collapseAt: SIDEBAR_MIN_WIDTH,
    getSize: () => container.getBoundingClientRect().width,
    setSize: next => {
      state.sidebarWidth = Math.round(next);
      state.sidebarCollapsed = false;
      container.classList.remove('collapsed');
      applySidebarWidth(next);
      syncSidebarToggleState();
    },
    onCollapse: () => {
      state.sidebarCollapsed = true;
      // 先恢复过渡，折叠动画才能生效
      container.classList.remove('resizing');
      container.classList.add('collapsed');
      applySidebarWidth(0);
      syncSidebarToggleState();
    },
    // 窄窗口下侧栏改为浮层，此时不响应拖动
    isBlocked: () => getComputedStyle(container).position === 'absolute',
    onCommit: () => saveAppState(),
  });
}

/* ============================================================
   写作视图：专注 / 打字机 / 只读
   三者都是纯 UI 状态：只改 documentElement 上的 dataset 和 contenteditable，
   文档模型、撤销栈、脏标记都不参与，所以随时开关都不会丢内容。
   ============================================================ */

function applyViewModes() {
  const modes = state.viewModes || {};
  const root = document.documentElement;
  root.dataset.focusMode = modes.focus ? 'true' : 'false';
  root.dataset.typewriterMode = modes.typewriter ? 'true' : 'false';
  root.dataset.readOnlyMode = modes.readOnly ? 'true' : 'false';

  const trigger = qs('#btn-view-mode');
  if (trigger) {
    trigger.classList.toggle('is-active', Boolean(modes.focus || modes.typewriter || modes.readOnly));
    trigger.setAttribute('aria-pressed', String(Boolean(modes.focus || modes.typewriter || modes.readOnly)));
  }

  if (modes.readOnly) {
    // 立刻收回已经激活的编辑块，不然切换后还能继续敲字
    qs('#block-editor')?.querySelectorAll('.block-rendered').forEach(element => {
      element.contentEditable = 'false';
    });
    qs('.block.active')?.classList.remove('active');
    activeBlockIndex = -1;
    window.getSelection()?.removeAllRanges();
  }
  if (modes.typewriter) keepCaretCentered();
}

function syncViewModeMenu() {
  qs('#view-mode-dropdown')?.querySelectorAll('[data-view-mode]').forEach(item => {
    const on = Boolean(state.viewModes?.[item.dataset.viewMode]);
    item.setAttribute('aria-pressed', String(on));
    const check = item.querySelector('.view-mode-check');
    if (check) check.textContent = on ? '✓' : '';
  });
}

function toggleViewMode(mode) {
  if (!state.viewModes || !(mode in state.viewModes)) return;
  state.viewModes[mode] = !state.viewModes[mode];
  // 只读和源码模式互斥：源码区本来就是直接改文本
  if (mode === 'readOnly' && state.viewModes.readOnly && state.sourceMode) toggleSourceMode();
  applyViewModes();
  syncViewModeMenu();
  void saveAppState();
}

/** 打字机模式：让光标所在行停在视口 45% 的位置。 */
function keepCaretCentered() {
  const scroller = qs('#editor-scroll');
  if (!scroller) return;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0).cloneRange();
  range.collapse(true);
  const rect = range.getBoundingClientRect();
  // 空行/刚点击时 rect 可能全是 0，这时不动滚动位置
  if (!rect || (!rect.top && !rect.height)) return;
  const box = scroller.getBoundingClientRect();
  const delta = rect.top - (box.top + box.height * 0.45);
  if (Math.abs(delta) > 24) scroller.scrollTop += delta;
}

let typewriterFrame = 0;
function scheduleTypewriterCenter() {
  if (!state.viewModes?.typewriter || typewriterFrame) return;
  typewriterFrame = requestAnimationFrame(() => {
    typewriterFrame = 0;
    if (state.viewModes?.typewriter) keepCaretCentered();
  });
}

/* ============================================================
   结构化预览（JSON / YAML）
   阅读态把 ` ```json ` / ` ```yaml ` 块画成可折叠的树；正在编辑的块不换，
   否则光标会落进树的标签里。原文一直在 Markdown 里，块一激活就退回代码。
   ============================================================ */

function structuredValueText(value, type) {
  if (type === 'null') return 'null';
  if (type === 'string') return value === '' ? '""' : String(value);
  return String(value);
}

function buildStructuredNode(key, value, depth) {
  const row = document.createElement('li');
  row.className = 'structured-row';
  row.style.setProperty('--depth', String(depth));
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;

  if (type !== 'object' && type !== 'array') {
    const keyEl = document.createElement('span');
    keyEl.className = 'structured-key';
    keyEl.textContent = key;
    const valueEl = document.createElement('span');
    valueEl.className = `structured-value is-${type}`;
    valueEl.textContent = structuredValueText(value, type);
    row.append(keyEl, valueEl);
    return row;
  }

  const entries = type === 'array'
    ? value.map((item, index) => [String(index), item])
    : Object.entries(value);
  const details = document.createElement('details');
  details.className = 'structured-branch';
  details.open = depth < 2;
  const summary = document.createElement('summary');
  const keyEl = document.createElement('span');
  keyEl.className = 'structured-key';
  keyEl.textContent = key;
  const meta = document.createElement('span');
  meta.className = 'structured-meta';
  meta.textContent = type === 'array' ? `[${entries.length}]` : `{${entries.length}}`;
  summary.append(keyEl, meta);
  const list = document.createElement('ul');
  list.className = 'structured-children';
  for (const [childKey, child] of entries) list.append(buildStructuredNode(childKey, child, depth + 1));
  details.append(summary, list);
  row.append(details);
  return row;
}

function renderStructuredView(node) {
  const lang = node.dataset.lang;
  if (lang !== 'json' && lang !== 'yaml') return;
  if (node.closest('.block.active')) return;
  const parsed = detectStructured(node.textContent || '');
  if (!parsed) return;

  const wrapper = document.createElement('div');
  wrapper.className = 'structured-view';
  wrapper.dataset.kind = parsed.kind;

  const head = document.createElement('div');
  head.className = 'structured-head';
  head.textContent = parsed.kind === 'json' ? 'JSON' : 'YAML';
  const list = document.createElement('ul');
  list.className = 'structured-tree';
  const rootType = parsed.value === null ? 'null' : Array.isArray(parsed.value) ? 'array' : typeof parsed.value;
  if (rootType === 'object' || rootType === 'array') {
    const entries = rootType === 'array'
      ? parsed.value.map((item, index) => [String(index), item])
      : Object.entries(parsed.value);
    for (const [key, value] of entries) list.append(buildStructuredNode(key, value, 0));
  } else {
    list.append(buildStructuredNode('', parsed.value, 0));
  }
  wrapper.append(head, list);
  node.replaceWith(wrapper);
}

function decorateStructured(root) {
  if (!root?.querySelectorAll) return;
  for (const node of [...root.querySelectorAll('pre.md-code[data-lang="json"], pre.md-code[data-lang="yaml"]')]) {
    try {
      renderStructuredView(node);
    } catch (error) {
      // 解析不了就照常显示源码
    }
  }
}

function isReadOnlyMode() {
  return Boolean(state.viewModes?.readOnly);
}

// 公式渲染是异步的（KaTeX 按需加载），所以只在渲染结束后排一帧补画。
// 已经画过公式的文本节点会被替换成 .katex 结构，重复调用是幂等的。
let mathDecorateFrame = 0;
function scheduleMathDecorate() {
  if (mathDecorateFrame) return;
  mathDecorateFrame = requestAnimationFrame(() => {
    mathDecorateFrame = 0;
    const root = qs('#block-editor');
    if (!root) return;
    void decorateMath(root).catch(() => {});
    void decorateMermaid(root).catch(() => {});
    decorateStructured(root);
  });
}

// 写作视图的运行时：套一次 dataset，并让打字机模式跟随光标。
// 正常启动与崩溃恢复两条入口都要走到这里。
function installViewModeRuntime() {
  applyViewModes();
  document.addEventListener('selectionchange', () => {
    if (state.viewModes?.typewriter) scheduleTypewriterCenter();
  });
}

/* ============================================================
   命令面板（Cmd / Ctrl + K）
   把散在菜单、状态栏和快捷键表里的动作汇到一处，顺便解决「28 个快捷键没人记得」。
   面板只负责选和执行，真正的动作仍然是原来那些函数。
   ============================================================ */

let paletteState = null;

function formatShortcutLabel(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/Command|Cmd|Meta/g, '⌘')
    .replace(/Control|Ctrl/g, '⌃')
    .replace(/Shift/g, '⇧')
    .replace(/Option|Alt/g, '⌥')
    .replace(/\+/g, '');
}

function shortcutHint(key, fallback = '') {
  try {
    return formatShortcutLabel(getSetting(`shortcuts.${key}`, fallback));
  } catch (error) {
    return formatShortcutLabel(fallback);
  }
}

function paletteCommands() {
  const editing = () => Boolean(state.editorSession) && !isReadOnlyMode();
  // 写作视图、导出这些动作没有文档时做不了事，统一挡一下并提示，避免「点了没反应」。
  const needsDoc = run => () => {
    if (!state.editorSession) {
      showAppToast(t('palette.needDocument'));
      return;
    }
    run();
  };
  const needsEditor = run => () => {
    if (!editing()) {
      showAppToast(t('palette.needDocument'));
      return;
    }
    run();
  };
  const command = (id, label, run, extra = {}) => ({ id, label, run, ...extra });

  return [
    // 文件
    command('file.new', t('main.newDoc'), () => { void newDocument(); }, { group: t('palette.groupFile'), keywords: ['new', 'create'] }),
    command('file.open', t('main.openFile'), () => { void pickDocument(); }, { group: t('palette.groupFile'), keywords: ['open'] }),
    command('file.workspace', t('main.openWorkspace'), () => { void pickWorkspace(); }, { group: t('palette.groupFile'), keywords: ['folder', 'workspace'] }),
    command('file.save', t('shortcut.save.label'), needsDoc(() => { void saveCurrentDoc(false); }), { group: t('palette.groupFile'), shortcut: shortcutHint('save', 'Cmd+S'), keywords: ['save'] }),
    command('file.saveAs', t('palette.saveAs'), needsDoc(() => { void saveCurrentDoc(true); }), { group: t('palette.groupFile'), keywords: ['save as'] }),

    // 视图
    command('view.sidebar', t('shortcut.toggleSidebar.label'), () => toggleSidebarPanel(), { group: t('palette.groupView'), shortcut: shortcutHint('toggleSidebar', 'Cmd+Shift+B'), keywords: ['sidebar', '侧栏', '面板', '文件树'] }),
    command('view.focus', t('main.viewMode.focus'), needsDoc(() => toggleViewMode('focus')), { group: t('palette.groupView'), keywords: ['focus'] }),
    command('view.typewriter', t('main.viewMode.typewriter'), needsDoc(() => toggleViewMode('typewriter')), { group: t('palette.groupView'), keywords: ['typewriter'] }),
    command('view.readOnly', t('main.viewMode.readOnly'), needsDoc(() => toggleViewMode('readOnly')), { group: t('palette.groupView'), keywords: ['readonly'] }),
    command('view.source', t('shortcut.toggleSource.label'), needsEditor(() => toggleSourceMode()), { group: t('palette.groupView'), shortcut: shortcutHint('toggleSource', 'Cmd+/'), keywords: ['source'] }),
    command('view.find', t('shortcut.find.label'), needsEditor(() => openFindReplace()), { group: t('palette.groupView'), shortcut: shortcutHint('find', 'Cmd+F'), keywords: ['find', 'search'] }),
    command('view.replace', t('shortcut.replace.label'), needsEditor(() => openFindReplace({ replace: true })), { group: t('palette.groupView'), shortcut: shortcutHint('replace', 'Cmd+H'), keywords: ['replace'] }),
    command('view.history', t('main.history'), needsDoc(() => { void openHistoryPanel(); }), { group: t('palette.groupView'), keywords: ['history', 'version', '历史', '版本'] }),
    command('view.settings', t('shortcut.openSettings.label'), () => setWorkspacePanel('settings'), { group: t('palette.groupView'), shortcut: shortcutHint('openSettings', 'Cmd+,'), keywords: ['settings'] }),

    // 导出
    command('export.pdf', t('main.export.pdf'), needsDoc(() => { void handleExportWithPlugins('pdf'); }), { group: t('palette.groupExport'), keywords: ['export pdf'] }),
    command('export.png', t('main.export.png'), needsDoc(() => { void handleExportWithPlugins('png'); }), { group: t('palette.groupExport'), keywords: ['export png'] }),
    command('export.html', t('main.export.html'), needsDoc(() => { void handleExportWithPlugins('html'); }), { group: t('palette.groupExport'), keywords: ['export html', 'web'] }),
    command('export.docx', t('main.export.docx'), needsDoc(() => { void handleExportWithPlugins('docx'); }), { group: t('palette.groupExport'), keywords: ['export word'] }),
    command('export.txt', t('main.export.txt'), needsDoc(() => { void handleExportWithPlugins('txt'); }), { group: t('palette.groupExport'), keywords: ['export text'] }),

    // 文本格式
    command('format.bold', t('shortcut.bold.label'), needsEditor(() => executeEditorCommand('toggleStrong')), { group: t('palette.groupFormat'), shortcut: shortcutHint('bold', 'Cmd+B'), keywords: ['bold', 'strong'] }),
    command('format.italic', t('shortcut.italic.label'), needsEditor(() => executeEditorCommand('toggleEmphasis')), { group: t('palette.groupFormat'), shortcut: shortcutHint('italic', 'Cmd+I'), keywords: ['italic', 'em'] }),
    command('format.strike', t('shortcut.strike.label'), needsEditor(() => executeEditorCommand('toggleStrike')), { group: t('palette.groupFormat'), shortcut: shortcutHint('strike', 'Cmd+Shift+S'), keywords: ['strike', 'del'] }),
    command('format.code', t('shortcut.inlineCode.label'), needsEditor(() => executeEditorCommand('toggleInlineCode')), { group: t('palette.groupFormat'), shortcut: shortcutHint('inlineCode', 'Cmd+E'), keywords: ['code'] }),
    command('format.highlight', t('shortcut.highlight.label'), needsEditor(() => executeEditorCommand('toggleHighlight')), { group: t('palette.groupFormat'), shortcut: shortcutHint('highlight', 'Cmd+Shift+H'), keywords: ['highlight', 'mark'] }),
    command('format.link', t('shortcut.link.label'), needsEditor(() => executeEditorCommand('insertLink')), { group: t('palette.groupFormat'), shortcut: shortcutHint('link', 'Cmd+Shift+K'), keywords: ['link'] }),
    command('format.cjk', t('shortcut.formatCjk.label'), needsEditor(() => executeEditorCommand('formatCjk')), { group: t('palette.groupFormat'), shortcut: shortcutHint('formatCjk', 'Option+Cmd+F'), keywords: ['cjk', '排版'] }),

    // 块
    command('block.h1', t('shortcut.h1.label'), needsEditor(() => executeEditorCommand('setHeading', { level: 1 })), { group: t('palette.groupBlock'), shortcut: shortcutHint('h1', 'Option+Cmd+1'), keywords: ['heading1'] }),
    command('block.h2', t('shortcut.h2.label'), needsEditor(() => executeEditorCommand('setHeading', { level: 2 })), { group: t('palette.groupBlock'), shortcut: shortcutHint('h2', 'Option+Cmd+2'), keywords: ['heading2'] }),
    command('block.h3', t('shortcut.h3.label'), needsEditor(() => executeEditorCommand('setHeading', { level: 3 })), { group: t('palette.groupBlock'), shortcut: shortcutHint('h3', 'Option+Cmd+3'), keywords: ['heading3'] }),
    command('block.paragraph', t('shortcut.paragraph.label'), needsEditor(() => executeEditorCommand('setHeading', { level: 0 })), { group: t('palette.groupBlock'), shortcut: shortcutHint('paragraph', 'Option+Cmd+0'), keywords: ['paragraph'] }),
    command('block.quote', t('shortcut.quote.label'), needsEditor(() => executeEditorCommand('toggleQuote')), { group: t('palette.groupBlock'), shortcut: shortcutHint('quote', 'Cmd+Alt+Q'), keywords: ['quote', 'blockquote'] }),
    command('block.ul', t('shortcut.unorderedList.label'), needsEditor(() => executeEditorCommand('toggleUnorderedList')), { group: t('palette.groupBlock'), shortcut: shortcutHint('unorderedList', 'Cmd+Shift+U'), keywords: ['list', 'bullet'] }),
    command('block.ol', t('shortcut.orderedList.label'), needsEditor(() => executeEditorCommand('toggleOrderedList')), { group: t('palette.groupBlock'), shortcut: shortcutHint('orderedList', 'Cmd+Shift+O'), keywords: ['list', 'number'] }),
    command('block.task', t('shortcut.taskList.label'), needsEditor(() => executeEditorCommand('toggleTaskList')), { group: t('palette.groupBlock'), shortcut: shortcutHint('taskList', 'Cmd+Shift+T'), keywords: ['task', 'todo'] }),
    command('block.code', t('shortcut.codeBlock.label'), needsEditor(() => executeEditorCommand('toggleCodeBlock')), { group: t('palette.groupBlock'), shortcut: shortcutHint('codeBlock', 'Cmd+Shift+C'), keywords: ['codeblock'] }),
    command('block.table', t('shortcut.insertTable.label'), needsEditor(() => executeEditorCommand('insertTable')), { group: t('palette.groupBlock'), shortcut: shortcutHint('insertTable', 'Option+Cmd+T'), keywords: ['table'] }),

    // 编辑
    command('edit.undo', t('shortcut.undo.label'), needsEditor(() => undoEditor()), { group: t('palette.groupEdit'), shortcut: shortcutHint('undo', 'Cmd+Z'), keywords: ['undo'] }),
    command('edit.redo', t('shortcut.redo.label'), needsEditor(() => redoEditor()), { group: t('palette.groupEdit'), shortcut: shortcutHint('redo', 'Cmd+Shift+Z'), keywords: ['redo'] }),
    command('edit.duplicate', t('palette.duplicateBlock'), needsEditor(() => executeEditorCommand('duplicateBlock')), { group: t('palette.groupEdit'), keywords: ['duplicate'] }),
    command('edit.delete', t('palette.deleteBlock'), needsEditor(() => executeEditorCommand('deleteBlock')), { group: t('palette.groupEdit'), keywords: ['delete block'] }),
  ];
}

function closeCommandPalette() {
  qs('#command-palette')?.remove();
  paletteState = null;
}

function renderCommandPalette() {
  if (!paletteState) return;
  const list = qs('#command-palette-list');
  if (!list) return;
  const { filtered, index, query } = paletteState;

  if (!filtered.length) {
    list.innerHTML = `<li class="command-palette-empty">${escapeHtml(t('palette.empty'))}</li>`;
    return;
  }

  let lastGroup = '';
  const html = [];
  filtered.forEach((item, position) => {
    if (item.group && item.group !== lastGroup) {
      lastGroup = item.group;
      html.push(`<li class="command-palette-group" role="presentation">${escapeHtml(item.group)}</li>`);
    }
    html.push(`
      <li class="command-palette-item${position === index ? ' is-active' : ''}" role="option"
          aria-selected="${position === index}" data-palette-index="${position}">
        <span class="command-palette-label">${escapeHtml(item.label)}</span>
        ${item.shortcut ? `<kbd class="command-palette-key">${escapeHtml(item.shortcut)}</kbd>` : ''}
      </li>`);
  });
  list.innerHTML = html.join('');

  const active = list.querySelector('.command-palette-item.is-active');
  active?.scrollIntoView({ block: 'nearest' });
  if (query) lucideIcons();
}

function runPaletteItem(item) {
  if (!item) return;
  closeCommandPalette();
  try {
    const result = item.run();
    if (result && typeof result.catch === 'function') {
      result.catch(error => showAppToast(t('palette.runFailed', { message: error?.message || error }), { error: true }));
    }
  } catch (error) {
    showAppToast(t('palette.runFailed', { message: error?.message || error }), { error: true });
  }
}

function openCommandPalette() {
  if (qs('#command-palette')) {
    qs('#command-palette-input')?.focus();
    return;
  }
  const commands = paletteCommands();
  paletteState = { commands, filtered: filterCommands(commands, ''), index: 0, query: '' };

  const overlay = document.createElement('div');
  overlay.id = 'command-palette';
  overlay.className = 'command-palette';
  overlay.innerHTML = `
    <div class="command-palette-panel" role="dialog" aria-modal="true" aria-label="${escapeHtml(t('palette.title'))}">
      <input class="command-palette-input" id="command-palette-input" type="text"
             placeholder="${escapeHtml(t('palette.placeholder'))}" autocomplete="off" spellcheck="false">
      <ul class="command-palette-list" id="command-palette-list" role="listbox"></ul>
      <footer class="command-palette-footer">${escapeHtml(t('palette.footer'))}</footer>
    </div>`;
  document.body.appendChild(overlay);
  renderCommandPalette();

  const input = qs('#command-palette-input');
  input?.focus();

  input?.addEventListener('input', event => {
    if (!paletteState) return;
    paletteState.query = event.target.value;
    paletteState.filtered = filterCommands(paletteState.commands, paletteState.query);
    paletteState.index = 0;
    renderCommandPalette();
  });

  overlay.addEventListener('mousemove', event => {
    const item = event.target.closest('[data-palette-index]');
    if (!item || !paletteState) return;
    const position = Number(item.dataset.paletteIndex);
    if (position === paletteState.index) return;
    paletteState.index = position;
    renderCommandPalette();
  });

  overlay.addEventListener('click', event => {
    if (event.target === overlay) {
      closeCommandPalette();
      return;
    }
    const item = event.target.closest('[data-palette-index]');
    if (!item || !paletteState) return;
    runPaletteItem(paletteState.filtered[Number(item.dataset.paletteIndex)]);
  });

  overlay.addEventListener('keydown', event => {
    if (!paletteState) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeCommandPalette();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const total = paletteState.filtered.length;
      if (!total) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      paletteState.index = (paletteState.index + delta + total) % total;
      renderCommandPalette();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      runPaletteItem(paletteState.filtered[paletteState.index]);
    }
  });
}

// ============================================================
// 文档历史快照
// 每次保存成功后留一份正文；列表按时间倒序，可预览、恢复、删除。
// ============================================================

let historyPanel = null;

function historyDocKey(doc = state.currentDoc) {
  return doc?.path || '';
}

async function rememberHistorySnapshot(markdown) {
  const docKey = historyDocKey();
  if (!docKey || !markdown) return;
  try {
    await historyStore.save(docKey, markdown);
  } catch (error) {
    // 快照失败不该影响保存本身，只在控制台留痕。
    console.warn('history snapshot failed:', error);
  }
}

function closeHistoryPanel() {
  qs('#history-panel')?.remove();
  historyPanel = null;
}

function historyEntryHtml(entry) {
  const active = historyPanel && historyPanel.selectedId === entry.id;
  return `
    <li class="history-item${active ? ' is-active' : ''}" data-history-id="${escapeHtml(entry.id)}" role="option" aria-selected="${active}">
      <span class="history-item-time">${escapeHtml(formatSnapshotTime(entry.id))}</span>
      <span class="history-item-meta">${escapeHtml(t('history.words', { count: entry.size }))}</span>
      <span class="history-item-preview">${escapeHtml(entry.preview || t('history.emptyLine'))}</span>
      <button class="history-item-delete" type="button" data-history-delete="${escapeHtml(entry.id)}" title="${escapeHtml(t('history.deleteOne'))}" aria-label="${escapeHtml(t('history.deleteOne'))}">
        <svg data-lucide="x" width="13" height="13" stroke="currentColor" fill="none" stroke-width="1.6"></svg>
      </button>
    </li>`;
}

function renderHistoryPanel() {
  if (!historyPanel) return;
  const list = qs('#history-list');
  if (!list) return;
  list.innerHTML = historyPanel.entries.length
    ? historyPanel.entries.map(historyEntryHtml).join('')
    : `<li class="history-empty">${escapeHtml(t('history.empty'))}</li>`;
  const preview = qs('#history-preview');
  if (preview) {
    preview.textContent = historyPanel.preview?.content || '';
    preview.dataset.empty = historyPanel.preview ? 'false' : 'true';
  }
  const previewMeta = qs('#history-preview-meta');
  if (previewMeta) {
    previewMeta.textContent = historyPanel.preview
      ? `${formatSnapshotTime(historyPanel.preview.id)} · ${t('history.words', { count: historyPanel.preview.size })}`
      : t('history.pickHint');
  }
  const restoreBtn = qs('#history-restore');
  if (restoreBtn) restoreBtn.disabled = !historyPanel.preview;
  const clearBtn = qs('#history-clear');
  if (clearBtn) {
    clearBtn.disabled = !historyPanel.entries.length;
    clearBtn.textContent = historyPanel.confirmClear ? t('history.clearConfirm') : t('history.clearAll');
  }
  lucideIcons();
}

async function openHistoryPanel() {
  if (!state.editorSession) {
    showAppToast(t('palette.needDocument'));
    return;
  }
  const docKey = historyDocKey();
  if (!docKey) {
    showAppToast(t('history.needSaved'));
    return;
  }
  if (qs('#history-panel')) return;

  historyPanel = { docKey, entries: [], selectedId: '', preview: null, confirmClear: false, loading: true };
  const overlay = document.createElement('div');
  overlay.id = 'history-panel';
  overlay.className = 'history-panel';
  overlay.innerHTML = `
    <div class="history-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(t('history.title'))}">
      <header class="history-header">
        <div>
          <h2 class="history-title">${escapeHtml(t('history.title'))}</h2>
          <p class="history-subtitle" id="history-subtitle">${escapeHtml(state.currentDoc?.name || '')}</p>
        </div>
        <button class="sidebar-icon" type="button" id="history-close" title="${escapeHtml(t('history.close'))}" aria-label="${escapeHtml(t('history.close'))}">
          <svg data-lucide="x" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.6"></svg>
        </button>
      </header>
      <div class="history-body">
        <ul class="history-list" id="history-list" role="listbox"></ul>
        <div class="history-preview-pane">
          <div class="history-preview-meta" id="history-preview-meta"></div>
          <pre class="history-preview" id="history-preview"></pre>
        </div>
      </div>
      <footer class="history-footer">
        <button class="btn-secondary" type="button" id="history-clear">${escapeHtml(t('history.clearAll'))}</button>
        <span class="history-footer-spacer"></span>
        <button class="btn-secondary" type="button" id="history-close-foot">${escapeHtml(t('history.close'))}</button>
        <button class="btn-primary" type="button" id="history-restore" disabled>${escapeHtml(t('history.restore'))}</button>
      </footer>
    </div>`;
  document.body.appendChild(overlay);
  renderHistoryPanel();

  overlay.addEventListener('click', event => {
    if (event.target === overlay) closeHistoryPanel();
  });
  qs('#history-close')?.addEventListener('click', closeHistoryPanel);
  qs('#history-close-foot')?.addEventListener('click', closeHistoryPanel);
  qs('#history-restore')?.addEventListener('click', () => { void restoreHistorySnapshot(); });
  qs('#history-clear')?.addEventListener('click', () => { void clearHistorySnapshots(); });
  qs('#history-list')?.addEventListener('click', event => {
    const removeBtn = event.target.closest('[data-history-delete]');
    if (removeBtn) {
      event.stopPropagation();
      void deleteHistorySnapshot(removeBtn.dataset.historyDelete);
      return;
    }
    const item = event.target.closest('[data-history-id]');
    if (item) void selectHistorySnapshot(item.dataset.historyId);
  });
  overlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeHistoryPanel();
    }
  });
  qs('#history-close')?.focus();

  try {
    historyPanel.entries = await historyStore.list(docKey);
  } catch (error) {
    historyPanel.entries = [];
    console.error('history list failed:', error);
  }
  historyPanel.loading = false;
  if (!historyPanel) return;
  if (historyPanel.entries.length) {
    await selectHistorySnapshot(historyPanel.entries[0].id);
  } else {
    renderHistoryPanel();
  }
}

async function selectHistorySnapshot(id) {
  if (!historyPanel) return;
  historyPanel.selectedId = id;
  try {
    historyPanel.preview = await historyStore.read(historyPanel.docKey, id);
  } catch (error) {
    historyPanel.preview = null;
  }
  renderHistoryPanel();
}

async function restoreHistorySnapshot() {
  const snapshot = historyPanel?.preview;
  if (!snapshot) return;
  const content = snapshot.content ?? '';
  state.currentContent = content;
  state.isDirty = true;
  closeHistoryPanel();
  renderEditor();
  updateTitleDirty();
  scheduleAutoSave();
  showAppToast(t('history.restored', { time: formatSnapshotTime(snapshot.id) }));
}

async function deleteHistorySnapshot(id) {
  if (!historyPanel) return;
  await historyStore.remove(historyPanel.docKey, id);
  historyPanel.entries = historyPanel.entries.filter(entry => entry.id !== id);
  if (historyPanel.selectedId === id) {
    historyPanel.selectedId = '';
    historyPanel.preview = null;
    const next = historyPanel.entries[0];
    if (next) {
      await selectHistorySnapshot(next.id);
      return;
    }
  }
  renderHistoryPanel();
}

async function clearHistorySnapshots() {
  if (!historyPanel) return;
  if (!historyPanel.confirmClear) {
    historyPanel.confirmClear = true;
    renderHistoryPanel();
    window.setTimeout(() => {
      if (!historyPanel) return;
      historyPanel.confirmClear = false;
      renderHistoryPanel();
    }, 4000);
    return;
  }
  historyPanel.confirmClear = false;
  await historyStore.clear(historyPanel.docKey);
  historyPanel.entries = [];
  historyPanel.selectedId = '';
  historyPanel.preview = null;
  renderHistoryPanel();
  showAppToast(t('history.cleared'));
}

function hookEditorEvents() {
  // 左侧导航切换
  document.querySelectorAll('[data-workspace-nav]').forEach(item => {
    item.addEventListener('click', () => setWorkspacePanel(item.dataset.workspaceNav));
  });

  // 面板开关（折叠/展开文件树侧栏）
  qs('#btn-toggle-panel')?.addEventListener('click', toggleSidebarPanel);

  // 导出按钮（编辑器右下角状态栏内的按钮组）
  const exportControls = [
    { trigger: qs('#btn-export'), menu: qs('#export-dropdown') },
  ];
  const hideExportMenus = () => {
    exportControls.forEach(control => control.menu?.classList.add('hidden'));
  };
  exportControls.forEach(control => {
    control.trigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      const shouldOpen = control.menu?.classList.contains('hidden');
      hideExportMenus();
      if (shouldOpen) control.menu?.classList.remove('hidden');
    });
    control.menu?.addEventListener('click', (e) => {
      const item = e.target.closest('.export-item');
      if (!item) return;
      const format = item.dataset.format;
      hideExportMenus();
      void handleExportWithPlugins(format);
      lucideIcons();
    });
  });

  // 写作视图开关：专注 / 打字机 / 只读
  const viewTrigger = qs('#btn-view-mode');
  const viewMenu = qs('#view-mode-dropdown');
  viewTrigger?.addEventListener('click', (e) => {
    e.stopPropagation();
    const shouldOpen = viewMenu?.classList.contains('hidden');
    hideExportMenus();
    viewMenu?.classList.toggle('hidden', !shouldOpen);
    if (shouldOpen) syncViewModeMenu();
  });
  viewMenu?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-view-mode]');
    if (!item) return;
    e.stopPropagation();
    toggleViewMode(item.dataset.viewMode);
    viewMenu.classList.add('hidden');
  });

  // 状态栏字数统计（点击按钮展开/收起统计面板）
  const statsTrigger = qs('#btn-word-stats');
  const statsPanel = qs('#word-stats-panel');
  statsTrigger?.addEventListener('click', (e) => {
    e.stopPropagation();
    const shouldOpen = statsPanel?.classList.contains('hidden');
    if (shouldOpen) updateWordCount();
    statsPanel?.classList.toggle('hidden', !shouldOpen);
    statsTrigger.classList.toggle('is-active', Boolean(shouldOpen));
    statsTrigger.setAttribute('aria-expanded', String(Boolean(shouldOpen)));
  });

  // 点击其他区域关闭导出下拉
  if (!editorDocumentEventsBound) {
    editorDocumentEventsBound = true;
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.export-wrapper')) {
        document.querySelectorAll('.export-dropdown').forEach(menu => menu.classList.add('hidden'));
      }
      if (!e.target.closest('.word-stats-wrapper')) {
        qs('#word-stats-panel')?.classList.add('hidden');
        const trigger = qs('#btn-word-stats');
        trigger?.classList.remove('is-active');
        trigger?.setAttribute('aria-expanded', 'false');
      }
    });
    document.addEventListener('selectionchange', debounce(captureBlockSelection, 80));
  }

  // 搜索按钮
  qs('#sidebar-search-btn')?.addEventListener('click', toggleSearch);

  // 搜索输入
  qs('#sidebar-search-input')?.addEventListener('input', (e) => scheduleSearch(e.target.value));

qs('#sidebar-search-input')?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    const first = qs('#sidebar-search-results .search-result');
    if (first) openSearchResult(first.dataset.searchPath);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeSearch();
  }
});

qs('#sidebar-search-results')?.addEventListener('click', (event) => {
  const item = event.target.closest?.('.search-result');
  if (!item) return;
  openSearchResult(item.dataset.searchPath);
});

  // 大纲定位
  qs('#outline-list')?.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-outline-toggle]');
    if (toggle) {
      toggle.closest('.outline-node')?.classList.toggle('collapsed');
      return;
    }

    const item = e.target.closest('.outline-item');
    if (!item) return;
    if (state.sourceMode) {
      const offset = Number(item.dataset.sourceOffset);
      const sourceEditor = qs('#editor-source');
      if (!Number.isNaN(offset) && sourceEditor) {
        sourceEditor.focus();
        sourceEditor.setSelectionRange(offset, offset);
      }
      return;
    }
    const index = parseInt(item.dataset.blockIndex || '', 10);
    if (Number.isNaN(index)) return;
    activateBlock(index);
    qs('#block-editor')?.querySelectorAll('.block')[index]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  // 文件树导航
  hookFileTreeEvents();

  // 侧边栏：宽度拖拽 + 自动折叠 + 展开
  hookSidebarResize();

  // 文档操作
  qs('#btn-history')?.addEventListener('click', () => { void openHistoryPanel(); });
  qs('#btn-delete-doc')?.addEventListener('click', deleteCurrentDocument);
  qs('#btn-conflict-save-copy')?.addEventListener('click', () => {
    void saveCurrentDoc(true);
  });
  qs('#btn-conflict-reload')?.addEventListener('click', reloadExternalVersion);

  // === 源码编辑器事件 ===
  const sourceEditor = qs('#editor-source');
  if (sourceEditor) {
    sourceEditor.addEventListener('input', () => {
      state.isDirty = true;
      state.currentContent = sourceEditor.value;
      autoResizeTextarea(sourceEditor);
      updateWordCount();
      if (currentSidebarView === 'outline') generateOutline();
      scheduleAutoSave();
    });

    sourceEditor.addEventListener('keydown', (e) => {
      if (matchesShortcut(e, getSetting('shortcuts.toggleSource', 'Cmd/Ctrl+/'))) {
        e.preventDefault();
        toggleSourceMode();
        return;
      }
      // textarea 里 Tab 默认是「切焦点」，在编辑器里必须当缩进用，否则按一下就跳出编辑区。
      if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey) {
          outdentSourceLine(sourceEditor);
        } else {
          insertSourceText(sourceEditor, '  ');
        }
      }
    });
  }

  // 源码模式指示器点击切换
  qs('#mode-indicator')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSourceMode();
  });
}

// ============================================================
// 源码模式切换
// ============================================================
// textarea 的 setRangeText 不会派发 input，脏标记与自动保存在 input 监听里，必须手动补一发。
function insertSourceText(textarea, text) {
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  textarea.setRangeText(text, start, end, 'end');
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

// Shift+Tab：只退光标所在行的缩进，最多退两个空格或一个 tab。
function outdentSourceLine(textarea) {
  const caret = textarea.selectionStart;
  const lineStart = textarea.value.lastIndexOf('\n', caret - 1) + 1;
  const leading = /^[ \t]*/.exec(textarea.value.slice(lineStart))[0];
  if (!leading) return;
  const width = leading.startsWith('\t') ? 1 : Math.min(2, leading.length);
  const removedBeforeCaret = Math.max(0, Math.min(width, caret - lineStart));
  textarea.setRangeText('', lineStart, lineStart + width, 'preserve');
  textarea.selectionStart = caret - removedBeforeCaret;
  textarea.selectionEnd = caret - removedBeforeCaret;
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

function toggleSourceMode() {
  captureBlockSelection();
  state.sourceMode = !state.sourceMode;
  const paper = qs('#editor-paper');
  const sourceEditor = qs('#editor-source');
  const modeIndicator = qs('#mode-indicator');

  if (!paper || !sourceEditor) return;

  if (state.sourceMode) {
    // 切换到源码模式：从块编辑器收集 Markdown
    const md = collectBlocksMarkdown();
    sourceEditor.value = md;
    state.currentContent = md;
    paper.style.display = 'none';
    sourceEditor.style.display = 'block';
    autoResizeTextarea(sourceEditor);
    sourceEditor.focus();
    if (modeIndicator) {
      modeIndicator.innerHTML = `<svg data-lucide="code" width="15" height="15" stroke="currentColor" fill="none" stroke-width="1.5"></svg>`;
      modeIndicator.title = t('main.mode.source');
      modeIndicator.dataset.i18nTitle = 'main.mode.source';
      lucideIcons();
    }
  } else {
    // 切换到块编辑模式：将 textarea 内容重新渲染为块
    const md = sourceEditor.value;
    state.currentContent = md;
    sourceEditor.style.display = 'none';
    paper.style.display = '';
    activeBlockIndex = Number.isInteger(state.selectionIndex) ? state.selectionIndex : 0;
    const blockEditor = qs('#block-editor');
    if (blockEditor) {
      blockEditor.innerHTML = buildBlockEditorHtml(md);
      hookBlockEvents();
      scheduleMathDecorate();
    }
    // 模板里渲染出来的块默认都是 contenteditable=false，activeBlockIndex 也刚被重置成 0，
    // 不显式激活一块的话，切回来之后点任何位置都进不了编辑态——整篇只能看不能改。
    // 用进源码模式前停留的块做落点，避免长文档被拉回顶部。
    const restoreIndex = Number.isInteger(state.selectionIndex) ? state.selectionIndex : 0;
    state.selection = null;
    state.selectionIndex = 0;
    const parseResult = getLastParseResult();
    state.editorSession = parseResult?.document
      ? createEditorSession(parseResult.document, null)
      : null;
    activateBlock(restoreIndex);
    restoreBlockSelection();
    if (modeIndicator) {
      modeIndicator.innerHTML = `<svg data-lucide="eye" width="15" height="15" stroke="currentColor" fill="none" stroke-width="1.5"></svg>`;
      modeIndicator.title = t('main.mode.preview');
      modeIndicator.dataset.i18nTitle = 'main.mode.preview';
      lucideIcons();
    }
    updateWordCount();
  }
  refreshFindReplaceMatches();
  // 每次重渲染视图后重新套用专注/打字机/只读：dataset 挂在 documentElement 上不丢，
  // 但新生成的块默认又是可编辑的，只读必须再收一次。
  applyViewModes();
}

function handleEditorKeydown(e) {
  const isCmd = e.metaKey || e.ctrlKey;

  if (isCmd && e.key === 's') {
    e.preventDefault();
    saveCurrentDoc();
    return;
  }

  if (isCmd && e.key === 'b') {
    e.preventDefault();
    document.execCommand('bold');
    return;
  }

  if (isCmd && e.key === 'i') {
    e.preventDefault();
    document.execCommand('italic');
    return;
  }

  if (isCmd && e.key === '/') {
    e.preventDefault();
    toggleSourceMode();
    return;
  }

  // Enter in empty list item — insert <br>
  if (e.key === 'Enter') {
    setTimeout(updateWordCount, 0);
  }
}

function updateWordCount() {
  let md;
  if (state.sourceMode) {
    const sourceEditor = qs('#editor-source');
    if (!sourceEditor) return;
    md = sourceEditor.value;
  } else {
    md = collectBlocksMarkdown();
  }
  const stats = computeStats(md);
  const label = qs('#word-stats-label');
  if (label) label.textContent = t('main.wordCount', { count: formatStatNumber(stats.words) });
  const setStatValue = (selector, value) => {
    const el = qs(selector);
    if (el) el.textContent = formatStatNumber(value);
  };
  setStatValue('#stat-words', stats.words);
  setStatValue('#stat-characters', stats.characters);
  setStatValue('#stat-characters-no-spaces', stats.charactersNoSpaces);
  setStatValue('#stat-characters-no-punctuation', stats.charactersNoPunctuation);
  setStatValue('#stat-lines', stats.lines);
}

/** 用模型块直接构造 DOM，避免依赖 Markdown 重新解析生成的临时 id。 */
function createBlockElementFromModel(block) {
  const element = document.createElement('div');
  element.className = getBlockClassName(block, false);
  element.dataset.blockId = block.id;
  element.dataset.blockType = block.type;
  const source = document.createElement('div');
  source.className = 'block-source';
  source.contentEditable = 'false';
  source.hidden = true;
  source.textContent = block.raw || '\u200B';
  const rendered = document.createElement('div');
  rendered.className = 'block-rendered';
  rendered.contentEditable = 'false';
  rendered.spellcheck = true;
  element.append(source, rendered);
  renderBlockFromSource(source, element);
  return element;
}

function syncIncrementalBlocks(changedBlockIds) {
  // 末尾统一补画公式，见 scheduleMathDecorate 上面的说明
  const session = state.editorSession;
  if (!session?.document) return;
  const root = qs('#block-editor');
  if (!root) return;
  const visibleBlocks = session.document.blocks.filter(block => !block.attrs?.separator);
  const changed = new Set(changedBlockIds);
  const expectedIds = new Set();
  let cursor = root.firstChild;

  for (const block of visibleBlocks) {
    expectedIds.add(block.id);
    let element = root.querySelector(`[data-block-id="${block.id}"]`);
    if (!element) {
      // 不能拿序列化后的 Markdown 再解析来补块：撤销/重做恢复出来的块 id
      // 与重新解析生成的 id 对不上，块会补不进来、内容凭空消失。
      element = createBlockElementFromModel(block);
      root.insertBefore(element, cursor);
      changed.add(block.id);
      cursor = element.nextSibling;
      continue;
    }
    if (element !== cursor) {
      root.insertBefore(element, cursor);
    } else {
      cursor = cursor.nextSibling;
    }

    if (!changed.has(block.id)) continue;
    const source = element.querySelector('.block-source');
    if (source && source.textContent !== block.raw) {
      source.textContent = block.raw;
    }
    renderBlockFromSource(source, element);
  }

  for (const element of [...root.querySelectorAll('.block')]) {
    if (!expectedIds.has(element.dataset.blockId)) element.remove();
  }
  [...root.querySelectorAll('.block')].forEach((element, position) => {
    element.dataset.blockIndex = String(position);
  });
  hookBlockEvents();
  restoreBlockSelection();
  scheduleMathDecorate();
  if (currentSidebarView === 'outline') generateOutline();
}

function applyHistoryResult(result, action = 'history') {
  if (!result || !state.editorSession) return;
  state.currentContent = serializeDocument(result.document);
  state.selection = result.selection;
  state.selectionIndex = result.selection
    ? state.editorSession.document.blocks
      .filter(block => !block.attrs?.separator)
      .findIndex(block => block.id === result.selection.anchor.blockId)
    : null;
  syncIncrementalBlocks(result.changedBlockIds);
  const editor = qs('#block-editor');
  if (editor) {
    editor.dataset.editorRevision = String(result.document.version);
    editor.dataset.lastTransaction = action;
  }
  updateWordCount();
  updateTitleDirty();
  scheduleAutoSave();
  // 撤销/重做会重渲染块，焦点随旧节点一起消失，紧接着再按 Cmd+Z 就落空。
  // 把光标放回恢复后的选区所在块。
  restoreFocusToSelection(result.selection);
}

function restoreFocusToSelection(selection) {
  const container = qs('#block-editor');
  const anchorId = selection?.anchor?.blockId;
  if (!container || !anchorId || isReadOnlyMode()) return;
  const blocks = [...container.querySelectorAll('.block')];
  const index = blocks.findIndex(element => element.dataset.blockId === anchorId);
  if (index < 0) return;
  activateBlock(index);
  blocks[index]?.querySelector('.block-rendered')?.focus();
}

function undoEditor() {
  applyHistoryResult(state.editorSession?.undo(), 'undo');
}

function redoEditor() {
  applyHistoryResult(state.editorSession?.redo(), 'redo');
}

function executeEditorCommand(name, args = {}) {
  if (!state.editorSession) return null;
  captureBlockSelection();
  const result = editorCommands.execute(name, {
    session: state.editorSession,
    ...args,
  });
  if (!result) return null;
  state.currentContent = serializeDocument(result.document);
  state.selection = state.editorSession.selection;
  state.selectionIndex = state.selection
    ? result.document.blocks
      .filter(block => !block.attrs?.separator)
      .findIndex(block => block.id === state.selection.anchor.blockId)
    : null;
  syncIncrementalBlocks(result.changedBlockIds || []);
  updateWordCount();
  scheduleAutoSave();
  return result;
}

function captureBlockSelection() {
  if (state.sourceMode) return;
  // 跨块扩选由 DOM 选区自己驱动，模型侧回写会把 anchor 改掉（下一按就跳）
  if (blockRangeSession) return;
  const root = qs('#block-editor');
  if (!root) return;
  const domSelection = window.getSelection();
  const editable = domSelection?.anchorNode?.nodeType === Node.ELEMENT_NODE
    ? domSelection.anchorNode.closest?.('.block-rendered')
    : domSelection?.anchorNode?.parentElement?.closest?.('.block-rendered');
  if (editable) {
    const block = editable.closest('.block');
    const blockId = block?.dataset.blockId;
    if (blockId) {
      const offset = getEditableTextOffset(editable, domSelection.anchorNode, domSelection.anchorOffset);
      // 选区终点必须一起带上：只取 anchor 会让「选中文本 + Cmd+E / 高亮」变成插入占位符。
      let headOffset = offset;
      const focusNode = domSelection.focusNode;
      if (focusNode) {
        const focusEditable = focusNode.nodeType === Node.ELEMENT_NODE
          ? focusNode.closest?.('.block-rendered')
          : focusNode.parentElement?.closest?.('.block-rendered');
        if (focusEditable === editable) {
          headOffset = getEditableTextOffset(editable, focusNode, domSelection.focusOffset);
        }
      }
      state.selection = createSelection(
        createPosition(blockId, offset),
        createPosition(blockId, headOffset),
      );
      if (state.editorSession) state.editorSession.selection = state.selection;
      state.selectionIndex = Number(block.dataset.blockIndex);
      root.dataset.selectionBlock = blockId;
      root.dataset.selectionOffset = String(offset);
      return;
    }
  }
  const selection = domSelectionToModel(root);
  if (selection) {
    const enrich = position => {
      const block = state.editorSession?.document?.getBlock(position.blockId);
      if (!block?.children?.length) return position;
      const inline = textOffsetToInlinePosition(block.children, position.offset);
      return createPosition(position.blockId, inline.offset, inline.path);
    };
    state.selection = createSelection(
      enrich(selection.anchor),
      enrich(selection.head),
    );
    if (state.editorSession) state.editorSession.selection = state.selection;
    const blockElement = root.querySelector(`[data-block-id="${selection.anchor.blockId}"]`);
    state.selectionIndex = blockElement ? Number(blockElement.dataset.blockIndex) : null;
    root.dataset.selectionBlock = selection.anchor.blockId;
    root.dataset.selectionOffset = String(selection.anchor.offset);
  }
}

function restoreBlockSelection() {
  if (state.sourceMode || !state.selection) return;
  if (blockRangeSession) return;
  const root = qs('#block-editor');
  if (!root) return;
  requestAnimationFrame(() => {
    const activeRendered = root.querySelector('.block.active .block-rendered[contenteditable="true"]');
    if (activeRendered && state.selection?.anchor?.blockId === activeRendered.closest('.block')?.dataset.blockId) {
      activeRendered.focus();
      setContentEditableSelection(activeRendered, state.selection.anchor.offset, state.selection.head.offset);
      root.dataset.selectionRestored = 'true';
      return;
    }
    let selection = state.selection;
    if (!selection) return;
    let anchorBlock = root.querySelector(`[data-block-id="${selection.anchor.blockId}"]`);
    let headBlock = root.querySelector(`[data-block-id="${selection.head.blockId}"]`);
    if ((!anchorBlock || !headBlock) && Number.isInteger(state.selectionIndex)) {
      const blocks = root.querySelectorAll('.block');
      const anchorFallback = blocks[state.selectionIndex];
      const headFallback = blocks[state.selectionIndex];
      if (anchorFallback && headFallback) {
        selection = createSelection(
          createPosition(anchorFallback.dataset.blockId, selection.anchor.offset),
          createPosition(headFallback.dataset.blockId, selection.head.offset),
        );
      }
    }
    root.dataset.selectionRestored = String(applyModelSelection(root, selection, {
      resolveOffset: position => {
        const block = state.editorSession?.document?.getBlock(position.blockId);
        if (!block?.children?.length || position.path.length === 0) return position.offset;
        return inlinePositionToTextOffset(block.children, position.path, position.offset);
      },
    }));
  });
}

function scheduleAutoSave() {
  clearTimeout(autoSaveTimer);
  updateTitleDirty();
  void safety.persistRecoverySnapshot();
  if (state.currentDoc?.path && state.externalConflictPath === state.currentDoc.path) return;
  void scheduleEditorShadowComparison(getCurrentMd());
  void parserWorker.compare(getCurrentMd()).then(result => {
    const editor = qs('#block-editor');
    if (editor && result) editor.dataset.workerRoundtrip = String(result.exact);
  }).catch(() => {});
  // 未命名文档（尚无本地路径）不做自动保存：否则会弹原生保存对话框。
  // 内容仍由上面的恢复快照保护，用户主动保存（Cmd+S / 菜单保存）时再选择位置。
  autoSaveTimer = setTimeout(() => {
    if (!state.currentDoc?.path) return;
    if (state.externalConflictPath === state.currentDoc.path) return;
    saveCurrentDoc();
  }, getSetting('editor.autosaveDelay', 2000));
}

let saveInProgress = false;
let savePending = false;
let saveAsPending = false;
let activeSavePromise = null;
let conflictPromptedForPath = null;

async function handleExternalModification(doc) {
  if (!doc?.path) return;
  state.externalConflictPath = doc.path;
  state.isDirty = true;
  updateTitleDirty();
  void safety.persistRecoverySnapshot();
  if (conflictPromptedForPath === doc.path) return;
  conflictPromptedForPath = doc.path;
  const choice = await safety.confirmAction({
    title: t('main.externalConflictTitle'),
    message: t('main.externalConflictMessage', { name: doc.name }),
    confirmLabel: t('main.saveDraftAsCopy'),
    cancelLabel: t('main.keepDraft'),
    danger: false,
  });
  conflictPromptedForPath = null;
  if (choice && state.currentDoc?.path === doc.path) {
    // The save loop is still active; let its next iteration perform Save As.
    saveAsPending = true;
    savePending = true;
  }
}

async function saveCurrentDoc(saveAs = false) {
  if (saveAs) {
    saveAsPending = true;
    conflictPromptedForPath = null;
  }
  savePending = true;
  if (saveInProgress && activeSavePromise) return activeSavePromise;

  saveInProgress = true;
  activeSavePromise = (async () => {
    try {
      while (savePending) {
        const runSaveAs = saveAsPending;
        savePending = false;
        saveAsPending = false;
        await performSave(runSaveAs);
      }
    } finally {
      saveInProgress = false;
      activeSavePromise = null;
    }
  })();
  return activeSavePromise;
}

async function performSave(saveAs = false) {
  let md;
  if (state.sourceMode) {
    const sourceEditor = qs('#editor-source');
    if (!sourceEditor) return;
    md = sourceEditor.value;
  } else {
    md = getCurrentMd();
  }

  const docSnapshot = state.currentDoc;
  const stillSameDoc = () => state.currentDoc === docSnapshot;
  const contentUnchanged = () => getCurrentMd() === md;
  const finishSaveState = (nextDoc) => {
    if (nextDoc) state.currentDoc = nextDoc;
    if (state.currentDoc === docSnapshot || nextDoc) {
      state.currentContent = md;
      state.persistedContent = md;
      state.externalConflictPath = null;
      state.currentDoc.name = fileNameWithoutExt(state.currentDoc.name) + '.md';
    }
    const sameTargetDoc = nextDoc ? state.currentDoc === nextDoc : state.currentDoc === docSnapshot;
    if (sameTargetDoc && contentUnchanged()) {
      state.isDirty = false;
    } else if (sameTargetDoc) {
      savePending = true;
    }
    if (!state.isDirty) markModelPersisted();
    updateTitleDirty();
  };

  const needsSaveAs = !docSnapshot || saveAs || !docSnapshot.path;
  if (needsSaveAs) {
    if (!docSnapshot && !state.isDirty && !saveAs && (!md || !md.trim())) return;

    try {
      const doc = await SaveDocumentAs(md, state.externalConflictPath || '');
      if (doc) {
        finishSaveState(doc);
        await safety.clearRecoverySnapshot();
        void rememberHistorySnapshot(md);
        try { AddRecentFile(doc.path, doc.name); } catch (e) {}
        const dir = doc.path.substring(0, doc.path.lastIndexOf('/'));
        state.docDir = dir;
        state.sidebarCollapsed = false;
        state.expandedDirs.clear();
        const container = qs('#file-tree-container');
        container?.classList.remove('collapsed');
        applySidebarWidth(state.sidebarWidth);
        syncSidebarToggleState();
        const nav = qs('#file-tree-nav');
        if (nav) nav.innerHTML = '<div class="sidebar-empty">加载中...</div>';
        try {
          const flatDocs = await ListDocuments(dir) || [];
          state.docs = flatDocs.filter(d => d.name.endsWith('.md') || d.isDir);
          state.docTree = state.docs
            .sort((a, b) => {
              if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
              return a.modTime > b.modTime ? -1 : 1;
            })
            .map(d => ({
              name: d.name, path: d.path, size: d.size,
              modTime: d.modTime, isDir: d.isDir,
              children: d.isDir ? [] : undefined,
            }));
        } catch (e) {
          state.docTree = [{ name: doc.name, path: doc.path, size: doc.size, modTime: doc.modTime, isDir: false }];
        }
        if (nav) {
          nav.innerHTML = buildFileTreeHtml(state.docTree, 0);
          lucideIcons();
          hookFileTreeEvents();
        }
      }
    } catch (e) {
      const msg = typeof e === 'string' ? e : (e && e.message);
      if (msg !== 'canceled') {
        console.error('save error:', e);
        showAppToast(t('main.saveFailed', { message: msg || String(e) }), { error: true });
      }
    }
    return;
  }

  if (!state.isDirty) return;

  if (state.externalConflictPath === docSnapshot.path) {
    await handleExternalModification(docSnapshot);
    return;
  }

  try {
    await WriteDocumentIfUnchanged(docSnapshot.path, state.persistedContent, md);
    if (stillSameDoc()) {
      state.currentContent = md;
      state.persistedContent = md;
      state.externalConflictPath = null;
      if (contentUnchanged()) {
        state.isDirty = false;
      } else {
        savePending = true;
      }
    }
    if (!state.isDirty) markModelPersisted();
    await safety.clearRecoverySnapshot();
    void rememberHistorySnapshot(md);
    updateTitleDirty();
  } catch (e) {
    if (isExternalModificationError(e)) {
      await handleExternalModification(docSnapshot);
      return;
    }
    updateTitleDirty();
    console.error('save error:', e);
    if (isLegacyWorkspaceSaveError(e)) {
      showAppToast(t('main.legacyWorkspaceSaveBlocked'), { error: true });
    } else {
      showAppToast(t('main.saveFailed', { message: e?.message || String(e) }), { error: true });
    }
  }
}

function markModelPersisted() {
  state.editorSession?.markPersisted();
  const editor = qs('#block-editor');
  if (editor && state.editorSession) {
    editor.dataset.persistedRevision = String(state.editorSession.persistedVersion);
    editor.dataset.persistedTransaction = String(state.editorSession.persistedTransactionId);
  }
}

function updateTitleDirty() {
  const wasDirty = state.isDirty;
  syncDirtyState(state);
  if (wasDirty && !state.isDirty) {
    void safety.clearRecoverySnapshot();
  }
  void SetPendingChanges(state.isDirty ? 1 : 0, state.currentDoc?.name || `${t('main.untitled')}.md`);
  updateConflictBar();
  const titleEl = qs('#editor-title');
  if (!titleEl) return;
  const name = state.currentDoc ? fileNameWithoutExt(state.currentDoc.name) : t('main.untitled');
  titleEl.textContent = `${name}.md${state.isDirty ? ' *' : ''}`;
}

async function restoreDocumentSnapshot(snapshot) {
  state.currentDoc = snapshot.currentDoc || state.currentDoc;
  state.currentContent = snapshot.content || '';
  state.persistedContent = snapshot.persistedContent ?? state.persistedContent ?? '';
  state.externalConflictPath = snapshot.externalConflictPath || null;
  state.isDirty = true;
  renderEditor();
}

function updateConflictBar() {
  const bar = qs('#external-conflict-bar');
  if (!bar) return;
  const visible = Boolean(
    state.currentDoc?.path
    && state.externalConflictPath === state.currentDoc.path,
  );
  bar.classList.toggle('hidden', !visible);
}

async function reloadExternalVersion() {
  const doc = state.currentDoc;
  if (!doc?.path || state.externalConflictPath !== doc.path) return false;
  const confirmed = await safety.confirmAction({
    title: t('main.reloadExternalConfirmTitle'),
    message: t('main.reloadExternalConfirmMessage'),
    confirmLabel: t('main.reloadExternalConfirm'),
    cancelLabel: t('main.keepDraft'),
    danger: true,
  });
  if (!confirmed || state.currentDoc !== doc) return false;

  try {
    const content = await ReadDocument(doc.path);
    if (state.currentDoc !== doc) return false;
    clearTimeout(autoSaveTimer);
    conflictPromptedForPath = null;
    saveAsPending = false;
    state.currentContent = content;
    state.persistedContent = content;
    state.externalConflictPath = null;
    state.isDirty = false;
    state.selection = null;
    state.selectionIndex = null;
    state.editorSession = null;
    compositionController.cancel();
    resetParseResult();
    await safety.clearRecoverySnapshot();
    renderEditor();
    saveAppState();
    return true;
  } catch (error) {
    showAppToast(t('main.reloadExternalFailed', {
      message: error?.message || String(error),
    }), { error: true });
    return false;
  }
}

async function deleteCurrentDocument() {
  if (!state.currentDoc) return;
  if (state.externalConflictPath === state.currentDoc.path) {
    await safety.showAlert(t('main.externalConflictDeleteBlocked'));
    return;
  }
  const confirmed = await safety.confirmAction({
    title: t('main.delete'),
    message: t('main.deleteConfirm'),
    confirmLabel: t('main.delete'),
    danger: true,
  });
  if (!confirmed) return;
  try {
    if (state.currentDoc.path) {
      await DeleteDocument(state.currentDoc.path);
    }
    await safety.clearRecoverySnapshot();
    state.currentDoc = null;
    state.currentContent = '';
    state.persistedContent = '';
    state.isDirty = false;
    await initLibrary();
  } catch (error) {
    await safety.showAlert(t('fileTree.deleteFailed', { message: error?.message || error }));
  }
}

async function handleTreeDocumentDeleted(path) {
  if (state.currentDoc?.path === path) {
    await safety.clearRecoverySnapshot();
    state.currentDoc = null;
    state.currentContent = '';
    state.persistedContent = '';
    state.selection = null;
    state.selectionIndex = null;
    state.isDirty = false;
    state.editorSession = null;
    compositionController.cancel();
    resetParseResult();
  }
  await initLibrary();
}

// ============================================================
// Lucide 图标初始化
// ============================================================
// ============================================================
// 应用启动
// ============================================================
let fileDropCleanup = null;

async function init() {
  $app = document.querySelector('#app');
  markdownAssetResolver.start();
  installWindowDrag();

  // 关闭守卫必须在恢复流程之前注册，否则恢复文档后提前返回会导致应用无法关闭。
  try {
    await onBeforeClose(async () => {
      await saveCurrentDoc(false);
      if (!state.isDirty) {
        // 正常关闭就把本窗口的快照清掉，否则下次开到同一个 doc-N 窗口
        // 会冒出一份早已过期、内容还可能是另一篇文档的「恢复提示」。
        await safety.clearRecoverySnapshot();
        await ConfirmClose();
      } else {
        await safety.showAlert(t('main.closeSaveFailed'));
      }
    });
  } catch (e) {}

  if (!isBrowserMode()) {
    try {
      fileDropCleanup = await onFileDrop(paths => {
        void openDroppedFiles(paths);
      });
    } catch (error) {
      console.warn('Native file drop is unavailable:', error);
    }
  }

  await pluginRuntime.start();

  try {
    const recovered = await safety.offerCrashRecovery();
    if (recovered) {
      // 崩溃恢复这条路径会在 init 中途直接返回，写作视图的运行时得单独装一次，
      // 否则恢复出来的文档既不套用专注/打字机，也收不进只读。
      installViewModeRuntime();
      return;
    }
  } catch (e) {}

  // 应用已保存的设置
  const savedSettings = await loadSettings();
  if (savedSettings) applySettings(savedSettings);

  // Setup demo data for dev preview
  state.docDir = '/demo-docs';
  state.docs = [];

  // 菜单栏保存事件监听（Wails 开发模式热重载时可能失败）
  try { await onEvent('menu:save', () => { saveCurrentDoc(false); }); } catch (e) {}
  try { await onEvent('menu:saveas', () => { saveCurrentDoc(true); }); } catch (e) {}

  window.addEventListener('beforeunload', (event) => {
    if (!state.isDirty) return;
    event.preventDefault();
    event.returnValue = '';
  });

  window.addEventListener('app-language-change', () => {
    if (state.view === 'home') {
      void renderHome();
    } else if (state.view === 'editor') {
      renderEditor();
    }
  });

  // Cmd+S 全局保存
  document.addEventListener('keydown', (e) => {
    if (state.view === 'editor' && state.currentDoc) {
      if (matchesShortcut(e, getSetting('shortcuts.find', 'Cmd+F'))) {
        e.preventDefault();
        openFindReplace();
        return;
      }
      if (matchesShortcut(e, getSetting('shortcuts.replace', 'Cmd+H'))) {
        e.preventDefault();
        openFindReplace({ replace: true });
        return;
      }
    }
    if (matchesShortcut(e, getSetting('shortcuts.commandPalette', 'Cmd+K'))) {
      e.preventDefault();
      openCommandPalette();
      return;
    }
    if (matchesShortcut(e, getSetting('shortcuts.openSettings', 'Cmd+,'))) {
      e.preventDefault();
      setWorkspacePanel('settings');
      return;
    }
    if (matchesShortcut(e, getSetting('shortcuts.toggleSidebar', 'Cmd+Shift+B'))) {
      e.preventDefault();
      setWorkspacePanel(workspacePanel === 'outline' ? 'files' : 'outline');
      return;
    }
    if (matchesShortcut(e, getSetting('shortcuts.save', 'Cmd+S'))) {
      e.preventDefault();
      saveCurrentDoc(false);
    }
  });

  // 恢复文档目录等轻量状态，但始终从首页启动。
  let lastState = null;
  try { lastState = await restoreAppState(); } catch (e) {}
  if (lastState?.docDir) state.docDir = lastState.docDir;
  restorePanelWidths(lastState);
  if (lastState?.viewModes) {
    state.viewModes = { ...state.viewModes, ...lastState.viewModes };
  }
  installViewModeRuntime();

  // 每篇文档一个窗口：后台创建窗口时把文件路径写进 ?doc=，
  // 有这个参数就直接进编辑器，不经过首页。
  const launchPath = readLaunchDocumentPath();
  if (launchPath) {
    try {
      if (await openDocumentByPath(launchPath)) return;
    } catch (error) {
      // 文件被删或没权限：退回首页，别让窗口白屏
      console.error('打开启动文档失败:', error);
    }
  }
  await renderHome();
}

/** 窗口启动参数：`?doc=<path>`，由 Rust 侧 window_open_document 写入。 */
function readLaunchDocumentPath() {
  try {
    const value = new URLSearchParams(window.location.search).get('doc');
    return value ? value.trim() : '';
  } catch (error) {
    return '';
  }
}

// ============================================================
// 导出功能
// ============================================================
function getCurrentMd() {
  if (state.sourceMode) {
    const se = qs('#editor-source');
    return se ? se.value : state.currentContent;
  }
  if (state.editorSession?.document) {
    return serializeDocument(state.editorSession.document);
  }
  return collectBlocksMarkdown() || state.currentContent;
}

function getExportName(ext) {
  const name = state.currentDoc
    ? fileNameWithoutExt(state.currentDoc.name)
    : t('main.untitled');
  return name + '.' + ext;
}

let appToastTimer = null;

function showAppToast(message, { error = false } = {}) {
  let toast = document.querySelector('#app-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'app-toast';
    toast.className = 'app-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  window.clearTimeout(appToastTimer);
  toast.textContent = message;
  toast.classList.toggle('is-error', error);
  requestAnimationFrame(() => toast.classList.add('visible'));
  appToastTimer = window.setTimeout(() => {
    toast.classList.remove('visible');
  }, 2800);
}

async function handleExportWithPlugins(format) {
  const exportService = pluginRuntime?.getService('export');
  if (!exportService?.handleExport) {
    showAppToast(t('find.exportDisabled'), { error: true });
    return;
  }
  try {
    const result = await exportService.handleExport(format);
    if (result?.canceled) return;
    const label = format === 'docx' ? 'Word' : format.toUpperCase();
    if (result?.printed) {
      showAppToast(t('main.exportPrinted'));
      return;
    }
    const fileName = result?.path?.split(/[\\/]/).pop();
    showAppToast(fileName
      ? t('main.exportSaved', { name: fileName })
      : t('main.exportReady', { format: label }));
  } catch (error) {
    if (/canceled|cancelled/i.test(String(error?.message || error))) return;
    showAppToast(t('main.exportFailed', { message: error?.message || error }), { error: true });
  }
}

function updateExportPluginState() {
  const enabled = Boolean(pluginRuntime?.getService('export'));
  document.querySelectorAll('[data-export-button]').forEach(button => {
    button.disabled = !enabled;
    button.classList.toggle('is-disabled', !enabled);
    button.title = enabled ? t('main.export') : t('main.exportDisabledTitle');
  });
}

// 矢量 PDF：把渲染结果塞进 #print-document，再交给宿主的打印链路。
// 打印样式会把除 #print-document 之外的东西全部隐藏，所以不会把应用外壳带进 PDF。
let printCleanup = null;

/** 挂上打印视图并等公式、图表画完；返回收尾函数。 */
async function mountPrintDocument(html, fileName) {
  printCleanup?.();
  const host = document.createElement('div');
  host.id = 'print-document';
  host.className = 'print-document';
  host.innerHTML = html;
  document.body.appendChild(host);

  const previousTitle = document.title;
  document.title = String(fileName || previousTitle).replace(/\.pdf$/i, '');
  document.documentElement.classList.add('is-printing');
  document.body.classList.add('is-printing');

  printCleanup = () => {
    document.documentElement.classList.remove('is-printing');
    document.body.classList.remove('is-printing');
    host.remove();
    document.title = previousTitle;
    printCleanup = null;
  };

  // 公式是异步画的，PDF 里也得是排版好的公式，所以先等它画完。
  try { await decorateMath(host); } catch (error) { /* 公式画不出来不该拦住导出 */ }
  try { await decorateMermaid(host); } catch (error) { /* 图画不出来就留着源码 */ }

  // 等一帧确保打印样式已经落到 layout 上。
  await new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
  return () => printCleanup?.();
}

async function printMarkdownHtml(html, fileName) {
  if (typeof window.print !== 'function' || !document.body) return false;

  // 首选：宿主自己生成 PDF 并修 ToUnicode。顺序是先问路径再挂打印视图，
  // 否则保存对话框弹着的时候应用界面已经被打印样式藏起来，看着像卡死。
  if (typeof storage.pickPdfPath === 'function' && typeof storage.exportPdfTo === 'function') {
    let target = '';
    try {
      target = await storage.pickPdfPath(String(fileName || document.title));
    } catch (error) {
      showAppToast(t('main.exportFailed', { message: error?.message || error }), { error: true });
      return false;
    }
    if (!target) return 'canceled';

    let cleanup = () => {};
    try {
      cleanup = await mountPrintDocument(html, fileName);
      await storage.exportPdfTo(target);
      return target;
    } catch (error) {
      showAppToast(t('main.exportFailed', { message: error?.message || error }), { error: true });
      return false;
    } finally {
      cleanup();
    }
  }

  const cleanup = await mountPrintDocument(html, fileName);
  const finish = () => printCleanup?.();
  window.addEventListener('afterprint', finish, { once: true });
  // 部分平台（含 WKWebView）不发 afterprint，留个兜底把页面恢复回来。
  window.setTimeout(finish, 120000);
  void cleanup;

  try {
    // 桌面端必须走宿主：WKWebView 里 window.print() 直接返回，不会弹任何面板。
    if (typeof storage.printWebview === 'function') {
      // 宿主用的是非阻塞模态：invoke 立刻返回，打印面板还开着。
      // 所以不能马上收临时节点，否则面板里印的是已经恢复的界面。等窗口重新拿到
      // 焦点（面板关掉）再收，另留超时兜底。
      await storage.printWebview();
      const cleanupOnFocus = () => {
        window.removeEventListener('focus', cleanupOnFocus);
        printCleanup?.();
      };
      window.addEventListener('focus', cleanupOnFocus);
      window.setTimeout(cleanupOnFocus, 120000);
    } else {
      window.print();
    }
  } catch (error) {
    printCleanup?.();
    showAppToast(t('main.exportFailed', { message: error?.message || error }), { error: true });
    return false;
  }

  return true;
}

// 单文件 HTML 的正文：公式走 MathML（不依赖 KaTeX 字体），Mermaid 直接内联成 SVG。
async function prepareStandaloneHtml(md) {
  const host = document.createElement('div');
  host.className = 'print-document';
  host.innerHTML = markdownRenderer.render(md);
  try { await decorateMath(host, { output: 'mathml' }); } catch (error) { /* 公式画不出来不该拦住导出 */ }
  try { await decorateMermaid(host); } catch (error) { /* 图画不出来就留着源码 */ }
  // 结构化预览是应用内的交互组件，单文件里没有对应样式，保留源码代码块更稳。
  return host.innerHTML;
}

const exportModule = createExportModule({
  getCurrentMd,
  getExportName,
  renderMarkdown: markdownRenderer.render,
  escapeHtml,
  saveExportFile: SaveExportFile,
  printHtml: printMarkdownHtml,
  prepareExportHtml: prepareStandaloneHtml,
  alert,
});
const { handleExport } = exportModule;

const fileTree = createFileTreeModule({
  state,
  storage,
  escapeHtml,
  fileNameWithoutExt,
  lucideIcons,
  openEditor,
  saveCurrentDoc,
  resolveConflictBeforeNavigation: resolveExternalConflictBeforeNavigation,
  showAlert: message => safety.showAlert(message, { title: t('dialog.error') }),
  onCurrentDocumentDeleted: handleTreeDocumentDeleted,
  t,
});
const {
  findDocByPath,
  buildFileTreeHtml,
  renderFileTreeNav,
  hookFileTreeEvents,
} = fileTree;

const safety = createSafetyModule({
  state,
  storage,
  escapeHtml,
  lucideIcons,
  getCurrentMd,
  onContentRestored: restoreDocumentSnapshot,
  onWorkspaceChanged: initLibrary,
  t,
});

const settingsModule = createSettingsModule({
  state,
  storage,
  appVersion: APP_VERSION,
  appRepo: APP_REPO,
  checkForUpdate,
  openExternal: isBrowserMode() ? null : url => openExternal(url),
  qs,
  getApp: () => $app,
  lucideIcons,
  renderEditor,
});

const {
  loadSettings,
  saveSettings,
  applySettings,
  getSettings,
  getSetting,
  setPluginRuntime,
  openSettingsModal,
} = settingsModule;

async function loadPluginPreferences() {
  try {
    const settings = await storage.loadAppSettings();
    if (settings?.pluginPreferences) return JSON.parse(settings.pluginPreferences);
  } catch (error) {
    // Fall through to local storage.
  }
  try {
    return JSON.parse(localStorage.getItem('plugin_preferences') || '{}');
  } catch (error) {
    return {};
  }
}

async function savePluginPreferences(preferences) {
  const serialized = JSON.stringify(preferences || {});
  try {
    await storage.saveAppSetting('pluginPreferences', serialized);
  } catch (error) {
    // Browser adapter does not persist app settings.
  }
  try {
    localStorage.setItem('plugin_preferences', serialized);
  } catch (error) {
    // Ignore local storage failure.
  }
}

pluginRuntime = createAppPluginRuntime({
  appVersion: APP_VERSION,
  hostName: hostLabel,
  hostService: {
    name: storage.name,
    appVersion: APP_VERSION,
  },
  editorCoreService: {
    parse: markdown => parseMarkdown(markdown),
    createSession: (markdown, selection = null) => createEditorSession(parseMarkdown(markdown), selection),
    serialize: serializeDocument,
  },
  markdownService: {
    render: markdown => markdownRenderer.render(markdown),
    sanitize: sanitizeHtml,
  },
  shortcutService: {
    all: () => getSettings().shortcuts,
    get: key => getSetting(`shortcuts.${key}`, ''),
  },
  workspaceService: {
    selectDirectory: NativeSelectDocumentDir,
    listDocuments: NativeListDocuments,
    listDocumentTree: NativeListDocumentTree,
    readDocument: NativeReadDocument,
    writeDocument: NativeWriteDocument,
    writeDocumentIfUnchanged: NativeWriteDocumentIfUnchanged,
    writeImageAsset: NativeWriteImageAsset,
  },
  documentStoreService: {
    deleteDocument: NativeDeleteDocument,
    listRecycleBin: NativeListRecycleBin,
    restoreRecycleItem: NativeRestoreRecycleItem,
    purgeRecycleItem: NativePurgeRecycleItem,
  },
  settingsService: {
    load: loadSettings,
    save: saveSettings,
    get: getSetting,
  },
  exportService: {
    handleExport,
  },
  recoveryService: {
    persist: safety.persistRecoverySnapshot,
    clear: safety.clearRecoverySnapshot,
    restore: safety.offerCrashRecovery,
  },
  pluginStorage: storage,
  loadPreferences: loadPluginPreferences,
  savePreferences: savePluginPreferences,
});

setPluginRuntime(pluginRuntime);
pluginRuntime.subscribe(updateExportPluginState);

function runCompositionSelfTest() {
  const source = qs('.block.active .block-source');
  if (!source) return false;
  source.focus();
  source.textContent = '';
  source.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
  source.textContent = '你';
  source.dispatchEvent(new InputEvent('input', {
    bubbles: true,
    inputType: 'insertCompositionText',
    data: '你',
  }));
  source.textContent = '你好';
  source.dispatchEvent(new CompositionEvent('compositionupdate', {
    bubbles: true,
    data: '你好',
  }));
  source.dispatchEvent(new CompositionEvent('compositionend', {
    bubbles: true,
    data: '你好',
  }));
  const block = source.closest('.block');
  const passed = source.textContent === '你好' && block?.dataset.compositionCommitted === 'true';
  document.documentElement.dataset.compositionSelfTest = passed ? 'pass' : 'fail';
  return passed;
}

function runInputSelfTest() {
  const source = qs('.block.active .block-source');
  if (!source || !state.editorSession) return false;
  source.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(source);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
  const event = new InputEvent('beforeinput', {
    bubbles: true,
    cancelable: true,
    inputType: 'insertText',
    data: 'a',
  });
  const debugSelection = domSelectionToModel(qs('#block-editor'));
  source.dispatchEvent(event);
  document.documentElement.dataset.inputSelfTestDebug = JSON.stringify({
    prevented: event.defaultPrevented,
    sessionVersion: state.editorSession.document.version,
    text: source.textContent || '',
    selection: debugSelection,
  });
  const afterInput = {
    text: source.textContent || '',
    revision: qs('#block-editor')?.dataset.editorRevision || '',
  };
  undoEditor();
  const afterUndo = source.textContent || '';
  redoEditor();
  const afterRedo = source.textContent || '';
  const passed = afterInput.text === 'a' &&
    afterInput.revision !== '' &&
    afterUndo === '' &&
    afterRedo === 'a';
  document.documentElement.dataset.inputSelfTest = passed ? 'pass' : 'fail';
  return true;
}

if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('composition-self-test')) {
  const timer = setInterval(() => {
    if (!runCompositionSelfTest()) return;
    clearInterval(timer);
  }, 100);
  setTimeout(() => clearInterval(timer), 5000);
}

if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('input-self-test')) {
  const timer = setInterval(() => {
    if (!runInputSelfTest()) return;
    clearInterval(timer);
  }, 100);
  setTimeout(() => clearInterval(timer), 5000);
}

const application = bootstrapApplication({ init });
application.onDispose(() => {
  if (!isBrowserMode()) {
    try { fileDropCleanup?.(); } catch (error) {}
  }
  markdownAssetResolver.stop();
  void pluginRuntime.dispose();
});
void application.start();
