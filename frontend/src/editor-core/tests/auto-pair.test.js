import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AUTO_CLOSERS,
  AUTO_PAIRS,
  insideEmptyPair,
  isSelfPaired,
  pairFor,
  shouldDeletePair,
  shouldPair,
  shouldSkipOver,
} from '../input/auto-pair.js';

test('开符都能查到闭符，且成对闭合', () => {
  assert.equal(pairFor('('), ')');
  assert.equal(pairFor('（'), '）');
  assert.equal(pairFor('【'), '】');
  assert.equal(pairFor('《'), '》');
  assert.equal(pairFor('「'), '」');
  assert.equal(pairFor('）'), '');
  assert.equal(AUTO_PAIRS.get('“'), '”');
});

test('同形配对：引号和反引号自己配自己', () => {
  assert.equal(isSelfPaired('"'), true);
  assert.equal(isSelfPaired("'"), true);
  assert.equal(isSelfPaired('`'), true);
  assert.equal(isSelfPaired('（'), false);
});

test('普通开符直接配对，不关心前一个字符', () => {
  assert.equal(shouldPair({ typed: '（', before: '段', after: '' }), true);
  assert.equal(shouldPair({ typed: '【', before: 'a', after: '。' }), true);
});

test('右边已经是同一个闭符时不重复插入', () => {
  assert.equal(shouldPair({ typed: '（', before: '', after: '）' }), false);
  assert.equal(shouldPair({ typed: '"', before: '', after: '"' }), false);
});

test('同形配对紧跟英文/数字时不配对，避免 don\'t 变 don\'\'t', () => {
  assert.equal(shouldPair({ typed: "'", before: 'n', after: '' }), false);
  assert.equal(shouldPair({ typed: '"', before: '2', after: '' }), false);
  assert.equal(shouldPair({ typed: "'", before: '。', after: '' }), true);
});

test('输入闭符时右边已有同一个就跳过去', () => {
  assert.equal(shouldSkipOver({ typed: '）', after: '）' }), true);
  assert.equal(shouldSkipOver({ typed: ')', after: '）' }), false);
  assert.equal(shouldSkipOver({ typed: '）', after: '' }), false);
  assert.equal(shouldSkipOver({ typed: '字', after: '字' }), false);
});

test('空括号内判定与 Backspace 吃一对', () => {
  assert.equal(insideEmptyPair({ before: '（', after: '）' }), true);
  assert.equal(insideEmptyPair({ before: '（', after: '字' }), false);
  assert.equal(insideEmptyPair({ before: '', after: '）' }), false);
  assert.equal(shouldDeletePair({ before: '"', after: '"' }), true);
  assert.equal(shouldDeletePair({ before: '（', after: '）'.repeat(1) }), true);
});

test('Tab 跳出看「光标右边是不是闭符」，不看括号里有没有内容', () => {
  for (const ch of ['）', '】', '」', '》', ')', '"', '`', '”']) {
    assert.equal(AUTO_CLOSERS.has(ch), true, ch);
  }
  for (const ch of ['（', '【', '文', '']) {
    assert.equal(AUTO_CLOSERS.has(ch), false, ch);
  }
});