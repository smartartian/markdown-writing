import test from 'node:test';
import assert from 'node:assert/strict';

import {
  findTextMatches,
  isValidRegex,
  replaceAllText,
  replaceTextRange,
} from '../editor/find-replace.js';

test('find replace: finds non-overlapping matches', () => {
  const matches = findTextMatches('Alpha alpha ALPHA', 'alpha');
  assert.deepEqual(matches.map(match => [match.start, match.end]), [[0, 5], [6, 11], [12, 17]]);
});

test('find replace: supports case-sensitive matching', () => {
  const matches = findTextMatches('Alpha alpha ALPHA', 'alpha', { caseSensitive: true });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].start, 6);
});

test('find replace: replaces one range without shifting earlier offsets', () => {
  const text = 'one two one';
  const matches = findTextMatches(text, 'one');
  assert.equal(replaceTextRange(text, matches[1], 'three'), 'one two three');
});

test('find replace: replaces all matches in reverse order', () => {
  const result = replaceAllText('one two one', 'one', '1');
  assert.equal(result.count, 2);
  assert.equal(result.text, '1 two 1');
});

test('find replace: empty query is a no-op', () => {
  assert.deepEqual(findTextMatches('abc', ''), []);
  assert.deepEqual(replaceAllText('abc', '', 'x'), { text: 'abc', count: 0, matches: [] });
});

test('find replace: whole word skips matches glued to latin letters', () => {
  const text = 'cat category cat. cat_1';
  const matches = findTextMatches(text, 'cat', { wholeWord: true });
  assert.deepEqual(matches.map(match => match.start), [0, 13]);
});

test('find replace: whole word keeps CJK neighbours matchable', () => {
  const matches = findTextMatches('写作测试。测试一下', '测试', { wholeWord: true });
  assert.equal(matches.length, 2);
});

test('find replace: regex mode returns groups', () => {
  const matches = findTextMatches('v1.2.3 build 42', String.raw`(\d+)\.(\d+)`, { regex: true });
  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0].groups, ['1', '2']);
  assert.equal(matches[0].text, '1.2');
});

test('find replace: regex mode replaces with group back references', () => {
  const result = replaceAllText('a1 b2', String.raw`([a-z])(\d)`, '$2$1', { regex: true });
  assert.equal(result.text, '1a 2b');
  assert.equal(result.count, 2);
});

test('find replace: broken regex reports invalid instead of throwing', () => {
  assert.equal(isValidRegex('(unclosed'), false);
  assert.equal(isValidRegex('(ok)'), true);
  assert.deepEqual(findTextMatches('abc', '(unclosed', { regex: true }), []);
});

test('find replace: zero-width regex matches are not replace targets', () => {
  const result = replaceAllText('abc', String.raw`(?=b)`, 'X', { regex: true });
  assert.equal(result.text, 'abc');
  assert.equal(result.count, 0);
});

test('find replace: dollar sign stays literal in plain mode', () => {
  const result = replaceAllText('price 5', '5', '$1', {});
  assert.equal(result.text, 'price $1');
});
