// 查找替换的纯文本层：不碰 DOM，只做「一段文本里哪里有匹配」。
// 三种模式共用一套 match 结构（start/end/text），上层据此选中、替换。

// 词匹配的「词」按 ASCII 字母数字下划线算：中文不参与边界判断，
// 否则查「测试」在「写作测试。」里会因为前面是汉字而查不到，反直觉。
const WORD_CHAR = /[0-9A-Za-z_]/;

function isWordBoundary(source, index) {
  if (index < 0 || index >= source.length) return true;
  return !WORD_CHAR.test(source[index]);
}

function literalMatches(source, needle, { caseSensitive = false, wholeWord = false } = {}) {
  const haystack = caseSensitive ? source : source.toLocaleLowerCase();
  const normalizedNeedle = caseSensitive ? needle : needle.toLocaleLowerCase();
  const matches = [];
  let cursor = 0;

  while (cursor <= haystack.length - normalizedNeedle.length) {
    const start = haystack.indexOf(normalizedNeedle, cursor);
    if (start === -1) break;
    const end = start + normalizedNeedle.length;
    const wordStart = isWordBoundary(source, start - 1);
    const wordEnd = isWordBoundary(source, end);
    if (!wholeWord || (wordStart && wordEnd)) {
      matches.push({ start, end, text: source.slice(start, end) });
    }
    cursor = start + Math.max(normalizedNeedle.length, 1);
  }

  return matches;
}

export function compileQuery(query, { caseSensitive = false } = {}) {
  try {
    return new RegExp(String(query), caseSensitive ? 'gu' : 'giu');
  } catch (error) {
    return null;
  }
}

// 用户写的正则可能不合法：调用方用它把面板切到错误态，而不是静默 0 结果。
export function isValidRegex(query) {
  if (!String(query ?? '')) return true;
  return compileQuery(query) !== null;
}

function regexMatches(source, pattern, { caseSensitive = false } = {}) {
  const regex = compileQuery(pattern, { caseSensitive });
  if (!regex) return [];
  const matches = [];
  let guard = 0;
  for (const hit of source.matchAll(regex)) {
    const start = hit.index ?? 0;
    const end = start + hit[0].length;
    // 零宽匹配（^、\b、(?=x) 之类）不能当可替换目标，否则 replaceAll 会原地打转
    if (end > start) {
      matches.push({ start, end, text: hit[0], groups: hit.slice(1) });
    }
    guard += 1;
    if (guard > source.length + 1000) break;
  }
  return matches;
}

export function findTextMatches(text, query, { caseSensitive = false, wholeWord = false, regex = false } = {}) {
  const source = String(text ?? '');
  const needle = String(query ?? '');
  if (!needle) return [];
  if (regex) return regexMatches(source, needle, { caseSensitive });
  return literalMatches(source, needle, { caseSensitive, wholeWord });
}

// 正则模式下允许 $1..$9 与 $& 回填；普通模式一律按字面量替换。
function expandReplacement(replacement, match) {
  const raw = String(replacement ?? '');
  if (!match?.groups) return raw;
  return raw.replace(/\$(\$|&|\d)/g, (whole, token) => {
    if (token === '$') return '$';
    if (token === '&') return match.text;
    const index = Number(token) - 1;
    const group = match.groups[index];
    return group === undefined ? whole : group;
  });
}

export function replacementText(match, replacement) {
  return expandReplacement(replacement, match);
}

export function replaceTextRange(text, match, replacement) {
  const source = String(text ?? '');
  if (!match) return source;
  return source.slice(0, match.start) + expandReplacement(replacement, match) + source.slice(match.end);
}

export function replaceAllText(text, query, replacement, options = {}) {
  const source = String(text ?? '');
  const matches = findTextMatches(source, query, options);
  if (!matches.length) return { text: source, count: 0, matches };

  let next = source;
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    next = replaceTextRange(next, matches[index], replacement);
  }
  return { text: next, count: matches.length, matches };
}