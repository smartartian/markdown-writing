/**
 * 结构化数据预览。
 *
 * 只做一件事：把一段 JSON / YAML 文本变成「能折叠的树」所需的中间结构，
 * 不碰 DOM、不依赖第三方库（editor-core 不准引解析库）。
 * DOM 在调用方落地，这里保证同样的输入永远得到同样的树。
 */

const YAML_TRUE = new Set(['true', 'yes', 'on']);
const YAML_FALSE = new Set(['false', 'no', 'off']);

function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === "'" && !inDouble) inSingle = !inSingle;
    else if (char === '"' && !inSingle && line[index - 1] !== '\\') inDouble = !inDouble;
    else if (char === '#' && !inSingle && !inDouble) {
      // 「#」前面是空白才算注释，a#b 这种当普通字符
      if (index === 0 || /\s/.test(line[index - 1])) return line.slice(0, index);
    }
  }
  return line;
}

function parseScalar(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1).replace(/\\n/g, '\n');
  }
  const lower = text.toLowerCase();
  if (lower === 'null' || lower === '~') return null;
  if (YAML_TRUE.has(lower)) return true;
  if (YAML_FALSE.has(lower)) return false;
  if (/^-?\d+$/.test(text)) return Number(text);
  if (/^-?\d*\.\d+$/.test(text)) return Number(text);
  return text;
}

/** 极简 YAML 解析：块状映射 / 序列 / 嵌套缩进 / 标量类型；流式写法与锚点不支持。 */
export function parseYaml(source) {
  const lines = String(source ?? '')
    .split(/\r?\n/)
    .map(line => stripComment(line).replace(/\s+$/, ''))
    .filter((line, index, all) => line.trim() || index === all.length - 1);
  if (!lines.some(line => line.trim())) return null;

  let cursor = 0;

  const indentOf = line => line.length - line.trimStart().length;

  function parseBlock(indent) {
    const first = lines[cursor];
    if (first === undefined) return null;
    if (first.trimStart().startsWith('- ') || first.trim() === '-') return parseSequence(indent);
    return parseMapping(indent);
  }

  function parseSequence(indent) {
    const items = [];
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (!line.trim()) { cursor += 1; continue; }
      if (indentOf(line) !== indent) break;
      const trimmed = line.trimStart();
      if (!trimmed.startsWith('-')) break;
      const rest = trimmed.slice(1).trim();
      cursor += 1;
      if (!rest) {
        const next = lines[cursor];
        items.push(next && indentOf(next) > indent ? parseBlock(indentOf(next)) : null);
        continue;
      }
      // `- key: value` 起步的嵌套映射：把这一行当成内层的第一行
      const colon = rest.indexOf(':');
      const isMapping = colon > 0 && !/^["']/.test(rest);
      if (isMapping) {
        const key = rest.slice(0, colon).trim();
        const valueText = rest.slice(colon + 1).trim();
        const entry = {};
        if (valueText) entry[key] = parseScalar(valueText);
        else {
          const next = lines[cursor];
          entry[key] = next && indentOf(next) > indent ? parseBlock(indentOf(next)) : null;
        }
        // 同一项里后续的兄弟键（缩进比序列短横更深）
        while (cursor < lines.length) {
          const follow = lines[cursor];
          if (!follow.trim()) { cursor += 1; continue; }
          if (indentOf(follow) <= indent) break;
          const itemIndent = indentOf(follow);
          const itemColon = follow.trim().indexOf(':');
          if (itemColon < 0) break;
          const itemKey = follow.trim().slice(0, itemColon).trim();
          const itemValue = follow.trim().slice(itemColon + 1).trim();
          cursor += 1;
          if (itemValue) entry[itemKey] = parseScalar(itemValue);
          else {
            const deeper = lines[cursor];
            entry[itemKey] = deeper && indentOf(deeper) > itemIndent ? parseBlock(indentOf(deeper)) : null;
          }
        }
        items.push(entry);
        continue;
      }
      items.push(parseScalar(rest));
    }
    return items;
  }

  function parseMapping(indent) {
    const map = {};
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (!line.trim()) { cursor += 1; continue; }
      if (indentOf(line) !== indent) break;
      const trimmed = line.trimStart();
      const colon = trimmed.indexOf(':');
      if (colon <= 0) break;
      const key = trimmed.slice(0, colon).trim().replace(/^["']|["']$/g, '');
      const valueText = trimmed.slice(colon + 1).trim();
      cursor += 1;
      if (valueText) {
        map[key] = parseScalar(valueText);
        continue;
      }
      const next = lines[cursor];
      if (next && next.trim() && indentOf(next) > indent) map[key] = parseBlock(indentOf(next));
      else if (next && next.trim() && indentOf(next) === indent && next.trim().startsWith('-')) {
        map[key] = parseSequence(indent);
      } else {
        map[key] = null;
      }
    }
    return map;
  }

  try {
    const value = parseBlock(indentOf(lines[0]));
    return value;
  } catch (error) {
    return null;
  }
}

/**
 * 识别结构化文本：先按 JSON 解，再退到 YAML。
 * 返回 { kind, value } 或 null（拿不准就返回 null，让调用方照常显示原文）。
 */
export function detectStructured(text) {
  const source = String(text ?? '').trim();
  if (!source) return null;
  const looksJson = /^[[{]/.test(source);
  if (looksJson) {
    try {
      return { kind: 'json', value: JSON.parse(source) };
    } catch (error) {
      // 落到 YAML 再试一次：调试顺手贴的东西经常是半个 JSON
    }
  }
  if (!/^[\w"'\-\u4e00-\u9fa5]+\s*:/.test(source) && !/^-\s/.test(source)) return null;
  const value = parseYaml(source);
  if (value === null || (typeof value === 'object' && Object.keys(value).length === 0)) return null;
  return { kind: 'yaml', value };
}

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * 树 → 扁平行，供表格/列表渲染。
 * 每行 { depth, key, value, type, path }，value 只放叶子，容器行自带 children 标记。
 */
export function flattenStructured(value, { maxDepth = 12 } = {}) {
  const rows = [];
  const walk = (node, depth, key, path) => {
    if (rows.length > 4000) return;
    const type = typeOf(node);
    const isLeaf = type !== 'object' && type !== 'array';
    rows.push({ depth, key, path, type, value: isLeaf ? node : null });
    if (isLeaf || depth >= maxDepth) return;
    const entries = type === 'array'
      ? node.map((item, index) => [String(index), item])
      : Object.entries(node);
    for (const [childKey, child] of entries) {
      walk(child, depth + 1, childKey, path ? `${path}.${childKey}` : childKey);
    }
  };
  const rootType = typeOf(value);
  if (rootType === 'object' || rootType === 'array') {
    const entries = rootType === 'array' ? value.map((item, i) => [String(i), item]) : Object.entries(value);
    for (const [key, child] of entries) walk(child, 0, key, key);
  } else {
    rows.push({ depth: 0, key: '', path: '', type: rootType, value });
  }
  return rows;
}