/**
 * 中文排版整理（纯函数，无依赖）。
 *
 * 目标是「一键把中英混排的毛边抹平」，只做可逆、可解释的机械规则：
 *   1. 中文字符与拉丁字母 / 数字之间补一个空格；
 *   2. 中文句子里的半角标点换成全角；
 *   3. 中文引号换成弯引号；
 *   4. 去掉全角标点前后的多余空格。
 *
 * 明确不碰：代码围栏、行内代码、URL、邮箱、版本号、时间、十六进制、百分数、CLI 长参数。
 * 宁可少改，也不能把 `v1.2.3` 改成 `v1。2。3`。
 */

// 汉字、假名、谚文：排版间距只认这些「字」，不认标点
const CJK = '\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uac00-\\ud7af';
const CJK_RE = new RegExp(`[${CJK}]`);
const CJK_CLASS = `[${CJK}]`;
const ASCII_WORD = '[A-Za-z0-9]';

const CJK_SPACING_LEFT = new RegExp(`(${CJK_CLASS})([A-Za-z0-9$¥€])`, 'g');
const CJK_SPACING_RIGHT = new RegExp(`([A-Za-z0-9$¥€])(${CJK_CLASS})`, 'g');

const FULLWIDTH_PUNCT = '，。！？；：、）」』】》〉';
const OPENING_PUNCT = '（「『【《〈';

// 保护用的占位符：Markdown 正文里几乎不可能出现 NUL
const PLACEHOLDER = '\u0000';

const PROTECTED_PATTERNS = [
  /`[^`\n]*`/g, // 行内代码
  /https?:\/\/[^\s)>\]]+/g, // URL
  /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, // 邮箱
  /\b\d+(?:\.\d+){2,}\b/g, // 版本号 v1 / 1.2.3（两段以上点分）
  /\b0[xX][0-9a-fA-F]+\b/g, // 十六进制
  /\b\d{1,2}:\d{2}(?::\d{2})?\b/g, // 时间
  /(?:^|\s)--?[A-Za-z][\w-]*/g, // CLI 参数
];

function protect(text) {
  const stash = [];
  let output = text;
  for (const pattern of PROTECTED_PATTERNS) {
    output = output.replace(pattern, match => {
      const index = stash.length;
      stash.push(match);
      return `${PLACEHOLDER}${index}${PLACEHOLDER}`;
    });
  }
  return { output, stash };
}

function restore(text, stash) {
  return text.replace(new RegExp(`${PLACEHOLDER}(\\d+)${PLACEHOLDER}`, 'g'), (match, index) => {
    const value = stash[Number(index)];
    return value === undefined ? match : value;
  });
}

export function formatCjkText(input) {
  const source = String(input ?? '');
  if (!CJK_RE.test(source)) return source;

  const { output, stash } = protect(source);
  let text = output;

  // 1. 中英 / 中文数字之间补空格（先右后左，避免同一处被插两次）
  text = text.replace(CJK_SPACING_LEFT, '$1 $2');
  text = text.replace(CJK_SPACING_RIGHT, '$1 $2');

  // 2. 半角标点 → 全角（只在贴着中文时改）
  text = text.replace(new RegExp(`(${CJK_CLASS})\\s*,`, 'g'), '$1，');
  text = text.replace(new RegExp(`,(${CJK_CLASS})`, 'g'), '，$1');
  text = text.replace(new RegExp(`(${CJK_CLASS})\\s*!`, 'g'), '$1！');
  text = text.replace(new RegExp(`(${CJK_CLASS})\\s*\\?`, 'g'), '$1？');
  text = text.replace(new RegExp(`(${CJK_CLASS})\\s*;`, 'g'), '$1；');
  text = text.replace(new RegExp(`(${CJK_CLASS})\\s*:`, 'g'), '$1：');
  text = text.replace(new RegExp(`(${CJK_CLASS})\\s*\\.(?=\\s|$)`, 'g'), '$1。');
  text = text.replace(/(\d)%\.(?=\s|$)/g, '$1%。');
  // 句末的句号：上一字符是拉丁字母/数字/百分号时，也收尾成全角（只动行尾）
  text = text.replace(/([A-Za-z0-9%)])\.(?=\s*$)/gm, '$1。');
  // 括号内是中文、或括号贴着中文：半角括号换全角
  text = text.replace(/\(([^()\n]{0,200})\)/g, (match, inner, offset, whole) => {
    const before = whole[offset - 1] || '';
    const after = whole[offset + match.length] || '';
    return CJK_RE.test(before) || CJK_RE.test(after) || CJK_RE.test(inner)
      ? `（${inner}）`
      : match;
  });

  // 3. 全角标点周围不该有空格
  text = text.replace(new RegExp(`([${FULLWIDTH_PUNCT}])[ \\t]+`, 'g'), '$1');
  text = text.replace(new RegExp(`[ \\t]+([${FULLWIDTH_PUNCT}])`, 'g'), '$1');
  text = text.replace(new RegExp(`([${OPENING_PUNCT}])[ \\t]+`, 'g'), '$1');
  text = text.replace(new RegExp(`[ \\t]+([${OPENING_PUNCT}])`, 'g'), '$1');

  // 4. 中文语境里的直引号 → 弯引号（引号内必须有中文，避免误伤英文引号）
  text = text.replace(new RegExp(`"([^"\\n]{0,200}?${CJK_CLASS}[^"\\n]{0,200}?)"`, 'g'), '“$1”');
  text = text.replace(new RegExp(`'([^'\\n]{0,200}?${CJK_CLASS}[^'\\n]{0,200}?)'`, 'g'), '‘$1’');

  // 5. 强调标记会挡住中英间距：`**中文**English` 也应当有一个空格
  text = text.replace(/(\*\*|==|~~)([A-Za-z0-9])/g, (match, mark, next, offset, whole) => (
    CJK_RE.test(whole[offset - 1] || '') ? `${mark} ${next}` : match
  ));
  text = text.replace(/([A-Za-z0-9])(\*\*|==|~~)/g, (match, prev, mark, offset, whole) => (
    CJK_RE.test(whole[offset + match.length] || '') ? `${prev} ${mark}` : match
  ));

  const restored = restore(text, stash);
  // 保护串（时间、版本号、URL）的两端同样要补空格，这是第二遍、幂等的
  return restored
    .replace(CJK_SPACING_LEFT, '$1 $2')
    .replace(CJK_SPACING_RIGHT, '$1 $2')
    // 中文直接贴着命令行参数：`加上--verbose` → `加上 --verbose`
    .replace(new RegExp(`(${CJK_CLASS})(--?[A-Za-z])`, 'g'), '$1 $2')
    // 行内代码同样需要与中文隔开：`运行\`npm i\`安装` → `运行 \`npm i\` 安装`
    .replace(new RegExp(`(${CJK_CLASS})\``, 'g'), '$1 `')
    .replace(new RegExp('`' + `(${CJK_CLASS})`, 'g'), '` $1');
}

/**
 * 按围栏代码块分段：``` / ~~~ 之间的内容原样返回。
 */
export function splitFencedCode(markdown) {
  const lines = String(markdown ?? '').split('\n');
  const segments = [];
  let buffer = [];
  let fence = null;

  const flush = () => {
    if (buffer.length) {
      segments.push({ code: false, text: buffer.join('\n') });
      buffer = [];
    }
  };

  for (const line of lines) {
    const match = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      buffer.push(line);
      if (match && line.trim().startsWith(fence)) {
        segments.push({ code: true, text: buffer.join('\n') });
        buffer = [];
        fence = null;
      }
      continue;
    }
    if (match) {
      flush();
      fence = match[1];
      buffer.push(line);
      continue;
    }
    buffer.push(line);
  }

  if (buffer.length) {
    segments.push({ code: Boolean(fence), text: buffer.join('\n') });
  }
  return segments;
}

export function formatCjkMarkdown(markdown) {
  return splitFencedCode(markdown)
    .map(segment => (segment.code ? segment.text : formatCjkText(segment.text)))
    .join('\n');
}