import test from 'node:test';
import assert from 'node:assert/strict';

import {
  continueList,
  exitEmptyListItem,
  indentListLine,
  lineAtItemIndex,
  lineOffsetToRawOffset,
  mergeBlockMarkdown,
  listItemLines,
  outdentListLine,
  parseListItem,
  plainOffsetToRawOffset,
  renumberOrderedList,
  trimTrailingEmptyListItems,
} from '../index.js';

test('解析列表行：缩进、标记、编号与内容', () => {
  assert.deepEqual(parseListItem('1. 住宿费用'), {
    indent: '',
    indentWidth: 0,
    marker: '1.',
    ordered: true,
    number: 1,
    delimiter: '.',
    space: ' ',
    content: '住宿费用',
  });

  const nested = parseListItem('    2) 发票 1 张');
  assert.equal(nested.indentWidth, 4);
  assert.equal(nested.ordered, true);
  assert.equal(nested.number, 2);
  assert.equal(nested.delimiter, ')');
  assert.equal(nested.content, '发票 1 张');

  const bullet = parseListItem('- 待办');
  assert.equal(bullet.ordered, false);
  assert.equal(bullet.marker, '-');

  assert.equal(parseListItem('普通段落'), null);
  assert.equal(parseListItem(''), null);
});

test('回车把列表项拆成两项，且不插入空行', () => {
  const raw = '1. 达旗水平台\n2. 鄂市水平台\n3. 车票';
  const result = continueList(raw, 1, 2); // 光标在「鄂市|水平台」
  assert.equal(result.kind, 'split');
  assert.equal(result.raw, '1. 达旗水平台\n2. 鄂市\n3. 水平台\n3. 车票');
  assert.equal(result.lineIndex, 2, '光标应落在新拆出的那一行');
  assert.equal(result.contentOffset, 0);
});

test('带子项的行回车，新项落在整棵子树之后', () => {
  const raw = '1. 甲\n2. 乙\n    1. 子\n3. 丙';
  const result = continueList(raw, 1, 0); // 「|2. 乙」行首
  assert.equal(result.raw, '1. 甲\n2. \n    1. 子\n3. 乙\n3. 丙');
  assert.equal(result.newItemIndex, 3, '光标落在新项（第 4 个列表项）上');
});

test('有序列表续写时编号加一', () => {
  const result = continueList('1. 甲\n2. 乙', 1, 1);
  assert.equal(result.raw, '1. 甲\n2. 乙\n3. ');
});

test('无序列表续写沿用同一个标记', () => {
  const result = continueList('- 甲\n- 乙', 1, 1);
  assert.equal(result.raw, '- 甲\n- 乙\n- ');
});

test('嵌套项回车保持缩进层级', () => {
  const raw = '1. 住宿费用\n    1. 发票 1 张';
  const result = continueList(raw, 1, 2); // 「发票| 1 张」
  assert.equal(result.raw, '1. 住宿费用\n    1. 发票\n    2.  1 张');
});

test('空列表项回车交给退出逻辑，不产生空编号行', () => {
  const result = continueList('1. 甲\n2. ', 1, 0);
  assert.equal(result.kind, 'empty');
});

test('Tab 缩进一级，Shift+Tab 退回一级', () => {
  const indented = indentListLine('1. 甲\n2. 乙', 1);
  assert.equal(indented.raw, '1. 甲\n   2. 乙', '缩进到父项内容列（"1. " 占 3 列）');
  assert.equal(indented.kind, 'indent');

  const outdented = outdentListLine('1. 甲\n   2. 乙', 1);
  assert.equal(outdented.raw, '1. 甲\n2. 乙');
  assert.equal(outdented.kind, 'outdent');
});

test('同级项下已有子项时，缩进沿用它的宽度', () => {
  const raw = '1. 甲\n2. 乙\n    1. 子\n3. 丙';
  const indented = indentListLine(raw, 3);
  assert.equal(indented.raw, '1. 甲\n2. 乙\n    1. 子\n    3. 丙');
});

test('最外层再 Shift+Tab 返回退出信号', () => {
  const result = outdentListLine('1. 甲\n2. 乙', 1);
  assert.equal(result.kind, 'exit');
  assert.equal(result.raw, '1. 甲\n2. 乙', '退出信号不修改内容');
});

test('嵌套空项回车先降级缩进，最外层再变成空段落', () => {
  const nested = exitEmptyListItem('1. 甲\n    2. ', 1);
  assert.equal(nested.kind, 'outdent');
  assert.equal(nested.raw, '1. 甲\n2. ');

  const top = exitEmptyListItem('1. 甲\n2. ', 1);
  assert.equal(top.kind, 'exit');
  assert.equal(top.raw, '1. 甲\n');
});

test('列表行索引只数列表行，跳过续行', () => {
  const raw = '1. 甲\n   续行说明\n2. 乙';
  assert.deepEqual(listItemLines(raw), [0, 2]);
});

test('块首退格合并：同类型直接拼接，跨类型换行隔开', () => {
  assert.deepEqual(mergeBlockMarkdown('甲乙', '丙丁'), { raw: '甲乙丙丁', caret: 2 });
  assert.deepEqual(mergeBlockMarkdown('前言', '1. 项', false), {
    raw: '前言\n1. 项',
    caret: 2,
  });
  assert.deepEqual(mergeBlockMarkdown('前言', ''), { raw: '前言', caret: 2 });
});

test('渲染文本偏移换算到原始偏移，跳过加粗标记', () => {
  assert.equal(plainOffsetToRawOffset('普通文本', 2), 2);
  // **加粗** 渲染后是「加粗」，纯文本偏移 2 对应原始偏移 6
  assert.equal(plainOffsetToRawOffset('**加粗**文字', 2), 6);
  assert.equal(plainOffsetToRawOffset('**加粗**文字', 4), 8);
  assert.equal(plainOffsetToRawOffset('任意内容', 99), 4, '越界时退到行尾');
});

test('带末尾换行的块保留原有换行', () => {
  const result = continueList('1. 甲\n2. 乙\n', 0, 1);
  assert.equal(result.raw, '1. 甲\n2. \n2. 乙\n');
});
test('按项序号定位到块内的行', () => {
  const raw = '1. 达旗水平台\n2. 鄂市水平台\n3. 车票：600.5';
  const first = lineAtItemIndex(raw, 0);
  assert.equal(first.lineIndex, 0);
  assert.equal(first.item.content, '达旗水平台');
  assert.equal(first.plainLength, 5);

  const third = lineAtItemIndex(raw, 2);
  assert.equal(third.lineIndex, 2);
  assert.equal(third.item.number, 3);

  assert.equal(lineAtItemIndex(raw, 9), null);
});

test('定位时跳过续行，只数列表项', () => {
  const raw = '1. 甲\n   续行说明\n2. 乙';
  const second = lineAtItemIndex(raw, 1);
  assert.equal(second.lineIndex, 2);
  assert.equal(second.item.content, '乙');
});

test('任务列表项换算回原始偏移要带上 [ ] 前缀', () => {
  const hit = lineAtItemIndex('- [ ] 甲\n- [ ] 乙', 0);
  assert.equal(hit.lineIndex, 0);
  assert.equal(hit.prefixLength, 4);
  assert.equal(hit.plainLength, 1);
  assert.equal(lineOffsetToRawOffset(hit, 1), 5);
});

test('行内纯文本偏移换算回原始偏移（含加粗）', () => {
  const hit = lineAtItemIndex('1. **重点**内容', 0);
  assert.equal(lineOffsetToRawOffset(hit, 2), 6);
});

test('trimTrailingEmptyListItems 裁掉粘贴后多出的空项', () => {
  assert.equal(
    trimTrailingEmptyListItems('1. 甲\n2. 乙\n3. 丙\n4. X1\n5. X2\n6. X3\n7.\n'),
    '1. 甲\n2. 乙\n3. 丙\n4. X1\n5. X2\n6. X3\n',
  );
  assert.equal(trimTrailingEmptyListItems('1. 甲\n2. \n3. 丙\n'), '1. 甲\n2. \n3. 丙\n');
  assert.equal(trimTrailingEmptyListItems('- 甲\n- \n'), '- 甲\n');
  assert.equal(trimTrailingEmptyListItems('甲乙'), '甲乙');
});

