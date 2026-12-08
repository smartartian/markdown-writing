/**
 * 键盘跨块扩选。
 *
 * 每个块是各自独立的 contenteditable，浏览器自己的 Shift+↑/↓ 走到块边界就停：
 * 选区伸不出这个可编辑根。跨块的那一步只能由模型侧算出来，再回到 DOM 层用
 * Selection.extend 落地。这里只负责「下一步 head 该落在哪」，不碰 DOM。
 */

function normalizeLengths(lengths) {
  if (!Array.isArray(lengths)) return [];
  return lengths.map(value => Math.max(0, Number(value) || 0));
}

function normalizePoint(point, sizes) {
  if (!point || !Number.isInteger(point.index)) return null;
  if (point.index < 0 || point.index >= sizes.length) return null;
  return {
    index: point.index,
    offset: Math.min(Math.max(0, Number(point.offset) || 0), sizes[point.index]),
  };
}

function comparePoints(left, right) {
  if (left.index !== right.index) return left.index - right.index;
  return left.offset - right.offset;
}

/**
 * 下一步 head 位置，没有可去的地方返回 null（保持按键无操作）。
 *
 * 规则对着原生手感：
 * - 本块还没选完，先把本块剩下的部分选完；
 * - 本块选完了（块尾向下 / 块首向上），一步把相邻的非空块整个选进来；
 *   落在「块首」或「块尾」这种边界点上只会画出一条空高亮，复制出来还是空串，
 *   块编辑器里每个块是一个整体，一次按键选一块才对得上；
 * - 空块和分隔块没有可选文本，直接跨过去；
 * - 这一步会越过 anchor（即越过选区另一端）时，落在 anchor 上把它收拢，
 *   这样反向选择往回缩不会把选区方向翻过来。
 */
export function nextHeadStep({ lengths, head, anchor, direction }) {
  const sizes = normalizeLengths(lengths);
  const start = normalizePoint(head, sizes);
  if (!start) return null;
  const fixedPoint = normalizePoint(anchor, sizes) || start;
  const step = direction < 0 ? -1 : 1;

  let next = null;
  if (step > 0) {
    if (start.offset < sizes[start.index]) {
      next = { index: start.index, offset: sizes[start.index] };
    } else {
      for (let at = start.index + 1; at < sizes.length; at += 1) {
        if (sizes[at] > 0) {
          next = { index: at, offset: sizes[at] };
          break;
        }
      }
    }
  } else if (start.offset > 0) {
    next = { index: start.index, offset: 0 };
  } else {
    for (let at = start.index - 1; at >= 0; at -= 1) {
      if (sizes[at] > 0) {
        next = { index: at, offset: 0 };
        break;
      }
    }
  }

  if (!next) return null;
  // head 与 anchor 的相对位置不能在这一步被翻转：一旦翻过去，选区方向就反了。
  // 与 anchor 同侧照走，越过就落在 anchor 上收拢。
  // side === 0 是「还没选任何东西」的第一次扩选：这一步本身就是定方向的，
  // 不能拿来跟 anchor 比，否则从插入点起的第一次 Shift+↓ 会被收回到原处。
  const side = comparePoints(start, fixedPoint);
  const ahead = comparePoints(next, fixedPoint);
  const crossed = side > 0 ? ahead < 0 : side < 0 ? ahead > 0 : false;
  return crossed ? { ...fixedPoint } : next;
}