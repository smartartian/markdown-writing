import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCjkMarkdown, formatCjkText, splitFencedCode } from '../text/cjk.js';

test('inserts a space between CJK and latin words or digits', () => {
  assert.equal(formatCjkText('使用VMark写作'), '使用 VMark 写作');
  assert.equal(formatCjkText('共100个'), '共 100 个');
  assert.equal(formatCjkText('第3章'), '第 3 章');
  assert.equal(formatCjkText('价格$50元'), '价格 $50 元');
});

test('does not touch text without CJK characters', () => {
  const source = 'npm run build -- --watch, then check v1.2.3';
  assert.equal(formatCjkText(source), source);
});

test('converts halfwidth punctuation that touches Chinese', () => {
  assert.equal(formatCjkText('你好,世界'), '你好，世界');
  assert.equal(formatCjkText('真的吗?'), '真的吗？');
  assert.equal(formatCjkText('注意: 这里'), '注意：这里');
  assert.equal(formatCjkText('中文(a)括号'), '中文（a）括号');
  assert.equal(formatCjkText('第一句. 第二句'), '第一句。第二句');
});

test('converts sentence-final period after latin or digits', () => {
  assert.equal(formatCjkText('售价 $999.'), '售价 $999。');
  assert.equal(formatCjkText('完成率 90%.'), '完成率 90%。');
});

test('converts straight quotes around Chinese text', () => {
  assert.equal(formatCjkText('他说"你好"然后走了'), '他说“你好”然后走了');
  assert.equal(formatCjkText("他说'好的'"), '他说‘好的’');
  // 纯英文引号保持原样
  assert.equal(formatCjkText('他说 "hello world"'), '他说 "hello world"');
});

test('keeps technical tokens intact', () => {
  assert.equal(formatCjkText('版本v1.2.3已发布'), '版本 v1.2.3 已发布');
  assert.equal(formatCjkText('耗时12:30完成'), '耗时 12:30 完成');
  assert.equal(formatCjkText('访问https://a.com/x?y=1查看'), '访问 https://a.com/x?y=1 查看');
  assert.equal(formatCjkText('发到a.b@c.com'), '发到 a.b@c.com');
  assert.equal(formatCjkText('用0xFF表示'), '用 0xFF 表示');
  assert.equal(formatCjkText('加上--verbose参数'), '加上 --verbose 参数');
  assert.equal(formatCjkText('运行`npm i`安装'), '运行 `npm i` 安装');
});

test('adds a space around emphasis markers next to Chinese', () => {
  assert.equal(formatCjkText('**中文**English'), '**中文** English');
  assert.equal(formatCjkText('English**中文**'), 'English **中文**');
});

test('leaves fenced code blocks untouched', () => {
  const source = [
    '中文text',
    '',
    '```js',
    'const a = 1; // 注释,中文',
    '```',
    '',
    '后文test',
  ].join('\n');
  const formatted = formatCjkMarkdown(source);
  assert.match(formatted, /```js\nconst a = 1; \/\/ 注释,中文\n```/);
  assert.match(formatted, /中文 text/);
  assert.match(formatted, /后文 test/);
});

test('splits fenced code into segments', () => {
  const segments = splitFencedCode('a\n```\ncode\n```\nb');
  assert.deepEqual(segments.map(segment => segment.code), [false, true, false]);
  assert.equal(segments[1].text, '```\ncode\n```');
});

test('formatting is idempotent', () => {
  const samples = [
    '共100个,价格$50元,温度25℃正常.',
    '打开v1.2.3版本,耗时12:30,完成率90%.',
    '他说"你好",然后离开!',
    '中文(a)括号,b: c',
  ];
  for (const sample of samples) {
    const once = formatCjkText(sample);
    assert.equal(formatCjkText(once), once, sample);
  }
});

test('keeps markdown block syntax intact', () => {
  assert.equal(formatCjkText('# 标题title'), '# 标题 title');
  assert.equal(formatCjkText('- 列表item'), '- 列表 item');
  assert.equal(formatCjkText('> 引用quote'), '> 引用 quote');
});