import test from 'node:test';
import assert from 'node:assert/strict';
import { highlightToHtml, normalizeLanguage, tokenizeCode } from '../../markdown/highlight.js';

function stripTags(html) {
  return html.replace(/<[^>]*>/g, '');
}

function textOf(html) {
  return stripTags(html)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

test('normalizeLanguage maps aliases and rejects unknown languages', () => {
  assert.equal(normalizeLanguage('JavaScript'), 'js');
  assert.equal(normalizeLanguage('language-ts'), 'ts');
  assert.equal(normalizeLanguage('{python}'), 'python');
  assert.equal(normalizeLanguage('bash'), 'shell');
  assert.equal(normalizeLanguage('html'), 'markup');
  assert.equal(normalizeLanguage('brainfuck'), '');
  assert.equal(normalizeLanguage(''), '');
});

test('javascript keywords, strings and comments are tokenized', () => {
  const html = highlightToHtml('const a = "x<y"; // note', 'js');
  assert.match(html, /tok-kw">const</);
  assert.match(html, /tok-str">"x&lt;y"</);
  assert.match(html, /tok-com">\/\/ note</);
  assert.equal(textOf(html), 'const a = "x<y"; // note');
});

test('unknown language yields no highlight html', () => {
  assert.equal(highlightToHtml('some text', 'brainfuck'), '');
  assert.equal(tokenizeCode('some text', 'brainfuck'), null);
});

test('plain words are left unwrapped to keep the dom small', () => {
  const html = highlightToHtml('alpha beta gamma', 'js');
  assert.equal(html, 'alpha beta gamma');
});

test('numbers and function calls are distinguished', () => {
  const html = highlightToHtml('run(42);', 'js');
  assert.match(html, /tok-fn">run</);
  assert.match(html, /tok-num">42</);
});

test('python triple-quoted strings stay one token', () => {
  const html = highlightToHtml('def f():\n    """doc\n    string"""\n', 'python');
  assert.match(html, /tok-kw">def</);
  assert.match(html, /tok-str">"""doc\n {4}string"""</);
  assert.equal(textOf(html), 'def f():\n    """doc\n    string"""\n');
});

test('markup highlights tags and attributes without losing text', () => {
  const source = '<div class="box">hi</div>';
  const html = highlightToHtml(source, 'html');
  assert.match(html, /tok-tag">&lt;div</);
  assert.match(html, /tok-attr">class</);
  assert.match(html, /tok-str">"box"</);
  assert.equal(textOf(html), source);
});

test('sql treats keywords case-insensitively', () => {
  const html = highlightToHtml('select * from users', 'sql');
  assert.match(html, /tok-kw">select</);
  assert.match(html, /tok-kw">from</);
});

test('yaml keys are highlighted', () => {
  const html = highlightToHtml('name: vmark\ncount: 3\n', 'yaml');
  assert.match(html, /tok-key">name</);
  assert.match(html, /tok-num">3</);
});

test('highlighting never drops or reorders characters', () => {
  const samples = [
    ['const x = `a${b}c`;\nif (x) { return 1; }', 'js'],
    ['SELECT * FROM t WHERE id = 1;', 'sql'],
    ['{"a": 1, "b": [true, null]}', 'json'],
    ['<p title="a>b">text</p>', 'xml'],
    ['# comment\necho "hi" | grep a', 'shell'],
    ['impl Foo { fn bar(&self) -> u8 { 1 } }', 'rust'],
    ['func main() { fmt.Println("hi") }', 'go'],
  ];
  for (const [code, lang] of samples) {
    assert.equal(textOf(highlightToHtml(code, lang)), code, `${lang} round-trip`);
  }
});