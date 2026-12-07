import test from 'node:test';
import assert from 'node:assert/strict';

import { createExportModule } from '../../modules/export.js';

test('native export saves text and Word content through the provided callback', async () => {
  const saved = [];
  const module = createExportModule({
    getCurrentMd: () => '# Title\n\nBody',
    getExportName: extension => `document.${extension}`,
    renderMarkdown: markdown => `<h1>${markdown}</h1>`,
    escapeHtml: value => String(value),
    saveExportFile: async (name, content, encoding) => {
      saved.push({ name, content, encoding });
      return `/exports/${name}`;
    },
  });

  const text = await module.handleExport('txt');
  const word = await module.handleExport('docx');

  assert.equal(text.path, '/exports/document.txt');
  assert.equal(word.path, '/exports/document.doc');
  assert.deepEqual(saved.map(item => item.name), [
    'document.txt',
    'document.doc',
  ]);
  assert.equal(saved.every(item => item.encoding === 'utf8'), true);
});

test('TXT export preserves intraword underscores while stripping emphasis markers', async () => {
  const saved = [];
  const markdown = [
    '# Title',
    '',
    'INITIAL_CONTENT_MARKER and EDIT_SAVE_MARKER',
    '',
    'some__var__name and snake_case_name',
    '',
    '文档_草稿_最终 and 中文__变量__名',
    '',
    '_italic_ and __bold__',
  ].join('\n');
  const module = createExportModule({
    getCurrentMd: () => markdown,
    getExportName: () => 'document.txt',
    renderMarkdown: value => value,
    escapeHtml: value => String(value),
    saveExportFile: async (_name, content) => {
      saved.push(content);
      return '/exports/document.txt';
    },
  });

  await module.handleExport('txt');

  assert.equal(saved[0], [
    'Title',
    '',
    'INITIAL_CONTENT_MARKER and EDIT_SAVE_MARKER',
    '',
    'some__var__name and snake_case_name',
    '',
    '文档_草稿_最终 and 中文__变量__名',
    '',
    'italic and bold',
  ].join('\n'));
});

test('PDF export prefers the host print pipeline and reports it as printed', async () => {
  const calls = [];
  const module = createExportModule({
    getCurrentMd: () => '# 标题\n\n正文',
    getExportName: extension => `文档.${extension}`,
    renderMarkdown: markdown => `<h1>${markdown.split('\n')[0]}</h1>`,
    escapeHtml: value => String(value),
    saveExportFile: async () => { throw new Error('canvas path should not run'); },
    printHtml: async (html, name) => {
      calls.push({ html, name });
      return true;
    },
  });

  const result = await module.handleExport('pdf');
  assert.deepEqual(result, { printed: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, '文档.pdf');
  assert.equal(calls[0].html.includes('<h1># 标题</h1>'), true);
});
