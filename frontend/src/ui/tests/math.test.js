import test from 'node:test';
import assert from 'node:assert/strict';

import { findMathSegments, splitMathText } from '../../markdown/math.js';

test('math: inline formula is detected', () => {
  const segments = findMathSegments('质能方程 $E=mc^2$ 很有名');
  assert.equal(segments.length, 1);
  assert.equal(segments[0].tex, 'E=mc^2');
  assert.equal(segments[0].display, false);
});

test('math: block formula is detected', () => {
  const segments = findMathSegments('$$\n\\int_0^1 x dx\n$$');
  assert.equal(segments.length, 1);
  assert.equal(segments[0].display, true);
  assert.equal(segments[0].raw.startsWith('$$'), true);
});

test('math: escaped dollar stays plain text', () => {
  assert.deepEqual(findMathSegments('价格 \\$5 和 \\$6'), []);
});

test('math: currency-like dollars are not formulas', () => {
  assert.deepEqual(findMathSegments('$ 5 和 $ 6'), []);
  assert.deepEqual(findMathSegments('a $ b'), []);
});

test('math: inline formula does not span lines', () => {
  assert.deepEqual(findMathSegments('$a\nb$'), []);
});

test('math: multiple formulas keep order', () => {
  const segments = findMathSegments('$a$ 中间 $$b$$ 结尾 $c$');
  assert.deepEqual(segments.map(segment => segment.tex), ['a', 'b', 'c']);
  assert.deepEqual(segments.map(segment => segment.display), [false, true, false]);
});

test('math: split keeps surrounding text intact', () => {
  const parts = splitMathText('前 $x$ 后');
  assert.deepEqual(parts.map(part => part.type), ['text', 'math', 'text']);
  assert.equal(parts[1].tex, 'x');
});

test('math: plain text has a single text part', () => {
  assert.deepEqual(splitMathText('没有公式'), [{ type: 'text', value: '没有公式' }]);
});