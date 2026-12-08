import { Marked, Renderer } from 'marked';
import { sanitizeMarkdownHtml } from './sanitizer.js';
import { highlightToHtml, normalizeLanguage } from './highlight.js';

function escapeAttribute(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function normalizeImageWidth(value) {
  const match = /^(\d{1,3})%$/.exec(String(value ?? '').trim());
  if (!match) return '';
  const percent = Number(match[1]);
  return percent >= 1 && percent <= 100 ? `${percent}%` : '';
}

const imageWidthExtension = {
  name: 'imageWidth',
  level: 'inline',
  start(source) {
    const index = source.indexOf('![');
    return index === -1 ? undefined : index;
  },
  tokenizer(source) {
    const match = /^!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)\s*\{\s*width\s*=\s*["']?(\d{1,3})%["']?\s*\}/.exec(source);
    if (!match) return undefined;
    const width = normalizeImageWidth(`${match[4]}%`);
    if (!width) return undefined;
    return {
      type: 'imageWidth',
      raw: match[0],
      href: match[2],
      title: match[3] || '',
      text: match[1],
      width,
    };
  },
  renderer(token) {
    const title = token.title ? ` title="${escapeAttribute(token.title)}"` : '';
    return `<img src="${escapeAttribute(token.href)}" alt="${escapeAttribute(token.text)}"${title} data-md-width="${token.width}">`;
  },
};

const highlightExtension = {
  name: 'highlight',
  level: 'inline',
  start(source) {
    return source.indexOf('==');
  },
  tokenizer(source) {
    const match = /^==([^=\n]+)==/.exec(source);
    if (!match) return undefined;
    return {
      type: 'highlight',
      raw: match[0],
      text: match[1],
      tokens: this.lexer.inlineTokens(match[1]),
    };
  },
  renderer(token) {
    return `<mark class="md-highlight">${this.parser.parseInline(token.tokens)}</mark>`;
  },
};

// 组件名按 MDX 惯例首字母大写；小写的 <div>/<br> 是普通内联 HTML，不走这条
const MDX_LINE_PATTERN = /^\s*<[A-Z][\w.]*(\s[^<>]*)?\/?>/;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function createMarkdownRendererInstance({ highlight = true } = {}) {
  const renderer = new Renderer();

  // 代码块：高亮只在「阅读态」渲染。可视区里正在编辑的块必须是纯文本，
  // 否则光标会落进 <span> 中间、输入被着色片段切断（见 plainCode 调用方）。
  renderer.code = function renderCode({ text, lang }) {
    const code = String(text ?? '');
    // mermaid 不是高亮语言，normalizeLanguage 会把它当作未知语言丢掉，
    // 但阅读态要靠 data-lang 认出图表块，所以单独留一手。
    const rawLang = String(lang ?? '').trim().toLowerCase().split(/[\s:,{]/)[0];
    const language = normalizeLanguage(lang) || (rawLang === 'mermaid' ? 'mermaid' : '');
    const languageAttr = language ? ` class="language-${escapeAttribute(language)}"` : '';
    const dataLang = language ? ` data-lang="${escapeAttribute(language)}"` : '';
    const highlighted = highlight ? highlightToHtml(code, language) : '';
    const body = highlighted || escapeHtml(code);
    return `<pre class="md-code"${dataLang}><code${languageAttr}>${body}</code></pre>\n`;
  };

  renderer.table = function renderTable({ header, rows }) {
    // 表头也包一层 <tr>：没有它，`thead > th` 这一层在 DOM 上不是「行」，
    // 表格的键盘导航（Tab 走单元格、加列）只能看到 tbody，表头会被漏掉。
    const headerHtml = `<tr>${header.map(cell => this.tablecell(cell)).join('')}</tr>`;
    const bodyHtml = rows
      .map(row => this.tablerow({ text: row.map(cell => this.tablecell(cell)).join('') }))
      .join('');

    return `<div class="md-table-wrap">
<table class="md-table">
<thead>
${headerHtml}</thead>
${bodyHtml ? `<tbody>
${bodyHtml}</tbody>
` : ''}</table>
</div>
`;
  };

  // GFM 任务列表勾选框：marked 默认产出 <input disabled type="checkbox">，
  // 这里只补一个类名供样式定位（反推回 Markdown 由 turndown 的 gfm 规则负责）。
  renderer.checkbox = function renderCheckbox({ checked }) {
    return `<input ${checked ? 'checked="" ' : ''}disabled="" type="checkbox" class="md-task"> `;
  };

  renderer.tablecell = function renderTableCell({ tokens, header, align }) {
    const tag = header ? 'th' : 'td';
    const scope = header ? ' scope="col"' : '';
    const alignment = align ? ` align="${align}"` : '';
    return `<${tag}${scope}${alignment}>${this.parser.parseInline(tokens)}</${tag}>
`;
  };

  return renderer;
}

export function createMarkdownRenderer({
  sanitize = sanitizeMarkdownHtml,
  options = {},
} = {}) {
  const renderer = createMarkdownRendererInstance();
  const marked = new Marked({
    breaks: true,
    gfm: true,
    ...options,
    renderer,
    extensions: [imageWidthExtension, highlightExtension, ...(options.extensions || [])],
  });

  // 阅读态与编辑态各用一份实例：同一份源码、只差代码块要不要着色。
  const plainRenderer = createMarkdownRendererInstance({ highlight: false });
  const plainMarked = new Marked({
    breaks: true,
    gfm: true,
    ...options,
    renderer: plainRenderer,
    extensions: [imageWidthExtension, highlightExtension, ...(options.extensions || [])],
  });

  function render(markdown, renderOptions = {}) {
    const source = String(markdown ?? '');
    const { plainCode = false, ...markedOptions } = renderOptions;
    // 单行 MDX 组件（<Component />）交给 marked 当 HTML 处理会被清洗成空内容，
    // 块在编辑器里就是一片空白，这里直接按等宽文本显示原文。
    if (MDX_LINE_PATTERN.test(source)) {
      return `<pre class="mdx-block"><code>${escapeHtml(source.trim())}</code></pre>`;
    }
    const parser = plainCode ? plainMarked : marked;
    const html = parser.parse(source, markedOptions);
    return sanitize(html);
  }

  return {
    marked,
    render,
  };
}
