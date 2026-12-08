/**
 * 括号自动配对。
 *
 * 块是独立 contenteditable，浏览器的输入法/原生输入不会自己补另一半，所以三件事
 * 都得自己做：输入开符时成对插入、输入闭符时跳过去、Backspace 吃掉一整对。
 * 这里不碰模型，只改 DOM，改完由 onRenderedBlockInput 走既有的 syncRenderedBlock 回写。
 */

/** 开符 → 闭符。引号类同形配对，靠「前一个字符是字母就不配对」来避开 don't 这种写法。 */
export const AUTO_PAIRS = new Map([
  ['(', ')'],
  ['（', '）'],
  ['[', ']'],
  ['【', '】'],
  ['{', '}'],
  ['《', '》'],
  ['「', '」'],
  ['『', '』'],
  ['“', '”'],
  ['‘', '’'],
  ['"', '"'],
  ["'", "'"],
  ['`', '`'],
]);

/** 可以被「跳过」的闭符（含上面那些同形配对的字符）。 */
export const AUTO_CLOSERS = new Set([...AUTO_PAIRS.values()]);

/** 同形配对里，紧跟在拉丁字母/数字后面时不配对：don't、文件夹's、`x` 之类。 */
const WORD_BEFORE = /[A-Za-z0-9]/;

export function pairFor(ch) {
  return AUTO_PAIRS.get(ch) || '';
}

export function isSelfPaired(ch) {
  return AUTO_PAIRS.get(ch) === ch;
}

/**
 * 判断「用户刚打了一个开符，要不要补闭符」。
 * - after 已经是同一个闭符：说明这一对已经存在，直接跳过去，不再插一个
 * - 同形配对紧跟在英文/数字后面：不配对
 */
export function shouldPair({ typed, before, after }) {
  const closer = pairFor(typed);
  if (!closer) return false;
  if (after === closer) return false;
  if (isSelfPaired(typed) && WORD_BEFORE.test(before || '')) return false;
  return true;
}

/** 输入闭符时，右边恰好是同一个闭符 → 光标右移一格，而不是再打一个。 */
export function shouldSkipOver({ typed, after }) {
  if (!AUTO_CLOSERS.has(typed)) return false;
  return after === typed;
}

/** 光标是否正卡在一对空括号中间（左边是开符、右边是对应的闭符）。 */
export function insideEmptyPair({ before, after }) {
  if (!before || !after) return false;
  return pairFor(before) === after;
}

/** 该不该给 Backspace 吃掉一整对：中间必须是空的，否则会连带吞掉用户的内容。 */
export function shouldDeletePair({ before, after }) {
  return insideEmptyPair({ before, after });
}