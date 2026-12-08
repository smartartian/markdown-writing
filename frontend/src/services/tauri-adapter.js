/**
 * Tauri 版存储/文件适配器。
 *
 * 命令名遵循 `<域>_<动作>` 约定（见 src-tauri/src/commands）。参数一律传对象，
 * 与 Rust 侧的具名参数一一对应；尚未迁移的命令在调用时直接报出明确错误，
 * 便于在真机上逐项确认“哪些后端已经接上”。
 */

import { invoke } from '@tauri-apps/api/core';

const pending = name => () =>
  Promise.reject(new Error(`命令 ${name} 尚未迁移到 Tauri 后端`));

/** 尚未迁移的命令集中登记，迁移完成后从这里逐条删除。 */
const notYet = {};

export const tauriAdapter = {
  name: 'tauri',

  // ---- 应用 / 设置 / 最近文件 ----
  getAppState: () => invoke('app_state_get'),
  saveAppState: state => invoke('app_state_save', { state }),
  getAppVersion: () => invoke('app_version_get'),
  getAppInfo: () => invoke('app_info_get'),
  loadAppSettings: () => invoke('settings_get_all'),
  saveAppSetting: (key, value) => invoke('settings_set', { key, value }),
  addRecentFile: (path, name) => invoke('recent_add', { path, name }),
  listRecentFiles: (limit = 20) => invoke('recent_list', { limit }),
  removeRecentFile: path => invoke('recent_remove', { path }),
  openRecentDocument: path => invoke('recent_open', { path }),

  // ---- 工作区 ----
  selectDocumentDir: () => invoke('workspace_pick_directory'),
  setDocumentRoot: dir => invoke('workspace_set_root', { dir }),
  getDocumentRoot: () => invoke('workspace_root_get'),
  openDocumentFile: () => invoke('document_open_dialog'),
  acceptDroppedDocument: path => invoke('document_accept_drop', { path }),

  // ---- 文档读写 ----
  listDocuments: dir => invoke('document_list', { dir }),
  listDocumentTree: dir => invoke('document_tree', { dir }),
  readDocument: path => invoke('document_read', { path }),
  writeDocument: (path, content) => invoke('document_write', { path, content }),
  writeDocumentIfUnchanged: (path, expectedContent, content) =>
    invoke('document_write_if_unchanged', { path, expectedContent, content }),
  createDocument: (dir, title) => invoke('document_create', { dir, title }),
  deleteDocument: path => invoke('document_delete', { path }),
  renameDocument: (path, newName) => invoke('document_rename', { oldPath: path, newName }),
  revealDocument: path => invoke('document_reveal', { path }),
  saveDocumentAs: (content, avoidPath = '') =>
    invoke('document_save_as', { content, avoidPath: avoidPath || null }),
  saveExportFile: (defaultName, content, encoding) =>
    invoke('document_save_export', { defaultName, content, encoding }),

  // ---- 回收站 ----
  listRecycleBin: (limit = 100) => invoke('document_recycle_list', { limit }),
  restoreRecycleItem: id => invoke('document_recycle_restore', { id }),
  purgeRecycleItem: id => invoke('document_recycle_purge', { id }),

  // ---- 图片资源 ----
  writeImageAsset: (documentPath, imageDir, fileName, encoded) =>
    invoke('image_write', { documentPath, imageDir, fileName, encoded }),
  readImageAsset: (documentPath, imageDir, source) =>
    invoke('image_read', { documentPath, imageDir, source }),

  // ---- 主题 / 插件 ----
  getThemesDirectory: () => invoke('theme_dir_get'),
  listUserThemes: () => invoke('theme_list'),
  saveUserTheme: (id, content) => invoke('theme_save', { id, content }),
  deleteUserTheme: id => invoke('theme_delete', { id }),
  revealThemesDirectory: () => invoke('theme_reveal'),
  getUserPluginsDirectory: () => invoke('plugin_dir_get'),
  listUserPlugins: () => invoke('plugin_list'),
  saveUserPlugin: (id, content) => invoke('plugin_save', { id, content }),
  deleteUserPlugin: id => invoke('plugin_delete', { id }),
  revealUserPluginsDirectory: () => invoke('plugin_reveal'),

  // ---- 恢复快照 / 窗口 ----
  saveRecoveryState: payload => invoke('recovery_save', { payload }),
  loadRecoveryState: () => invoke('recovery_load'),
  clearRecoveryState: () => invoke('recovery_clear'),
  getWindowSize: () => invoke('window_size_get'),
  rememberWindowSize: () => invoke('window_size_remember'),
  setPendingChanges: (count, summary) => invoke('window_set_pending_changes', { count, summary }),
  confirmClose: () => invoke('window_confirm_close'),
  openDocumentWindow: path => invoke('window_open_document', { path }),
  // macOS 上 JS 的 window.print() 是空操作，必须走 wry 的 NSPrintOperation。
  printWebview: () => invoke('window_print'),
  // PDF 导出走应用自己这条：先选路径，再让 WKWebView 直接落盘并在 Rust 侧
  // 重写 ToUnicode（修掉「复制出来是康熙部首」），不再经过系统打印面板。
  pickPdfPath: defaultName => invoke('pdf_pick_path', { defaultName }),
  exportPdfTo: path => invoke('pdf_export_path', { path }),

  // ---- 文档历史快照 ----
  saveHistorySnapshot: (docKey, content, savedAt) =>
    invoke('history_save', { docKey, content, savedAt }),
  listHistorySnapshots: docKey => invoke('history_list', { docKey }),
  readHistorySnapshot: (docKey, id) => invoke('history_read', { docKey, id }),
  deleteHistorySnapshot: (docKey, id) => invoke('history_delete', { docKey, id }),
  clearHistorySnapshots: docKey => invoke('history_clear', { docKey }),

  // ---- 应用图标 ----
  getApplicationIconContentRatio: () => invoke('app_icon_ratio_get'),
  setApplicationIcon: dataUrl => invoke('window_set_app_icon', { dataUrl }),

  // ---- 软件更新 ----
  updateCheck: () => invoke('update_check'),
  updateInstall: () => invoke('update_install'),
  updateRelaunch: () => invoke('update_relaunch'),

  // ---- 全文检索 / 结构解析 ----
  searchDocuments: (query, limit) => invoke('search_query', { query, limit }),
  syncSearchIndex: () => invoke('search_sync'),
  documentOutline: path => invoke('document_outline', { path }),
  coreStatus: () => invoke('core_status'),

  // ---- 待迁移 ----
  ...Object.fromEntries(Object.entries(notYet).map(([key, command]) => [key, pending(command)])),

  acceptBrowserDroppedDocument: async () => null,
};