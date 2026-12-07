/**
 * 侧栏搜索结果渲染。
 *
 * 结构与数据约定：
 * - 结果来自 sidecar 的 `index.search`，`snippet.html` 已在 Rust 侧做过转义，
 *   只包含原文文字和 <mark> 高亮，可以直接插入 DOM；
 * - 文件名与目录名在这里重新转义，不信任路径内容。
 *
 * 这里不用 ui/dom.js 的 escapeHtml：那个实现依赖 document，
 * 而本模块要保持纯函数，便于直接跑 Node 单元测试。
 */

const MAX_SNIPPET_LENGTH = 220;

function escapeHtmlText(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizePath(path) {
  return String(path || '').replace(/\\/g, '/');
}

export function searchResultFileName(path) {
  const normalized = normalizePath(path);
  const name = normalized.slice(normalized.lastIndexOf('/') + 1);
  return name || normalized;
}

/** 把绝对路径裁成相对文档根的目录标签；就在根目录时返回空串。 */
export function searchResultDirLabel(path, root) {
  const normalized = normalizePath(path);
  const dir = normalized.slice(0, normalized.lastIndexOf('/'));
  if (!dir) return '';
  const base = normalizePath(root).replace(/\/+$/, '');
  if (!base) return dir;
  if (dir === base) return '';
  if (dir.startsWith(base + '/')) return dir.slice(base.length + 1);
  return dir;
}

/** 片段过长时先按纯文本截断，避免把 <mark> 从中间切断。 */
function clampSnippet(html) {
  const source = typeof html === 'string' ? html : '';
  if (source.length <= MAX_SNIPPET_LENGTH) return source;
  const plain = source.replace(/<\/?mark>/g, '');
  if (plain.length <= MAX_SNIPPET_LENGTH) return source;
  // 退化处理：不做高亮，只保留开头的纯文本，保证不会显示半截标签。
  return escapeHtmlText(plain.slice(0, MAX_SNIPPET_LENGTH).trimEnd()) + '…';
}

export function renderSearchResultsHtml(result, options = {}) {
  const hits = Array.isArray(result?.hits) ? result.hits : [];
  const root = options.root || '';
  const emptyText = options.emptyText || '没有匹配的内容';

  if (hits.length === 0) {
    return `<div class="search-results-empty">${escapeHtmlText(emptyText)}</div>`;
  }

  const items = hits.map(hit => {
    const name = hit.title || searchResultFileName(hit.path);
    const dir = searchResultDirLabel(hit.path, root);
    const snippet = clampSnippet(hit.snippet?.html);
    return `
      <button class="search-result" type="button" role="option" data-search-path="${escapeHtmlText(hit.path)}">
        <span class="search-result-head">
          <span class="search-result-name">${escapeHtmlText(name)}</span>
          ${dir ? `<span class="search-result-dir">${escapeHtmlText(dir)}</span>` : ''}
        </span>
        <span class="search-result-snippet">${snippet}</span>
      </button>`;
  });

  return `<div class="search-result-list" role="listbox">${items.join('')}</div>`;
}

/** 结果条数提示，例如「12 条结果 · 8 ms」。 */
export function renderSearchSummary(result, options = {}) {
  const total = Number(result?.total) || 0;
  const elapsed = Number(result?.elapsedMs) || 0;
  if (total <= 0) return '';
  const values = { count: String(total), elapsed: String(elapsed) };
  // t() 会把未传参的占位符替换成空串，所以交给它做格式化，而不是先取模板再手填。
  if (typeof options.format === 'function') return options.format(values);
  const template = options.template || '{count} 条结果';
  return template.replace('{count}', values.count).replace('{elapsed}', values.elapsed);
}