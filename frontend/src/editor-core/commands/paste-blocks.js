/**
 * 多行粘贴按块解析。
 *
 * 块编辑器里一个块就是一段，粘贴整篇 Markdown 时如果把换行原样塞进当前块，
 * 内容会全挤在一个段落里：`##` 标题、`- ` 列表、围栏代码块都变成字面量，
 * 编辑器里看着是一大段，导出 PDF / HTML 也跟着退化。所以含换行的粘贴要重新
 * 过一遍块解析器。代码块是反例——块里的换行就是内容本身，不拆。
 */
import { parseMarkdown } from '../parser/block-parser.js';
import { BLOCK_TYPES } from '../model/types.js';

/** 这次粘贴要不要走按块解析。 */
export function shouldPasteAsBlocks(blockType, text) {
  if (typeof text !== 'string' || !text) return false;
  if (!/[\r\n]/.test(text)) return false;
  return blockType !== BLOCK_TYPES.CODE && blockType !== BLOCK_TYPES.RAW;
}

/**
 * 把「当前块文本 + 粘贴文本」合并后重新解析成块。
 *
 * 返回 null 表示不该按块粘贴（只解析出一块、或首块是空行分隔块），
 * 调用方退回逐字插入。
 */
export function parsePastedBlocks(merged) {
  const parsed = parseMarkdown(String(merged ?? '')).blocks;
  if (parsed.length < 2) return null;
  if (parsed[0].attrs?.separator) return null;
  return parsed;
}