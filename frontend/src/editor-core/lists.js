/**
 * 列表行编辑的纯函数集合。
 *
 * 编辑器把「连续的列表行」当成一个块保存，回车时如果按普通段落拆分，
 * 会在两块之间插入空行，列表就被拆断了。这里提供块内换行、缩进、
 * 反缩进所需的字符串处理，全部保持纯函数，便于单独测试。
 */

const LIST_ITEM_PATTERN = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/;

export const LIST_INDENT_UNIT = 4;

/** 解析一行列表项；不是列表行时返回 null。 */
export function parseListItem(line) {
  const match = LIST_ITEM_PATTERN.exec(String(line ?? ''));
  if (!match) return null;
  const [, indent, marker, space, content] = match;
  const ordered = /^\d/.test(marker);
  return {
    indent,
    indentWidth: indent.replace(/\t/g, '    ').length,
    marker,
    ordered,
    number: ordered ? Number.parseInt(marker, 10) : null,
    delimiter: ordered ? marker.slice(-1) : '',
    space,
    content,
  };
}

/** 把一行拆成 [{text, item}]，方便按「第几个列表项」定位。 */
export function splitLines(raw) {
  const text = String(raw ?? '');
  if (!text) return [];
  const trailingNewline = text.endsWith('\n');
  const body = trailingNewline ? text.slice(0, -1) : text;
  const lines = body.split('\n');
  return lines.map(line => ({ text: line, item: parseListItem(line) }));
}

function joinLines(lines, trailingNewline) {
  const body = lines.join('\n');
  return trailingNewline ? `${body}\n` : body;
}

/** 列表项在块内的序号（只数列表行，跳过续行）。 */
export function listItemLines(raw) {
  const entries = splitLines(raw);
  const indices = [];
  entries.forEach((entry, index) => {
    if (entry.item) indices.push(index);
  });
  return indices;
}

/**
 * 去掉列表末尾的空项。
 * 粘贴整行文本时剪贴板几乎总带一个结尾换行，反推回来就会凭空多出一项
 * 「7.」这种没有任何内容的编号。这里只裁末尾，中间的空项保持原样。
 */
const EMPTY_ITEM_PATTERN = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]*$/;

export function trimTrailingEmptyListItems(raw) {
  const text = String(raw ?? '');
  const entries = splitLines(text);
  if (!entries.length) return text;
  let end = entries.length;
  while (end > 0) {
    const { text: line, item } = entries[end - 1];
    if (!line.trim()) {
      // 末尾的纯空行跟着空项一起收掉。
      end -= 1;
      continue;
    }
    // 「7.」这种只有标记没有内容的行不算合法列表项，单独认一下。
    const empty = (item && item.content.trim() === '') || EMPTY_ITEM_PATTERN.test(line);
    if (!empty) break;
    end -= 1;
  }
  if (end === entries.length || end === 0) return text;
  return joinLines(entries.slice(0, end).map(entry => entry.text), text.endsWith('\n'));
}

const INLINE_MARKERS = /[*_~`[\]]/;

/**
 * 把「渲染后的纯文本偏移」换算成「原始 Markdown 偏移」。
 * 只处理加粗、斜体、行内代码这类零宽标记；匹配不到就退到行尾。
 */
export function plainOffsetToRawOffset(content, plainOffset) {
  const text = String(content ?? '');
  const target = Math.max(0, plainOffset | 0);
  if (target <= 0) return 0;
  let plain = '';
  const map = [];
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '\\' && index + 1 < text.length) {
      plain += text[index + 1];
      map.push(index + 1);
      index++;
      continue;
    }
    if (INLINE_MARKERS.test(char)) continue;
    plain += char;
    map.push(index);
  }
  if (target >= plain.length) return text.length;
  return map[target] ?? text.length;
}

const TASK_PREFIX = /^(\[[ xX]\]\s+)/;

/** 任务列表项的内容渲染后没有 `[ ]`，比对纯文本偏移时要先摘掉这段前缀。 */
function splitTaskPrefix(content) {
  const match = TASK_PREFIX.exec(String(content ?? ''));
  if (!match) return { prefix: 0, text: String(content ?? '') };
  return { prefix: match[1].length, text: String(content ?? '').slice(match[1].length) };
}

/** 按「第几个列表项」定位到块内的行（0 起，跳过续行）。 */
export function lineAtItemIndex(raw, itemIndex) {
  const entries = splitLines(raw);
  let seen = -1;
  for (let index = 0; index < entries.length; index++) {
    const item = entries[index].item;
    if (!item) continue;
    seen += 1;
    if (seen === itemIndex) {
      const content = splitTaskPrefix(item.content);
      return {
        lineIndex: index,
        item,
        prefixLength: content.prefix,
        plainLength: content.text.length,
      };
    }
  }
  return null;
}

/** 把行内纯文本偏移换算成该行内容在 Markdown 里的偏移。 */
export function lineOffsetToRawOffset(hit, plainInLine = 0) {
  if (!hit?.item) return 0;
  const { text } = splitTaskPrefix(hit.item.content);
  return (hit.prefixLength || 0) + plainOffsetToRawOffset(text, plainInLine);
}

/** 该行后面紧跟的续行（非空、且不是新的列表项）在块内的行号。 */
function continuationIndices(entries, lineIndex) {
  const indices = [];
  for (let index = lineIndex + 1; index < entries.length; index++) {
    const entry = entries[index];
    if (entry.item || !entry.text.trim()) break;
    indices.push(index);
  }
  return indices;
}

/** 上方最近同级项的「内容列」宽度，用来决定子项该缩进到哪一列。 */
function siblingContentColumn(entries, lineIndex) {
  const current = entries[lineIndex]?.item;
  if (!current) return null;
  for (let index = lineIndex - 1; index >= 0; index--) {
    const item = entries[index].item;
    if (!item) continue;
    if (item.indentWidth === current.indentWidth) {
      return item.indentWidth + item.marker.length + item.space.length;
    }
    if (item.indentWidth < current.indentWidth) return null;
  }
  return null;
}

/**
 * 同级项下面已经有子项时，沿用那个子项的缩进宽度，
 * 免得同一个列表里出现「4 空格」和「3 空格」两种写法。
 */
function childIndentHint(entries, lineIndex) {
  const current = entries[lineIndex]?.item;
  if (!current) return null;
  for (let index = lineIndex - 1; index >= 0; index--) {
    const item = entries[index].item;
    if (!item) continue;
    if (item.indentWidth < current.indentWidth) return null;
    if (item.indentWidth > current.indentWidth) continue;
    const next = entries[index + 1];
    if (!next) return null;
    const width = next.item ? next.item.indentWidth : lineIndentWidth(next.text);
    return next.text.trim() && width > current.indentWidth ? width : null;
  }
  return null;
}

/** 上方最近的上级项；已是第一层时返回 null。 */
function parentItem(entries, lineIndex) {
  const current = entries[lineIndex]?.item;
  if (!current || current.indentWidth === 0) return null;
  for (let index = lineIndex - 1; index >= 0; index--) {
    const item = entries[index].item;
    if (!item) continue;
    if (item.indentWidth < current.indentWidth) return item;
  }
  return null;
}

/** 把某一行的缩进（含它的续行）改成新的宽度。 */
function reindentLines(lines, lineIndex, continuation, width) {
  const indent = ' '.repeat(Math.max(0, width));
  lines[lineIndex] = indent + lines[lineIndex].replace(/^[ \t]*/, '');
  continuation.forEach(index => {
    lines[index] = indent + lines[index].trimStart();
  });
}

/** 一行前面的空格数（制表符按 4 列算），续行也用它判断层级。 */
function lineIndentWidth(text) {
  const match = /^[ \t]*/.exec(String(text ?? ''));
  return match ? match[0].replace(/\t/g, '    ').length : 0;
}

/**
 * 新项该插在哪一行：当前项的续行和子项都算它的内容，
 * 新项要落在整棵子树之后，否则子项会被后一项接管（列表看起来就散架了）。
 */
function insertionIndex(entries, lineIndex) {
  const base = entries[lineIndex].item.indentWidth;
  let at = lineIndex + 1;
  while (at < entries.length) {
    const text = entries[at].text;
    if (!text.trim()) break;
    const width = entries[at].item ? entries[at].item.indentWidth : lineIndentWidth(text);
    if (width <= base) break;
    at += 1;
  }
  return at;
}

/** 回车后新起的那一项用的标记：有序项编号 +1，无序项沿用同一个符号。 */
function nextMarker(item) {
  return item.ordered ? `${(item.number || 0) + 1}${item.delimiter || '.'}` : item.marker;
}

/**
 * 回车：在当前项里插入一个新项。
 * - 光标在行尾：直接在下面追加一个空项（编号 +1）
 * - 光标在行中：把内容拆成两项
 * - 内容为空：交给 exitEmptyListItem 处理，不留下空编号行
 */
export function continueList(raw, lineIndex, caretInContent) {
  const text = String(raw ?? '');
  const entries = splitLines(text);
  const item = entries[lineIndex]?.item;
  if (!item) return null;
  if (!item.content.trim()) return { kind: 'empty', raw: text };

  const caret = Math.max(0, Math.min(Number(caretInContent) || 0, item.content.length));
  const head = item.content.slice(0, caret);
  const tail = item.content.slice(caret);
  const lines = entries.map(entry => entry.text);
  const nextLine = item.indent + nextMarker(item) + item.space + tail;
  const at = insertionIndex(entries, lineIndex);
  const nextItemIndex = entries
    .slice(0, at)
    .filter(entry => entry.item)
    .length;

  if (!tail) {
    lines.splice(at, 0, nextLine);
    return { kind: 'continue', raw: joinLines(lines, text.endsWith('\n')), lineIndex: at, newItemIndex: nextItemIndex, contentOffset: 0 };
  }
  lines[lineIndex] = item.indent + item.marker + item.space + head;
  lines.splice(at, 0, nextLine);
  return { kind: 'split', raw: joinLines(lines, text.endsWith('\n')), lineIndex: at, newItemIndex: nextItemIndex, contentOffset: 0 };
}

/**
 * 空项再回车：先降一级缩进，已经在最外层就整行去掉并退出列表。
 */
export function exitEmptyListItem(raw, lineIndex) {
  const text = String(raw ?? '');
  const entries = splitLines(text);
  const item = entries[lineIndex]?.item;
  if (!item) return null;
  if (item.indentWidth > 0) {
    const lines = entries.map(entry => entry.text);
    reindentLines(lines, lineIndex, continuationIndices(entries, lineIndex), 0);
    return { kind: 'outdent', raw: joinLines(lines, text.endsWith('\n')), lineIndex };
  }
  const lines = entries.map(entry => entry.text);
  lines.splice(lineIndex, 1);
  return { kind: 'exit', raw: `${joinLines(lines, false)}\n`, lineIndex };
}

/** Tab：把这一行降为上方同级项的子项，缩进对齐到父项的内容列。 */
export function indentListLine(raw, lineIndex, unit = LIST_INDENT_UNIT) {
  const text = String(raw ?? '');
  const entries = splitLines(raw);
  if (!entries[lineIndex]?.item) return null;
  // 优先沿用同级项下已有的子项缩进；都没有时按内容列算，再退到设置里的缩进宽度。
  const width = childIndentHint(entries, lineIndex)
    ?? siblingContentColumn(entries, lineIndex)
    ?? Math.max(1, Number(unit) || LIST_INDENT_UNIT);
  const lines = entries.map(entry => entry.text);
  reindentLines(lines, lineIndex, continuationIndices(entries, lineIndex), width);
  return { kind: 'indent', raw: joinLines(lines, text.endsWith('\n')), lineIndex, width };
}

/** Shift+Tab：把这一行提升到上一层级。 */
export function outdentListLine(raw, lineIndex) {
  const text = String(raw ?? '');
  const entries = splitLines(raw);
  const current = entries[lineIndex]?.item;
  if (!current) return null;
  if (current.indentWidth === 0) return { kind: 'exit', raw: text };
  const parent = parentItem(entries, lineIndex);
  const width = Math.max(0, parent ? parent.indentWidth : 0);
  const lines = entries.map(entry => entry.text);
  reindentLines(lines, lineIndex, continuationIndices(entries, lineIndex), width);
  return { kind: 'outdent', raw: joinLines(lines, text.endsWith('\n')), lineIndex, width };
}

/**
 * 按层级重排有序列表的编号：每进入一层子列表就从 1 开始，
 * 同级依次递增。Tab 把一项变成子项后，它应该从 1.1 重新计数，
 * 而不是把原来的 3. 带进子层（那样渲染出来是 “3.” 而不是 “2.1”）。
 */
export function renumberOrderedList(raw) {
  const text = String(raw ?? '');
  const entries = splitLines(text);
  if (!entries.length) return text;
  const lines = entries.map(entry => entry.text);
  const stack = [];

  entries.forEach((entry, index) => {
    const item = entry.item;
    if (!item) {
      // 空行只是松散列表的分隔，不打断编号；其他文本说明列表已经结束。
      if (entry.text.trim()) stack.length = 0;
      return;
    }
    while (stack.length && stack[stack.length - 1].indent > item.indentWidth) stack.pop();
    const top = stack[stack.length - 1];
    if (top && top.indent === item.indentWidth) {
      if (item.ordered) {
        lines[index] = item.indent + `${top.next}${item.delimiter || '.'}` + item.space + item.content;
      }
      top.next += 1;
      return;
    }
    stack.push({ indent: item.indentWidth, next: 2 });
    if (item.ordered) {
      lines[index] = item.indent + `1${item.delimiter || '.'}` + item.space + item.content;
    }
  });

  return joinLines(lines, text.endsWith('\n'));
}

/**
 * 块首退格把两块并成一块：同类型直接接上，跨类型用换行隔开，
 * 返回合并后的 Markdown 和光标该落在的偏移（拼接点）。
 */
export function mergeBlockMarkdown(previousRaw, currentRaw, sameType = true) {
  const previous = String(previousRaw ?? '');
  const current = String(currentRaw ?? '');
  if (!current) return { raw: previous, caret: previous.length };
  return {
    raw: sameType ? `${previous}${current}` : `${previous}\n${current}`,
    caret: previous.length,
  };
}

/** 供 UI 判断是否需要对 Tab 做特殊处理。 */
export function isListRaw(raw) {
  return listItemLines(raw).length > 0;
}