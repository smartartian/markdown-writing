import test from 'node:test';
import assert from 'node:assert/strict';
import { createMarkdownRenderer } from '../../markdown/renderer.js';
import { htmlToMarkdown } from '../wysiwyg.js';

const renderer = createMarkdownRenderer({ sanitize: html => html });

test('markdown renderer wraps tables and preserves alignment', () => {
  const html = renderer.render(
    '| Name | State | Note |\n'
    + '| :--- | :---: | ---: |\n'
    + '| Alice | Done | Ready |',
  );

  assert.match(html, /class="md-table-wrap"/);
  assert.match(html, /class="md-table"/);
  assert.match(html, /<th scope="col" align="left">Name<\/th>/);
  assert.match(html, /<th scope="col" align="center">State<\/th>/);
  assert.match(html, /<th scope="col" align="right">Note<\/th>/);
  assert.match(html, /<td align="left">Alice<\/td>/);
  assert.match(html, /<tbody>/);
});

test('markdown renderer wraps header cells in a table row', () => {
  const html = renderer.render('| a | b |\n| --- | --- |\n| 1 | 2 |');
  // 表头必须有 <tr>，否则键盘导航只能看到 tbody 的行
  assert.match(html, /<thead>\s*<tr><th[^>]*>a<\/th>\s*<th[^>]*>b<\/th>\s*<\/tr>/);
});

test('table html round-trips back to the same markdown', async () => {
  // 单元格编辑、加行加列都是「改 DOM → 反推 Markdown」，
  // 这条保证改完的表格不会写出多一行空行或者丢掉分隔行。
  const source = '| Name | State |\n| --- | --- |\n| Alice | Done |\n| Bob | Doing |';
  const html = renderer.render(source);
  const out = await htmlToMarkdown(html);
  assert.equal(out, source);
});

test('markdown renderer keeps gfm task lists and strikethrough', () => {
  const html = renderer.render('- [x] done\n- [ ] todo\n\n~~removed~~\n\n==highlighted==');

  // 勾选框必须带 md-task 类（样式定位）并且是 disabled 的只读控件。
  assert.match(html, /<input [^>]*type="checkbox" class="md-task">/);
  assert.match(html, /<input checked="" disabled=""/);
  assert.match(html, /<del>removed<\/del>/);
  assert.match(html, /<mark class="md-highlight">highlighted<\/mark>/);
});

test('markdown renderer supports percentage image widths', () => {
  const html = renderer.render('![Preview](./assets/preview.png){width=45%}');

  assert.match(html, /<img src="\.\/assets\/preview\.png" alt="Preview"/);
  assert.match(html, /data-md-width="45%"/);
});

test('markdown renderer shows single-line MDX components as text', () => {
  const html = renderer.render('<Component />');

  // 当 HTML 处理会被清洗掉，块变成空白，必须按等宽文本显示原文
  assert.match(html, /class="mdx-block"/);
  assert.match(html, /&lt;Component \/&gt;/);
  // 组件后面跟着文字时也要整段按原文显示，否则组件标签会被清洗掉、只剩尾巴
  assert.match(renderer.render('<Component />x'), /&lt;Component \/&gt;x/);
  // 普通小写内联 HTML 不受影响
  assert.equal(renderer.render('<div>inline</div>').includes('mdx-block'), false);
});
