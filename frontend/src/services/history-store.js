// 文档历史快照的存取层。
//
// · Tauri：调 Rust 的 history_* 命令，快照落在 primemark.db 的 app_state 表里（键 history:<docKey>:<时间戳>）。
// · 浏览器：同一套接口退回 localStorage，方便在 vite 里调试，不需要后端。

import { storage } from './document-store';
import {
  MAX_HISTORY_SNAPSHOTS,
  makeEntry,
  makeSnapshotId,
  previewOf,
  sizeOf,
  trimSnapshots,
} from './history-model';

const LOCAL_PREFIX = 'primemark.history:';

function localKey(docKey) {
  return `${LOCAL_PREFIX}${docKey}`;
}

function readLocal(docKey) {
  try {
    const raw = window.localStorage.getItem(localKey(docKey));
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (error) {
    return [];
  }
}

function writeLocal(docKey, list) {
  try {
    window.localStorage.setItem(localKey(docKey), JSON.stringify(list));
  } catch (error) {
    // 存不下（配额满/隐私模式）就算了，历史快照不该拦住保存本身。
  }
}

const useTauri = storage?.name === 'tauri';

export const historyStore = {
  /** 是否具备历史能力（浏览器模式也有，只是存本地）。 */
  supported: true,

  async save(docKey, content) {
    if (!docKey || !content) return null;
    if (useTauri) {
      return storage.saveHistorySnapshot(docKey, content, makeSnapshotId());
    }

    const existing = readLocal(docKey);
    const latest = [...existing].sort((a, b) => String(b.id).localeCompare(String(a.id)))[0];
    if (latest && latest.content === content) return null;

    const snapshot = {
      id: makeSnapshotId(),
      savedAt: '',
      size: sizeOf(content),
      content,
    };
    snapshot.savedAt = snapshot.id;
    const { kept } = trimSnapshots([snapshot, ...existing], MAX_HISTORY_SNAPSHOTS);
    writeLocal(docKey, kept);
    return makeEntry(snapshot);
  },

  async list(docKey) {
    if (!docKey) return [];
    if (useTauri) return storage.listHistorySnapshots(docKey);
    return readLocal(docKey)
      .map(makeEntry)
      .sort((a, b) => String(b.id).localeCompare(String(a.id)));
  },

  async read(docKey, id) {
    if (!docKey || !id) return null;
    if (useTauri) return storage.readHistorySnapshot(docKey, id);
    const found = readLocal(docKey).find(snapshot => snapshot.id === id);
    return found || null;
  },

  async remove(docKey, id) {
    if (!docKey || !id) return;
    if (useTauri) {
      await storage.deleteHistorySnapshot(docKey, id);
      return;
    }
    writeLocal(docKey, readLocal(docKey).filter(snapshot => snapshot.id !== id));
  },

  async clear(docKey) {
    if (!docKey) return;
    if (useTauri) {
      await storage.clearHistorySnapshots(docKey);
      return;
    }
    writeLocal(docKey, []);
  },

  async count(docKey) {
    return (await historyStore.list(docKey)).length;
  },
};

export { previewOf };