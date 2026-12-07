// 命令面板的纯过滤层：把「输入」变成排好序的候选，不碰 DOM。
// 打分规则刻意简单：前缀命中 > 词首命中 > 包含 > 分组名包含 > 子序列，分数相同保持原顺序。
// 分组名单独降权，是为了让「导出」这类只能靠组名命中的查询也能出结果。

function normalize(value) {
  return String(value ?? '').toLocaleLowerCase();
}

function subsequenceScore(haystack, needle) {
  let index = 0;
  let score = 0;
  let streak = 0;
  for (const char of needle) {
    const found = haystack.indexOf(char, index);
    if (found === -1) return null;
    streak = found === index ? streak + 1 : 1;
    score += streak;
    index = found + 1;
  }
  return score;
}

export function scoreCommand(item, query) {
  const needle = normalize(query).trim();
  if (!needle) return 0;

  const label = normalize(item.label);
  const keywords = (item.keywords || []).map(normalize);
  const group = normalize(item.group);

  let best = null;
  for (const haystack of [label, ...keywords]) {
    if (!haystack) continue;
    if (haystack.startsWith(needle)) {
      best = Math.max(best ?? 0, 1000 - haystack.length);
      continue;
    }
    const wordStart = haystack.split(/[\s\-_/]+/).some(word => word.startsWith(needle));
    if (wordStart) {
      best = Math.max(best ?? 0, 700 - haystack.length);
      continue;
    }
    const at = haystack.indexOf(needle);
    if (at !== -1) {
      best = Math.max(best ?? 0, 400 - at);
      continue;
    }
    const sub = subsequenceScore(haystack, needle);
    if (sub !== null) best = Math.max(best ?? 0, 100 + sub);
  }

  // 分组名只算「包含」和前缀，且整体低于命令名命中：输入「导出」能出四个导出项，
  // 但不会反超名字里真的带这两个字的命令。
  if (group) {
    if (group.startsWith(needle)) best = Math.max(best ?? 0, 320 - group.length);
    else if (group.includes(needle)) best = Math.max(best ?? 0, 300 - group.indexOf(needle));
  }

  return best;
}

export function filterCommands(items, query) {
  const needle = String(query ?? '').trim();
  if (!needle) return items.slice();
  const scored = [];
  items.forEach((item, order) => {
    const score = scoreCommand(item, needle);
    if (score > 0) scored.push({ item, score, order });
  });
  scored.sort((left, right) => right.score - left.score || left.order - right.order);
  return scored.map(entry => entry.item);
}