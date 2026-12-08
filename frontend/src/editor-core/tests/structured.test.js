import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectStructured,
  flattenStructured,
  parseYaml,
} from '../preview/structured.js';

test('detectStructured 认得 JSON 对象与数组', () => {
  const object = detectStructured('{"name":"Prime Mark","version":2,"tags":["md","desktop"]}');
  assert.equal(object.kind, 'json');
  assert.equal(object.value.name, 'Prime Mark');
  assert.deepEqual(object.value.tags, ['md', 'desktop']);

  const list = detectStructured('[1, 2, 3]');
  assert.equal(list.kind, 'json');
  assert.deepEqual(list.value, [1, 2, 3]);
});

test('detectStructured 认得 YAML 映射、序列、嵌套与标量类型', () => {
  const source = [
    'name: Prime Mark',
    'version: 0.6',
    'preview: true',
    'empty: null',
    'tags:',
    '  - markdown',
    '  - desktop',
    'editor:',
    '  font: Songti SC',
    '  sizes:',
    '    - 14',
    '    - 16',
  ].join('\n');
  const result = detectStructured(source);
  assert.equal(result.kind, 'yaml');
  assert.deepEqual(result.value, {
    name: 'Prime Mark',
    version: 0.6,
    preview: true,
    empty: null,
    tags: ['markdown', 'desktop'],
    editor: { font: 'Songti SC', sizes: [14, 16] },
  });
});

test('detectStructured 支持序列里的映射项', () => {
  const source = [
    'people:',
    '  - name: Ann',
    '    role: dev',
    '  - name: Bob',
    '    role: ops',
  ].join('\n');
  const result = detectStructured(source);
  assert.equal(result.kind, 'yaml');
  assert.deepEqual(result.value.people, [
    { name: 'Ann', role: 'dev' },
    { name: 'Bob', role: 'ops' },
  ]);
});

test('detectStructured 对普通文本返回 null，不误判', () => {
  assert.equal(detectStructured('这是一段普通中文，不是配置。'), null);
  assert.equal(detectStructured(''), null);
  assert.equal(detectStructured('# 只有标题'), null);
  assert.equal(detectStructured('见下：\n- 先这样\n- 再那样'), null);
});

test('flattenStructured 把嵌套结构压成带层级的行', () => {
  const rows = flattenStructured({ a: 1, b: { c: 'x' }, d: [true, null] });
  assert.deepEqual(
    rows.map(row => [row.depth, row.key, row.type]),
    [
      [0, 'a', 'number'],
      [0, 'b', 'object'],
      [1, 'c', 'string'],
      [0, 'd', 'array'],
      [1, '0', 'boolean'],
      [1, '1', 'null'],
    ],
  );
  assert.equal(rows[0].value, 1);
  assert.equal(rows[1].value, null);
});

test('YAML 注释与引号里的井号不会被当成注释', () => {
  const value = parseYaml('name: Prime Mark # 注释\nlabel: "a#b"');
  assert.equal(value.name, 'Prime Mark');
  assert.equal(value.label, 'a#b');
});