// 文档历史快照的纯逻辑：不碰存储、不碰 DOM，方便单测。
// 真正落盘在 history-store.js，Tauri 走 Rust 的 history_* 命令，浏览器走 localStorage。

export const MAX_HISTORY_SNAPSHOTS = 30;

/** 列表里显示的一行预览：压掉空行，取开头 120 个字。 */
export function previewOf(content) {
  const flat = String(content ?? '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
  return Array.from(flat).slice(0, 120).join('');
}

export function sizeOf(content) {
  return Array.from(String(content ?? '')).length;
}

/** 时间戳形如 20261208 143012 123，列表按字符串倒序即时间倒序。 */
export function makeSnapshotId(date = new Date()) {
  const pad = (value, width = 2) => String(value).padStart(width, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
    pad(date.getMilliseconds(), 3),
  ].join('');
}

export function makeEntry(snapshot) {
  return {
    id: snapshot.id,
    savedAt: snapshot.savedAt || snapshot.id,
    size: snapshot.size ?? sizeOf(snapshot.content),
    preview: previewOf(snapshot.content),
  };
}

/** 新到旧排序并裁到上限，返回 { kept, dropped }。 */
export function trimSnapshots(snapshots, limit = MAX_HISTORY_SNAPSHOTS) {
  const sorted = [...snapshots].sort((left, right) => String(right.id).localeCompare(String(left.id)));
  return { kept: sorted.slice(0, limit), dropped: sorted.slice(limit) };
}

/** 把 id（20261208143012123）读成「12-08 14:30:12」，读不出来就原样返回。 */
export function formatSnapshotTime(id) {
  const raw = String(id ?? '');
  if (!/^\d{17}$/.test(raw)) return raw;
  return `${raw.slice(4, 6)}-${raw.slice(6, 8)} ${raw.slice(8, 10)}:${raw.slice(10, 12)}:${raw.slice(12, 14)}`;
}