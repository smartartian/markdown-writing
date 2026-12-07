import assert from 'node:assert/strict';
import test from 'node:test';

import {
  renderSearchResultsHtml,
  renderSearchSummary,
  searchResultDirLabel,
  searchResultFileName,
} from '../search-view.js';

test('文件名与目录标签按文档根裁剪', () => {
  assert.equal(searchResultFileName('/Users/me/docs/部署说明.md'), '部署说明.md');
  assert.equal(searchResultFileName('C:\\docs\\笔记\\a.md'), 'a.md');
  assert.equal(searchResultDirLabel('/Users/me/docs/部署说明.md', '/Users/me/docs'), '');
  assert.equal(searchResultDirLabel('/Users/me/docs/项目/说明.md', '/Users/me/docs'), '项目');
  assert.equal(searchResultDirLabel('/Users/me/docs/项目/说明.md', '/Users/me/docs/'), '项目');
  // 根目录之外的结果保留绝对路径，方便判断来源。
  assert.equal(searchResultDirLabel('/elsewhere/a.md', '/Users/me/docs'), '/elsewhere');
});

test('渲染结果时转义文件名与路径，并保留后端给的 <mark>', () => {
  const html = renderSearchResultsHtml({
    total: 1,
    hits: [{
      path: '/docs/<script>.md',
      title: '<b>危险</b>标题',
      snippet: { html: '使用 <mark>安装包</mark> 安装 &amp; 校验' },
    }],
  }, { root: '/docs' });

  assert.ok(!html.includes('<script>'), '路径里的尖括号必须被转义');
  assert.ok(html.includes('&lt;b&gt;危险&lt;/b&gt;标题'));
  assert.ok(html.includes('<mark>安装包</mark>'), '高亮标记要保留');
  assert.ok(html.includes('data-search-path="/docs/&lt;script&gt;.md"'));
  assert.ok(html.includes('&amp; 校验'), '后端已转义的实体不应被二次转义成 &amp;amp;');
});

test('没有结果时给出空态而不是空容器', () => {
  const html = renderSearchResultsHtml({ total: 0, hits: [] }, { emptyText: '没有找到匹配的内容。' });
  assert.ok(html.includes('search-results-empty'));
  assert.ok(html.includes('没有找到匹配的内容。'));
  assert.ok(!html.includes('search-result-list'));
});

test('超长片段退化为纯文本并截断，不留下半截标签', () => {
  const longText = '安'.repeat(400);
  const html = renderSearchResultsHtml({
    hits: [{ path: '/docs/a.md', title: 'a', snippet: { html: `<mark>${longText}</mark>` } }],
  });
  assert.ok(!html.includes('<mark>'), '退化后不应保留未闭合的高亮');
  assert.ok(html.includes('…'));
  assert.ok(html.length < longText.length + 500);
});

test('结果条数与耗时走可本地化的格式函数', () => {
  const format = values => `${values.count} 条结果 · ${values.elapsed} ms`;
  assert.equal(renderSearchSummary({ total: 12, elapsedMs: 8 }, { format }), '12 条结果 · 8 ms');
  assert.equal(renderSearchSummary({ total: 0, elapsedMs: 3 }, { format }), '');
  // 兼容直接给模板的用法（测试与无 i18n 场景）。
  assert.equal(renderSearchSummary({ total: 2, elapsedMs: 5 }, { template: '{count}/{elapsed}' }), '2/5');
});