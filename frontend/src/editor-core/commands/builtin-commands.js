import { createBlockId } from '../model/id.js';
import { BLOCK_TYPES, createBlock } from '../model/types.js';
import {
  indentListLine,
  isListRaw,
  outdentListLine,
  parseListItem,
} from '../lists.js';
import { createPosition, createSelection } from '../selection/model.js';
import { inlinePositionToTextOffset } from '../selection/inline-path.js';
import { formatCjkMarkdown } from '../text/cjk.js';
import { createCommandRegistry } from './command-registry.js';

function globalOffset(position) {
  return position.path?.length
    ? inlinePositionToTextOffset(position.blockChildren || [], position.path, position.offset)
    : position.offset;
}

// 任务项的行首标记（允许引用前缀 `> ` 与缩进）：`- [ ] x` / `> 1. [x] y`
const TASK_LINE_PATTERN = /^([ \t]*(?:>[ \t]*)*(?:[-*+]|\d+[.)])[ \t]+)\[([ xX])\]/;

function selectionRange(session) {
  const selection = session.selection;
  if (!selection || selection.anchor.blockId !== selection.head.blockId) return null;
  const block = session.document.getBlock(selection.anchor.blockId);
  if (!block) return null;
  const anchor = globalOffset({ ...selection.anchor, blockChildren: block.children });
  const head = globalOffset({ ...selection.head, blockChildren: block.children });
  return {
    block,
    start: Math.min(anchor, head),
    end: Math.max(anchor, head),
  };
}

function applyReplace(session, blockId, raw, caret, meta = {}) {
  const transaction = session.createTransaction(meta).replace(blockId, raw);
  const result = session.apply(transaction, {
    coalesceKey: meta.coalesceKey || null,
  });
  // 走 setSelection：命令改完之后的光标要能被撤销/重做还原。
  session.setSelection(createSelection(
    createPosition(blockId, caret),
    createPosition(blockId, caret),
  ));
  return result;
}

export function createBuiltinCommands() {
  const registry = createCommandRegistry();

  const wrapSelection = marker => ({ session }) => {
    const range = selectionRange(session);
    if (!range) return null;
    const raw = range.block.raw;
    const len = marker.length;
    const selectedText = raw.slice(range.start, range.end);
    // 选区两侧已经包着同一个标记：再按一次是取消格式，不能叠成 ==== 那样的空标记
    if (raw.slice(Math.max(0, range.start - len), range.start) === marker
      && raw.slice(range.end, range.end + len) === marker) {
      const next = raw.slice(0, range.start - len) + selectedText + raw.slice(range.end + len);
      return applyReplace(session, range.block.id, next, range.end - len, {
        source: 'command',
        coalesceKey: null,
      });
    }
    // 选中的内容本身就带着完整标记（整段 `==文本==`）：同样当作取消
    if (selectedText.length >= len * 2
      && selectedText.startsWith(marker)
      && selectedText.endsWith(marker)) {
      const inner = selectedText.slice(len, selectedText.length - len);
      const next = raw.slice(0, range.start) + inner + raw.slice(range.end);
      return applyReplace(session, range.block.id, next, range.start + inner.length, {
        source: 'command',
        coalesceKey: null,
      });
    }
    // 没有选中内容时插入占位文本（沿用应用原有习惯：空标记对 ``、**** 会被 Markdown 解析成
    // 代码块 / 分割线）。光标停在占位文本之后、闭合标记之前，接着输入的内容仍落在标记里。
    const text = selectedText || '文本';
    const replacement = marker + text + marker;
    const replaced = raw.slice(0, range.start) + replacement + raw.slice(range.end);
    return applyReplace(session, range.block.id, replaced, range.start + marker.length + text.length, {
      source: 'command',
      coalesceKey: null,
    });
  };

  registry.register('toggleStrong', wrapSelection('**'));
  registry.register('toggleEmphasis', wrapSelection('*'));
  registry.register('toggleInlineCode', wrapSelection('`'));
  registry.register('toggleStrike', wrapSelection('~~'));
  registry.register('toggleHighlight', wrapSelection('=='));

  registry.register('insertLink', ({ session }) => {
    const range = selectionRange(session);
    if (!range) return null;
    const selected = range.block.raw.slice(range.start, range.end);
    const label = selected || '链接文本';
    const replacement = `[${label}](url)`;
    const raw = range.block.raw.slice(0, range.start) + replacement + range.block.raw.slice(range.end);
    const urlOffset = range.start + 1 + label.length + 2;
    return applyReplace(session, range.block.id, raw, urlOffset, { source: 'command' });
  });

  registry.register('toggleHeading', ({ session }) => {
    const range = selectionRange(session);
    if (!range) return null;
    const lineStart = range.block.raw.lastIndexOf('\n', range.start - 1) + 1;
    const lineEnd = range.block.raw.indexOf('\n', lineStart);
    const end = lineEnd === -1 ? range.block.raw.length : lineEnd;
    const line = range.block.raw.slice(lineStart, end);
    const nextLine = /^#{1,6}\s/.test(line)
      ? line.replace(/^#{1,6}\s/, '## ')
      : '## ' + line;
    const raw = range.block.raw.slice(0, lineStart) + nextLine + range.block.raw.slice(end);
    return applyReplace(session, range.block.id, raw, lineStart + nextLine.length, {
      source: 'command',
    });
  });

  registry.register('setHeading', ({ session, level = 1 }) => {
    const range = selectionRange(session);
    if (!range) return null;
    const normalizedLevel = Math.max(0, Math.min(6, Number(level) || 0));
    const content = range.block.raw.replace(/^#{1,6}\s+/, '');
    const raw = normalizedLevel > 0
      ? `${'#'.repeat(normalizedLevel)} ${content}`
      : content;
    return applyReplace(session, range.block.id, raw, raw.length, { source: 'command' });
  });

  registry.register('toggleCodeBlock', ({ session }) => {
    const range = selectionRange(session);
    if (!range) return null;
    // 块 raw 通常自带结尾换行：直接拼会多出一个空行，拆围栏后也要补回结尾换行，
    // 不然解除代码块的那一段会和下面一段粘在一起。
    const body = range.block.raw.replace(/\n+$/, '');
    const raw = /^```[\s\S]*```$/.test(body.trim())
      ? `${body.replace(/^```[^\n]*\n?/, '').replace(/\n?```\s*$/, '').replace(/\n+$/, '')}\n`
      : `\`\`\`\n${body}\n\`\`\`\n`;
    return applyReplace(session, range.block.id, raw, raw.length, { source: 'command' });
  });

  registry.register('toggleQuote', ({ session }) => toggleLinePrefix(session, /^>\s?/, '> '));
  registry.register('toggleUnorderedList', ({ session }) => toggleLinePrefix(session, /^(?:[-*+]|\d+[.)])\s+/, '- '));
  registry.register('toggleOrderedList', ({ session }) => toggleLinePrefix(session, /^(?:[-*+]|\d+[.)])\s+/, '1. '));
  registry.register('toggleTaskList', ({ session }) => toggleLinePrefix(session, /^[-*+]\s+\[[ xX]\]\s+/, '- [ ] '));

  // 勾选框点击（可视区点 `.md-task` 时走这里）：把光标所在行的 `[ ]` / `[x]` 互换。
  // `[ ]` 与 `[x]` 等长，光标可以原地不动。
  registry.register('toggleTaskChecked', ({ session }) => {
    const range = selectionRange(session);
    if (!range) return null;
    const raw = range.block.raw;
    const lineStart = raw.lastIndexOf('\n', Math.max(0, range.start - 1)) + 1;
    const lineEndIndex = raw.indexOf('\n', lineStart);
    const lineEnd = lineEndIndex === -1 ? raw.length : lineEndIndex;
    const line = raw.slice(lineStart, lineEnd);
    const match = TASK_LINE_PATTERN.exec(line);
    if (!match) return null;
    const nextLine = `${match[1]}[${match[2].toLowerCase() === 'x' ? ' ' : 'x'}]${line.slice(match[0].length)}`;
    const nextRaw = raw.slice(0, lineStart) + nextLine + raw.slice(lineEnd);
    return applyReplace(session, range.block.id, nextRaw, range.start, { source: 'command' });
  });

  registry.register('insertMdx', ({ session }) => {
    const selection = session.selection;
    const block = selection ? session.document.getBlock(selection.anchor.blockId) : null;
    if (!block) return null;
    return insertBlockAfter(session, block, '<Component />\n');
  });

  registry.register('insertTable', ({ session }) => {
    const selection = session.selection;
    const block = selection ? session.document.getBlock(selection.anchor.blockId) : null;
    if (!block) return null;
    // 块 raw 与段落一致地以换行结尾，separator 才能恒定为单个 '\n'
    const table = '| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |\n';
    return insertBlockAfter(session, block, table, BLOCK_TYPES.TABLE);
  });

  registry.register('duplicateBlock', ({ session }) => {
    const selection = session.selection;
    if (!selection) return null;
    const block = session.document.getBlock(selection.anchor.blockId);
    if (!block) return null;
    const index = session.document.getBlockIndex(block.id);
    const blocks = session.document.blocks;
    const copy = createBlock({
      id: createBlockId('copy'),
      type: block.type,
      raw: block.raw,
      attrs: block.attrs,
      children: block.children,
    });
    const transaction = session.createTransaction({ source: 'command' });
    // 副本要自成一段：前后都得有空行，否则会和原块或下一段折叠进同一个段落
    let at = index + 1;
    if (isSeparatorBlock(blocks[at])) {
      at += 1;
    } else {
      transaction.insert(at, separatorAfter(block.raw));
      at += 1;
    }
    const following = blocks[at];
    transaction.insert(at, copy);
    if (following && !isSeparatorBlock(following)) {
      transaction.insert(at + 1, separatorAfter(copy.raw));
    }
    return session.apply(transaction);
  });

  registry.register('deleteBlock', ({ session }) => {
    const selection = session.selection;
    if (!selection || session.document.blocks.length <= 1) return null;
    const transaction = session.createTransaction({ source: 'command' }).remove(selection.anchor.blockId);
    return session.apply(transaction);
  });

  registry.register('moveBlockUp', ({ session }) => moveBlock(session, -1));
  registry.register('moveBlockDown', ({ session }) => moveBlock(session, 1));

  registry.register('indentList', ({ session, size = 4 }) => indentBlock(session, true, size));
  registry.register('outdentList', ({ session, size = 4 }) => indentBlock(session, false, size));

  // 中文排版整理：整篇按块跑一遍纯文本规则，代码块整体跳过。
  // 只有真的改动了才提交事务，否则一次空按会平白多出一个撤销步。
  registry.register('formatCjk', ({ session }) => {
    const transaction = session.createTransaction({ source: 'command' });
    let changed = false;
    for (const block of session.document.blocks) {
      if (block.attrs?.separator || block.type === BLOCK_TYPES.CODE) continue;
      const next = formatCjkMarkdown(block.raw);
      if (next === block.raw) continue;
      transaction.replace(block.id, next);
      changed = true;
    }
    if (!changed) return null;
    const selection = session.selection;
    const result = session.apply(transaction, { coalesceKey: null });
    // 整理的是整篇文本，光标不该被折到某个块首，保持原来的选区
    if (selection) session.setSelection(selection);
    return result;
  });

  return registry;
}

// 表格、MDX 片段是独立的块级结构：塞进当前块的 raw 会跟上一段粘成一个块，
// 序列化出来空行多一个、后面又缺分隔，Markdown 解析时两个结构会被并到一起去。
function isSeparatorBlock(block) {
  return Boolean(block) && block.type === BLOCK_TYPES.RAW && block.attrs?.separator === true;
}

function createSeparatorBlock(raw = '\n') {
  // 解析器把段间空行拆成一个只含换行的 separator 块（段落 raw 自带结尾 '\n'），
  // 这里必须保持一致：写成 '\n\n' 会和前一段的结尾换行叠成两个空行。
  return createBlock({
    id: createBlockId('blank'),
    type: BLOCK_TYPES.RAW,
    raw,
    attrs: { separator: true },
  });
}

// 段落块 raw 自带结尾换行，空行只需再补一个 '\n'；手工拼出来、没有结尾换行的块要补两个
function separatorAfter(raw) {
  return createSeparatorBlock(String(raw ?? '').endsWith('\n') ? '\n' : '\n\n');
}

function insertBlockAfter(session, block, raw, type = BLOCK_TYPES.PARAGRAPH) {
  const blocks = session.document.blocks;
  const index = session.document.getBlockIndex(block.id);
  const inserted = createBlock({ id: createBlockId('insert'), type, raw });

  const transaction = session.createTransaction({ source: 'command' });
  let at = index + 1;
  // 前面本来就是空行（多数块之间都是）就不再补一个，否则会插入连续两个空行
  if (isSeparatorBlock(blocks[at])) {
    at += 1;
  } else {
    transaction.insert(at, separatorAfter(block.raw));
    at += 1;
  }
  // 表格 / MDX 后面紧跟正文时必须隔一个空行，不然 Markdown 里表格会吃掉下一段的结构。
  // 注意 at 是插入位置，原 blocks[at] 才是插完之后紧跟在后面的那一块。
  const following = blocks[at];
  transaction.insert(at, inserted);
  if (following && !isSeparatorBlock(following)) {
    transaction.insert(at + 1, separatorAfter(raw));
  }
  const result = session.apply(transaction);
  session.setSelection(createSelection(
    createPosition(inserted.id, raw.length),
    createPosition(inserted.id, raw.length),
  ));
  return result;
}

function toggleLinePrefix(session, pattern, prefix) {
  const range = selectionRange(session);
  if (!range) return null;
  const raw = pattern.test(range.block.raw)
    ? range.block.raw.replace(pattern, '')
    : prefix + range.block.raw;
  return applyReplace(session, range.block.id, raw, raw.length, { source: 'command' });
}

// 上/下移动块。文档里块的「空行」是独立的 separator 块（`- blocks: [段落, '\n\n', 段落]`），
// 所以不能直接拿数组下标的前后一个块当邻居：那只会把块挪到空行前面，可视顺序完全没变
// （以前的 Alt+Up 就是这样失效的，块跨到 separator 另一侧，肉眼看不到任何变化）。
// 这里只按可见块找邻居，交换后把原来夹在两块之间的 separator 依次插回下面那块之前，
// 空行位置就仍然留在两块中间。
function moveBlock(session, direction) {
  const selection = session.selection;
  if (!selection) return null;
  const block = session.document.getBlock(selection.anchor.blockId);
  if (!block) return null;
  const visible = session.document.blocks.filter(item => !item.attrs?.separator);
  const index = visible.findIndex(item => item.id === block.id);
  const target = index === -1 ? null : visible[index + direction];
  if (!target) return null;

  // 向上移动：被移动的块最终在上；向下移动：被移动的块最终在下。
  const top = direction < 0 ? block : target;
  const bottom = direction < 0 ? target : block;
  const topIndex = session.document.getBlockIndex(top.id);
  const bottomIndex = session.document.getBlockIndex(bottom.id);
  const between = session.document.blocks
    .slice(Math.min(topIndex, bottomIndex) + 1, Math.max(topIndex, bottomIndex))
    .filter(item => item.attrs?.separator);

  const transaction = session.createTransaction({ source: 'command' }).move(top.id, bottom.id);
  for (const separator of between) transaction.move(separator.id, bottom.id);
  return session.apply(transaction);
}

function indentBlock(session, indent, size = 4) {
  const selection = session.selection;
  if (!selection) return null;
  const block = session.document.getBlock(selection.anchor.blockId);
  if (!block || !isListRaw(block.raw)) return null;

  // 子列表缩进宽度由 indentListLine 按父项的内容列推导，这里只把设置值当兜底。
  const unit = Math.max(1, Number(size) || 4);
  const lines = block.raw.split('\n');
  const caret = Math.min(
    globalOffset({ ...selection.anchor, blockChildren: block.children }),
    block.raw.length,
  );

  // 只处理光标所在的那一行：整块缩进会把列表整体右移，而不是把当前项变成子项。
  let consumed = 0;
  let lineIndex = 0;
  while (lineIndex < lines.length - 1 && caret > consumed + lines[lineIndex].length) {
    consumed += lines[lineIndex].length + 1;
    lineIndex += 1;
  }
  if (!parseListItem(lines[lineIndex])) return null;

  const outcome = indent
    ? indentListLine(block.raw, lineIndex, unit)
    : outdentListLine(block.raw, lineIndex, unit);
  if (!outcome || outcome.kind === 'exit') return null;

  const nextLine = outcome.raw.split('\n')[lineIndex];
  const delta = nextLine.length - lines[lineIndex].length;
  return applyReplace(session, block.id, outcome.raw, Math.max(0, caret + delta), {
    source: 'command',
  });
}
