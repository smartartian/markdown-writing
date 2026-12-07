/**
 * 轻量语法高亮：不引第三方库，按语言给出「注释 / 字符串 / 数字 / 关键字 / 函数 / 类型」六类 token。
 *
 * 设计约束：
 * - 只在渲染层使用，纯函数、无 DOM、无依赖，方便单测；
 * - 输出已转义，交给 marked 的 code renderer 直接拼进 HTML；
 * - 认不出的语言返回空串，调用方回落到纯文本 <pre>，绝不吞内容；
 * - 词法只做到「够看」的粒度：不做完整语法分析，宁可少着色也不要错位。
 */

const CJK_OR_WORD = /[A-Za-z_$#@]/;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const JS_KEYWORDS = [
  'abstract', 'arguments', 'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const',
  'continue', 'debugger', 'declare', 'default', 'delete', 'do', 'else', 'enum', 'export',
  'extends', 'finally', 'for', 'from', 'function', 'get', 'if', 'implements', 'import', 'in',
  'instanceof', 'interface', 'is', 'keyof', 'let', 'namespace', 'new', 'null', 'of', 'package',
  'private', 'protected', 'public', 'readonly', 'return', 'satisfies', 'set', 'static', 'super',
  'switch', 'this', 'throw', 'try', 'type', 'typeof', 'undefined', 'var', 'void', 'while',
  'with', 'yield',
];

const TS_TYPES = [
  'any', 'bigint', 'boolean', 'never', 'number', 'object', 'string', 'symbol', 'unknown',
  'Array', 'Boolean', 'Date', 'Error', 'Map', 'Number', 'Object', 'Promise', 'Record',
  'Set', 'String', 'WeakMap',
];

const PY_KEYWORDS = [
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif',
  'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda',
  'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
  'True', 'False', 'None', 'self', 'cls',
];

const RUST_KEYWORDS = [
  'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else', 'enum',
  'extern', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut',
  'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super', 'trait', 'type',
  'unsafe', 'use', 'where', 'while', 'true', 'false', 'None', 'Some', 'Ok', 'Err',
];

const GO_KEYWORDS = [
  'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough',
  'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range',
  'return', 'select', 'struct', 'switch', 'type', 'var', 'nil', 'true', 'false', 'iota',
];

const SHELL_KEYWORDS = [
  'if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'in',
  'function', 'return', 'local', 'export', 'source', 'alias', 'set', 'unset', 'shift',
  'true', 'false', 'echo', 'cd', 'exit',
];

const SQL_KEYWORDS = [
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE',
  'TABLE', 'ALTER', 'DROP', 'INDEX', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'ON', 'GROUP',
  'BY', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET', 'AS', 'AND', 'OR', 'NOT', 'NULL', 'IS', 'IN',
  'EXISTS', 'DISTINCT', 'UNION', 'ALL', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'PRIMARY',
  'KEY', 'FOREIGN', 'REFERENCES', 'DEFAULT', 'CASCADE', 'WITH', 'RETURNING',
];

const JAVA_KEYWORDS = [
  'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const',
  'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally',
  'float', 'for', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long',
  'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static',
  'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient',
  'try', 'void', 'volatile', 'while', 'true', 'false', 'null', 'var', 'record', 'yield',
];

const C_KEYWORDS = [
  'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else',
  'enum', 'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long', 'register',
  'restrict', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef',
  'union', 'unsigned', 'void', 'volatile', 'while', 'class', 'namespace', 'template',
  'public', 'private', 'protected', 'virtual', 'override', 'constexpr', 'nullptr', 'true',
  'false', 'using', 'new', 'delete', 'throw', 'try', 'catch', 'auto',
];

const SPECS = {
  js: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    strings: ['"', "'", '`'],
    keywords: JS_KEYWORDS,
    literals: ['true', 'false', 'null', 'undefined', 'NaN', 'Infinity'],
    types: TS_TYPES,
    functionCalls: true,
  },
  ts: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    strings: ['"', "'", '`'],
    keywords: JS_KEYWORDS,
    literals: ['true', 'false', 'null', 'undefined', 'NaN', 'Infinity'],
    types: TS_TYPES,
    functionCalls: true,
  },
  json: {
    lineComments: [],
    blockComments: [],
    strings: ['"'],
    keywords: [],
    literals: ['true', 'false', 'null'],
    propertyKeys: true,
  },
  python: {
    lineComments: ['#'],
    blockComments: [],
    strings: ['"', "'"],
    tripleStrings: ['"""', "'''"],
    keywords: PY_KEYWORDS,
    literals: ['True', 'False', 'None', 'self', 'cls'],
    functionCalls: true,
  },
  shell: {
    lineComments: ['#'],
    blockComments: [],
    strings: ['"', "'"],
    keywords: SHELL_KEYWORDS,
    literals: ['true', 'false'],
    functionCalls: false,
  },
  rust: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    strings: ['"'],
    keywords: RUST_KEYWORDS,
    literals: ['true', 'false'],
    types: ['i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64', 'f32', 'f64', 'usize', 'isize', 'bool', 'char', 'str', 'String', 'Vec', 'Option', 'Result'],
    functionCalls: true,
  },
  go: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    strings: ['"', '`'],
    keywords: GO_KEYWORDS,
    literals: ['true', 'false', 'nil'],
    types: ['string', 'int', 'int64', 'float64', 'bool', 'byte', 'rune', 'error'],
    functionCalls: true,
  },
  sql: {
    lineComments: ['--'],
    blockComments: [['/*', '*/']],
    strings: ["'"],
    keywords: SQL_KEYWORDS,
    literals: ['NULL', 'TRUE', 'FALSE'],
    caseInsensitive: true,
  },
  java: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    strings: ['"', "'"],
    keywords: JAVA_KEYWORDS,
    literals: ['true', 'false', 'null'],
    types: ['String', 'Integer', 'Long', 'Double', 'Boolean', 'Object', 'List', 'Map', 'Set'],
    functionCalls: true,
  },
  c: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    strings: ['"', "'"],
    keywords: C_KEYWORDS,
    literals: ['true', 'false', 'nullptr', 'NULL'],
    types: ['size_t', 'uint8_t', 'uint32_t', 'int32_t', 'string', 'vector'],
    functionCalls: true,
  },
  css: {
    lineComments: [],
    blockComments: [['/*', '*/']],
    strings: ['"', "'"],
    keywords: ['important', 'media', 'supports', 'import', 'keyframes', 'font-face'],
    literals: [],
    propertyKeys: true,
    atRules: true,
  },
  yaml: {
    lineComments: ['#'],
    blockComments: [],
    strings: ['"', "'"],
    keywords: [],
    literals: ['true', 'false', 'null', 'yes', 'no', 'on', 'off'],
    propertyKeys: true,
  },
  toml: {
    lineComments: ['#'],
    blockComments: [],
    strings: ['"', "'"],
    keywords: [],
    literals: ['true', 'false'],
    propertyKeys: true,
  },
  markup: {
    markup: true,
  },
};

const ALIASES = {
  javascript: 'js', jsx: 'js', mjs: 'js', cjs: 'js', node: 'js',
  typescript: 'ts', tsx: 'ts',
  py: 'python',
  sh: 'shell', bash: 'shell', zsh: 'shell', console: 'shell', shellscript: 'shell',
  rs: 'rust',
  golang: 'go',
  postgres: 'sql', mysql: 'sql', sqlite: 'sql',
  kt: 'java', kotlin: 'java', swift: 'java', scala: 'java', csharp: 'java', cs: 'java',
  cpp: 'c', 'c++': 'c', h: 'c', hpp: 'c', objc: 'c', m: 'c',
  scss: 'css', less: 'css', sass: 'css',
  yml: 'yaml',
  html: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', htm: 'markup',
  jsonc: 'json', json5: 'json',
};

export function normalizeLanguage(lang) {
  const raw = String(lang ?? '').trim().toLowerCase().replace(/^\{+|\}+$/g, '');
  const value = raw.split(/[\s:,]/)[0].replace(/^language-/, '');
  if (!value) return '';
  if (SPECS[value]) return value;
  return ALIASES[value] || '';
}

function makeSet(list = []) {
  return new Set(list.map(item => String(item).toLowerCase()));
}

function readString(code, start, quote, triple = '') {
  const opener = triple || quote;
  let index = start + opener.length;
  while (index < code.length) {
    if (code[index] === '\\') {
      index += 2;
      continue;
    }
    if (triple && code.startsWith(triple, index)) {
      return { end: index + triple.length, type: 'str' };
    }
    if (!triple && code[index] === quote) {
      return { end: index + 1, type: 'str' };
    }
    // 单行字符串遇到换行就收尾，避免一处漏引号把整篇都染成字符串
    if (!triple && code[index] === '\n') {
      return { end: index, type: 'str' };
    }
    index += 1;
  }
  return { end: code.length, type: 'str' };
}

function tokenizeGeneric(code, spec) {
  const keywords = makeSet(spec.keywords);
  const literals = makeSet(spec.literals);
  const types = makeSet(spec.types);
  const tokens = [];
  let i = 0;
  let plainStart = 0;

  const pushPlain = end => {
    if (end > plainStart) tokens.push({ type: '', text: code.slice(plainStart, end) });
  };
  const pushToken = (start, end, type) => {
    pushPlain(start);
    tokens.push({ type, text: code.slice(start, end) });
    plainStart = end;
    i = end;
  };

  while (i < code.length) {
    // 注释
    let consumed = false;
    for (const [open, close] of spec.blockComments || []) {
      if (code.startsWith(open, i)) {
        const closeAt = code.indexOf(close, i + open.length);
        const end = closeAt === -1 ? code.length : closeAt + close.length;
        pushToken(i, end, 'com');
        consumed = true;
        break;
      }
    }
    if (consumed) continue;
    for (const prefix of spec.lineComments || []) {
      if (code.startsWith(prefix, i)) {
        const lineEnd = code.indexOf('\n', i);
        const end = lineEnd === -1 ? code.length : lineEnd;
        pushToken(i, end, 'com');
        consumed = true;
        break;
      }
    }
    if (consumed) continue;

    // 三引号字符串（Python 文档字符串）
    const triple = (spec.tripleStrings || []).find(mark => code.startsWith(mark, i));
    if (triple) {
      const { end } = readString(code, i, triple[0], triple);
      pushToken(i, end, 'str');
      continue;
    }

    // 字符串
    const quote = (spec.strings || []).find(mark => code[i] === mark);
    if (quote) {
      const { end } = readString(code, i, quote);
      pushToken(i, end, 'str');
      continue;
    }

    // 数字
    if (/[0-9]/.test(code[i]) && !CJK_OR_WORD.test(code[i - 1] || '')) {
      const match = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?)/.exec(code.slice(i));
      if (match) {
        pushToken(i, i + match[0].length, 'num');
        continue;
      }
    }

    // 标识符
    if (/[A-Za-z_$]/.test(code[i]) && !/[A-Za-z0-9_$]/.test(code[i - 1] || '')) {
      const match = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(code.slice(i));
      if (match) {
        const word = match[0];
        const lower = spec.caseInsensitive ? word.toLowerCase() : word;
        const end = i + word.length;
        let type = '';
        if (keywords.has(lower)) type = 'kw';
        else if (literals.has(lower)) type = 'lit';
        else if (types.has(lower)) type = 'type';
        else if (spec.propertyKeys) {
          const rest = code.slice(end);
          if (/^\s*[:=]/.test(rest) && !/^\s*==/.test(rest)) type = 'key';
        } else if (spec.functionCalls && /^\s*\(/.test(code.slice(end))) {
          type = 'fn';
        }
        if (type) {
          pushToken(i, end, type);
          continue;
        }
        i = end;
        continue;
      }
    }

    // @media 这类 at-rule
    if (spec.atRules && code[i] === '@' && /[A-Za-z]/.test(code[i + 1] || '')) {
      const match = /^@[A-Za-z-]+/.exec(code.slice(i));
      if (match) {
        pushToken(i, i + match[0].length, 'kw');
        continue;
      }
    }

    i += 1;
  }
  pushPlain(code.length);
  return tokens;
}

function tokenizeMarkup(code) {
  const tokens = [];
  let i = 0;
  let plainStart = 0;
  const pushPlain = end => {
    if (end > plainStart) tokens.push({ type: '', text: code.slice(plainStart, end) });
  };
  const push = (start, end, type) => {
    pushPlain(start);
    tokens.push({ type, text: code.slice(start, end) });
    plainStart = end;
    i = end;
  };

  while (i < code.length) {
    if (code.startsWith('<!--', i)) {
      const close = code.indexOf('-->', i + 4);
      push(i, close === -1 ? code.length : close + 3, 'com');
      continue;
    }
    if (code[i] === '<' && /[A-Za-z/!]/.test(code[i + 1] || '')) {
      // 标签名
      const start = i;
      i += code[i + 1] === '/' ? 2 : 1;
      const nameMatch = /^[A-Za-z][\w:-]*/.exec(code.slice(i));
      if (nameMatch) {
        push(start, i + nameMatch[0].length, 'tag');
      } else {
        push(start, i, 'op');
        continue;
      }
      // 属性区，直到 '>'
      while (i < code.length && code[i] !== '>') {
        if (code[i] === '"' || code[i] === "'") {
          const { end } = readString(code, i, code[i]);
          push(i, end, 'str');
          continue;
        }
        if (/[A-Za-z_:@#-]/.test(code[i])) {
          const match = /^[A-Za-z_:@#-][\w:.-]*/.exec(code.slice(i));
          push(i, i + match[0].length, 'attr');
          continue;
        }
        i += 1;
      }
      if (code[i] === '>') push(i, i + 1, 'op');
      continue;
    }
    i += 1;
  }
  pushPlain(code.length);
  return tokens;
}

export function tokenizeCode(code, lang) {
  const language = normalizeLanguage(lang);
  if (!language) return null;
  const spec = SPECS[language];
  return spec.markup ? tokenizeMarkup(code) : tokenizeGeneric(code, spec);
}

/**
 * 返回带 <span class="tok-*"> 的 HTML；语言未识别或无内容时返回空串。
 */
export function highlightToHtml(code, lang) {
  const source = String(code ?? '');
  if (!source.trim()) return '';
  const tokens = tokenizeCode(source, lang);
  if (!tokens) return '';
  return tokens
    .map(token => (token.type
      ? `<span class="tok-${token.type}">${escapeHtml(token.text)}</span>`
      : escapeHtml(token.text)))
    .join('');
}

export const HIGHLIGHT_LANGUAGES = Object.keys(SPECS).filter(key => key !== 'markup').concat(['html', 'xml']);