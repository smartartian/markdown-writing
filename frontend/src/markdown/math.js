// 公式：把 Markdown 文本里的 $...$ / $$...$$ 找出来，交给 KaTeX 渲染。
// 这里只做「找」和「换成 DOM」，不碰 Markdown 解析器——公式在富文本里是独立节点，
// 一旦被 marked 拆成强调/下划线就会碎掉。
//
// 约定：
// - 行内公式 $x$，块级公式 $$x$$（可跨行），都要求定界符后紧跟非空白字符；
// - 反斜杠转义的 \$ 是普通文本；
// - 行内代码与围栏代码里的内容不当公式，交给调用方（DOM 层已经跳过 pre/code）。

const INLINE_MATH = /\$([^$\n]+?)\$/g;

export function findMathSegments(text) {
  const source = String(text ?? '');
  const segments = [];
  let index = 0;

  while (index < source.length) {
    const char = source[index];
    if (char === '\\') {
      index += 2;
      continue;
    }
    if (char !== '$') {
      index += 1;
      continue;
    }

    const isBlock = source[index + 1] === '$';
    const openLength = isBlock ? 2 : 1;
    const contentStart = index + openLength;
    // `$ 5` 这种（货币、纯符号）不算公式开头；块级公式允许 $$ 后直接换行
    const leading = source[contentStart];
    if (contentStart >= source.length || (isBlock ? false : /\s/.test(leading))) {
      index += openLength;
      continue;
    }

    let cursor = contentStart;
    let close = -1;
    while (cursor < source.length) {
      if (source[cursor] === '\\') {
        cursor += 2;
        continue;
      }
      if (source[cursor] !== '$') {
        cursor += 1;
        continue;
      }
      if (isBlock) {
        if (source[cursor + 1] === '$') {
          close = cursor;
          break;
        }
        cursor += 1;
        continue;
      }
      // 行内公式不跨行
      if (/\n/.test(source.slice(contentStart, cursor))) break;
      if (/\s/.test(source[cursor - 1])) {
        cursor += 1;
        continue;
      }
      close = cursor;
      break;
    }

    if (close === -1 || close === contentStart) {
      index += openLength;
      continue;
    }

    const tex = source.slice(contentStart, close);
    if (!tex.trim()) {
      index += openLength;
      continue;
    }
    const end = close + openLength;
    segments.push({ start: index, end, tex, display: isBlock, raw: source.slice(index, end) });
    index = end;
  }

  return segments;
}

export function hasMath(text) {
  return findMathSegments(text).length > 0;
}

let katexPromise = null;

function loadKatex() {
  if (!katexPromise) {
    katexPromise = import('katex').then(module => module.default || module);
  }
  return katexPromise;
}

export async function renderMathToString(tex, { displayMode = false, throwOnError = false, output = 'html' } = {}) {
  const katex = await loadKatex();
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError,
      strict: 'ignore',
      // 单文件 HTML 导出没有 KaTeX 字体，改用 MathML：浏览器原生能排
      output,
    });
  } catch (error) {
    return `<span class="math-broken" title="${String(error?.message || error).replace(/"/g, '&quot;')}">${tex}</span>`;
  }
}

// 把一段纯文本按公式切片，回调负责把公式和普通文本拼成 DOM。
export function splitMathText(text) {
  const segments = findMathSegments(text);
  if (!segments.length) return [{ type: 'text', value: String(text ?? '') }];
  const parts = [];
  let cursor = 0;
  for (const segment of segments) {
    if (segment.start > cursor) {
      parts.push({ type: 'text', value: text.slice(cursor, segment.start) });
    }
    parts.push({ type: 'math', tex: segment.tex, display: segment.display, raw: segment.raw });
    cursor = segment.end;
  }
  if (cursor < text.length) parts.push({ type: 'text', value: text.slice(cursor) });
  return parts;
}

const SKIP_TAGS = new Set(['PRE', 'CODE', 'SCRIPT', 'STYLE', 'TEXTAREA', 'KBD', 'SAMP']);
const SKIP_CLASSES = ['.katex', '.block-source', '.block.active', '.math-broken'];

function shouldSkip(element) {
  if (!element) return false;
  if (SKIP_TAGS.has(element.tagName)) return true;
  return SKIP_CLASSES.some(selector => {
    try { return element.closest(selector) !== null; } catch (error) { return false; }
  });
}

function collectTextNodes(root, sink) {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  let node = walker.nextNode();
  while (node) {
    const value = node.nodeValue || '';
    if (value.includes('$') && !shouldSkip(node.parentElement)) sink.push(node);
    node = walker.nextNode();
  }
  return sink;
}

// 整段就是一个 $$...$$ 的块公式：marked 会把多行公式拆成好几个文本节点
// （反斜杠转义处会断开），单独按文本节点扫是永远配不成对的，所以在元素这一层先兜住。
const BLOCK_FORMULA = /^\$\$([\s\S]+?)\$\$$/;

async function renderBlockFormulaParagraphs(root, { output = 'html' } = {}) {
  const doc = root.ownerDocument;
  let rendered = 0;
  for (const element of [...root.querySelectorAll('p')]) {
    if (shouldSkip(element)) continue;
    if (element.querySelector('.katex, [data-math-tex]')) continue;
    const text = (element.textContent || '').trim();
    const match = text.match(BLOCK_FORMULA);
    if (!match || !match[1].trim()) continue;

    const holder = doc.createElement('span');
    holder.className = 'math-block';
    holder.dataset.mathTex = match[1].trim();
    holder.innerHTML = await renderMathToString(holder.dataset.mathTex, { displayMode: true, output });
    element.replaceChildren(holder);
    rendered += 1;
  }
  return rendered;
}

// 就地替换 DOM 里的公式。第二次调用不会重复渲染（已经生成 .katex 的节点被跳过）。
export async function decorateMath(root, { output = 'html' } = {}) {
  if (!root || typeof root.ownerDocument?.createTreeWalker !== 'function') return 0;
  let rendered = await renderBlockFormulaParagraphs(root, { output });

  const nodes = collectTextNodes(root, []);
  if (!nodes.length) return rendered;
  for (const node of nodes) {
    const parts = splitMathText(node.nodeValue || '');
    if (!parts.some(part => part.type === 'math')) continue;

    // 只有「这一行除了公式什么都没有」才排成块级；夹在句子里的 $$...$$ 按行内画，
    // 否则一句话会被切成三行，读起来莫名其妙。
    const loneFormula = parts.filter(part => part.type === 'text').every(part => !part.value.trim())
      && parts.filter(part => part.type === 'math').length === 1;

    const fragment = node.ownerDocument.createDocumentFragment();
    for (const part of parts) {
      if (part.type === 'text') {
        fragment.appendChild(node.ownerDocument.createTextNode(part.value));
        continue;
      }
      const displayMode = part.display && loneFormula;
      const holder = node.ownerDocument.createElement('span');
      holder.className = displayMode ? 'math-block' : 'math-inline';
      holder.dataset.mathTex = part.tex;
      holder.innerHTML = await renderMathToString(part.tex, {
        output, displayMode });
      fragment.appendChild(holder);
      rendered += 1;
    }
    node.parentNode?.replaceChild(fragment, node);
  }

  return rendered;
}