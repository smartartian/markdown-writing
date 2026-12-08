import test from 'node:test';
import assert from 'node:assert/strict';
import { nextHeadStep } from '../index.js';

const LENGTHS = [10, 0, 12, 0, 5];

test('block-span: 本块还没选完时先选到块尾', () => {
  const step = nextHeadStep({
    lengths: LENGTHS,
    head: { index: 0, offset: 3 },
    anchor: { index: 0, offset: 0 },
    direction: 1,
  });
  assert.deepEqual(step, { index: 0, offset: 10 });
});

test('block-span: 块尾向下一步选中整个下一块，跨过空块', () => {
  const step = nextHeadStep({
    lengths: LENGTHS,
    head: { index: 0, offset: 10 },
    anchor: { index: 0, offset: 0 },
    direction: 1,
  });
  assert.deepEqual(step, { index: 2, offset: 12 });
});

test('block-span: 块首向上一 步选中整个上一块，跨过空块', () => {
  const step = nextHeadStep({
    lengths: LENGTHS,
    head: { index: 2, offset: 0 },
    anchor: { index: 2, offset: 4 },
    direction: -1,
  });
  assert.deepEqual(step, { index: 0, offset: 0 });
});

test('block-span: 到头了返回 null', () => {
  const last = nextHeadStep({
    lengths: LENGTHS,
    head: { index: 4, offset: 5 },
    anchor: { index: 4, offset: 0 },
    direction: 1,
  });
  assert.equal(last, null);
  const first = nextHeadStep({
    lengths: LENGTHS,
    head: { index: 0, offset: 0 },
    anchor: { index: 0, offset: 2 },
    direction: -1,
  });
  assert.equal(first, null);
});

test('block-span: 往回缩不会越过 anchor，落在 anchor 上收拢', () => {
  // 还在下一块内部，先退到本块块首，没越过 anchor
  const step = nextHeadStep({
    lengths: [10, 12],
    head: { index: 1, offset: 5 },
    anchor: { index: 0, offset: 6 },
    direction: -1,
  });
  assert.deepEqual(step, { index: 1, offset: 0 });

  // 已经退到块首，再往上一整块会跨过 anchor，收拢到 anchor 上
  const collapse = nextHeadStep({
    lengths: [10, 12],
    head: { index: 1, offset: 0 },
    anchor: { index: 0, offset: 6 },
    direction: -1,
  });
  assert.deepEqual(collapse, { index: 0, offset: 6 });

  const within = nextHeadStep({
    lengths: [10, 12],
    head: { index: 0, offset: 10 },
    anchor: { index: 0, offset: 6 },
    direction: -1,
  });
  assert.deepEqual(within, { index: 0, offset: 6 });
});

test('block-span: 反向选区往回收时不翻方向', () => {
  const step = nextHeadStep({
    lengths: [10, 12],
    head: { index: 0, offset: 4 },
    anchor: { index: 1, offset: 3 },
    direction: 1,
  });
  assert.deepEqual(step, { index: 0, offset: 10 });
});

test('block-span: 越界与非法输入安全返回', () => {
  assert.equal(nextHeadStep({ lengths: LENGTHS, head: { index: 9, offset: 0 }, direction: 1 }), null);
  assert.equal(nextHeadStep({ lengths: LENGTHS, head: null, direction: 1 }), null);
  assert.equal(nextHeadStep({ lengths: 'nope', head: { index: 0, offset: 0 }, direction: 1 }), null);
});

test('block-span: offset 越界按块长夹紧', () => {
  const step = nextHeadStep({
    lengths: LENGTHS,
    head: { index: 0, offset: 99 },
    anchor: { index: 0, offset: 0 },
    direction: 1,
  });
  assert.deepEqual(step, { index: 2, offset: 12 });
});

test('block-span: 插入点起的第一次扩选不会被收回', () => {
  const inside = nextHeadStep({
    lengths: LENGTHS,
    head: { index: 0, offset: 3 },
    anchor: { index: 0, offset: 3 },
    direction: 1,
  });
  assert.deepEqual(inside, { index: 0, offset: 10 });

  const atEnd = nextHeadStep({
    lengths: LENGTHS,
    head: { index: 0, offset: 10 },
    anchor: { index: 0, offset: 10 },
    direction: 1,
  });
  assert.deepEqual(atEnd, { index: 2, offset: 12 });

  const back = nextHeadStep({
    lengths: LENGTHS,
    head: { index: 2, offset: 0 },
    anchor: { index: 2, offset: 0 },
    direction: -1,
  });
  assert.deepEqual(back, { index: 0, offset: 0 });
});
