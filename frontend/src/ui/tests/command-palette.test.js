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