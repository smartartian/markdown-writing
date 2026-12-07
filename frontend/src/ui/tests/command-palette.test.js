import test from 'node:test';
import assert from 'node:assert/strict';

import { filterCommands, scoreCommand } from '../command-palette/filter.js';

const items = [
  { id: 'save', label: '保存文档', keywords: ['save'] },
  { id: 'find', label: '文档内查找', keywords: ['find', 'search'] },
  { id: 'replace', label: '文档内替换', keywords: ['replace'] },
  { id: 'bold', label: '加粗', keywords: ['bold', 'strong'] },
  { id: 'h1', label: '一级标题', keywords: ['h1', 'heading'] },
];

test('command palette: empty query keeps original order and all items', () => {
  assert.deepEqual(filterCommands(items, '').map(item => item.id), ['save', 'find', 'replace', 'bold', 'h1']);
});

test('command palette: prefix matches rank above loose containment', () => {
  const result = filterCommands(items, '保存');
  assert.equal(result[0].id, 'save');
});

test('command palette: english alias matches chinese label', () => {
  assert.deepEqual(filterCommands(items, 'bold').map(item => item.id), ['bold']);
  assert.deepEqual(filterCommands(items, 'sea').map(item => item.id), ['find']);
});

test('command palette: subsequence still finds fuzzy input', () => {
  const result = filterCommands(items, 'h1');
  assert.equal(result[0].id, 'h1');
});

test('command palette: unmatched query returns nothing', () => {
  assert.deepEqual(filterCommands(items, 'zzzz'), []);
});

test('command palette: scoring is case insensitive', () => {
  assert.equal(scoreCommand({ label: 'Bold' }, 'bold'), scoreCommand({ label: 'Bold' }, 'BOLD'));
});
test('command palette: group name matches but ranks below label hits', () => {
  const withGroups = [
    { id: 'pdf', label: 'PDF', group: '导出' },
    { id: 'png', label: '图片 (PNG)', group: '导出' },
    { id: 'exportText', label: '导出为纯文本', group: '文件' },
  ];
  const result = filterCommands(withGroups, '导出').map(item => item.id);
  assert.equal(result[0], 'exportText');
  assert.deepEqual(result.slice(1).sort(), ['pdf', 'png']);
  assert.ok(scoreCommand(withGroups[0], '导出') > 0);
});

test('command palette: chinese synonyms hit the command', () => {
  const withAliases = [
    { id: 'sidebar', label: '切换文件树 / 大纲', keywords: ['sidebar', '侧栏', '面板'] },
    { id: 'focus', label: '专注模式', keywords: ['focus'] },
  ];
  assert.deepEqual(filterCommands(withAliases, '侧栏').map(item => item.id), ['sidebar']);
  assert.deepEqual(filterCommands(withAliases, '专注').map(item => item.id), ['focus']);
});
