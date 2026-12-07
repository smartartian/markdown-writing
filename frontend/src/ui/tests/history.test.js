import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_HISTORY_SNAPSHOTS,
  formatSnapshotTime,
  makeEntry,
  makeSnapshotId,
  previewOf,
  sizeOf,
  trimSnapshots,
} from '../../services/history-model.js';

test('history: preview flattens blank lines and caps at 120 chars', () => {
  assert.equal(previewOf('# 标题\n\n正文  段落\n'), '# 标题 正文 段落');
  const long = '甲'.repeat(200);
  assert.equal(Array.from(previewOf(long)).length, 120);
});

test('history: size counts characters, not bytes', () => {
  assert.equal(sizeOf('abc 中文'), 6);
});

test('history: snapshot id is sortable by time and pads to 17 digits', () => {
  const early = makeSnapshotId(new Date(2026, 0, 2, 3, 4, 5, 6));
  const late = makeSnapshotId(new Date(2026, 11, 8, 14, 30, 12, 123));
  assert.equal(early, '20260102030405006');
  assert.equal(late, '20261208143012123');
  assert.ok(late > early);
});

test('history: formatSnapshotTime turns ids into readable time', () => {
  assert.equal(formatSnapshotTime('20261208143012123'), '12-08 14:30:12');
  assert.equal(formatSnapshotTime('weird'), 'weird');
});

test('history: trim keeps newest snapshots and reports the dropped ones', () => {
  const list = Array.from({ length: MAX_HISTORY_SNAPSHOTS + 3 }, (_, index) => ({
    id: String(index).padStart(17, '0'),
    content: `第 ${index} 版`,
  }));
  const { kept, dropped } = trimSnapshots(list);
  assert.equal(kept.length, MAX_HISTORY_SNAPSHOTS);
  assert.equal(dropped.length, 3);
  assert.ok(kept[0].id > kept[kept.length - 1].id);
  assert.equal(dropped[0].id, '00000000000000002');
});

test('history: entry keeps only what the list needs', () => {
  const entry = makeEntry({ id: '20261208143012123', content: '正文', size: 2 });
  assert.deepEqual(entry, {
    id: '20261208143012123',
    savedAt: '20261208143012123',
    size: 2,
    preview: '正文',
  });
  assert.equal(makeEntry({ id: 'x', content: 'abcdef' }).size, 6);
});