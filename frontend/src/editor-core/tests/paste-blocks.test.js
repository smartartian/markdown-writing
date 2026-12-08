import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePastedBlocks, shouldPasteAsBlocks } from '../index.js';

test('paste-blocks: 单行粘贴不拆块', () => {
  assert.equal(shouldPasteAsBlocks('paragraph', '一行普通文字'), false);
  assert.equal(shouldPasteAsBlocks('paragraph', ''), false);
  assert.equal(shouldPasteAsBlocks('paragraph', null), false);
});

test('paste-blocks: 多行粘贴要拆块', () => {
  assert.equal(shouldPasteAsBlocks('paragraph', '第一段\n\n第二段'), true);
  assert.equal(shouldPasteAsBlocks('paragraph', '第一段\r\n第二段'), true);
  assert.equal(shouldPasteAsBlocks('heading', '# 标题\n正文'), true);
});

test('paste-blocks: 代码块里换行是内容，不拆', () => {
  assert.equal(shouldPasteAsBlocks('code', 'const a = 1;\nconst b = 2;'), false);
  assert.equal(shouldPasteAsBlocks('raw', 'a\nb'), false);
});

test('paste-blocks: 整篇 Markdown 解析成标题、段落与空行分隔', () => {
  const blocks = parsePastedBlocks('## 第1节 数据核对\n\n正文一段。\n\n## 第2节 数据核对\n\n正文两段。');
  assert.ok(blocks);
  const visible = blocks.filter(block => !block.attrs?.separator);
  assert.deepEqual(visible.map(block => block.type), ['heading', 'paragraph', 'heading', 'paragraph']);
  assert.equal(visible[0].raw.trim(), '## 第1节 数据核对');
  assert.equal(visible[0].attrs.level, 2);
  assert.ok(blocks.some(block => block.attrs?.separator));
});

test('paste-blocks: 列表与围栏代码块也认', () => {
  const blocks = parsePastedBlocks('- 一\n- 二\n\n```js\nconst a = 1;\n```');
  assert.ok(blocks);
  const visible = blocks.filter(block => !block.attrs?.separator);
  assert.deepEqual(visible.map(block => block.type), ['list', 'code']);
});

test('paste-blocks: 解析不出多块时返回 null，调用方退回逐字插入', () => {
  assert.equal(parsePastedBlocks('只有一行'), null);
  assert.equal(parsePastedBlocks(''), null);
  // 首块是空行（粘贴内容以换行开头）时也保返回 null
  assert.equal(parsePastedBlocks('\n\n正文'), null);
});