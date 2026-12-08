export {
  MarkdownDocument,
  DuplicateBlockIdError,
  MissingBlockError,
} from './model/document.js';
export {
  BLOCK_TYPES,
  INLINE_TYPES,
  createBlock,
  createInlineNode,
  createTextNode,
  inferBlockType,
} from './model/types.js';
export { createBlockId, resetBlockIdSequence } from './model/id.js';
export {
  CompositionController,
  createCompositionController,
} from './composition/index.js';
export {
  EditorSession,
  createEditorSession,
} from './session/index.js';
export {
  CommandRegistry,
  createBuiltinCommands,
  createCommandRegistry,
  parsePastedBlocks,
  shouldPasteAsBlocks,
} from './commands/index.js';
export {
  ParserWorkerClient,
  createParserWorkerClient,
} from './worker/index.js';
export {
  SelectionInvariantError,
  applyModelSelection,
  assertSelectionInvariant,
  clampPosition,
  collapsedSelection,
  comparePositions,
  createPosition,
  createSelection,
  domPositionToModel,
  domSelectionToModel,
  inlinePositionToTextOffset,
  isCollapsed,
  mapSelectionThroughTransaction,
  modelPositionToDom,
  modelSelectionToDom,
  nodeTextLength,
  nextHeadStep,
  normalizeSelection,
  selectionDirection,
  textOffsetToInlinePosition,
} from './selection/index.js';
export { parseMarkdown } from './parser/block-parser.js';
export { parseInline } from './parser/inline-parser.js';
export {
  serializeBlock,
  serializeDocument,
  serializeInline,
} from './serializer/markdown-serializer.js';
export {
  AppliedTransaction,
  Transaction,
  TransactionConflictError,
  applyTransaction,
  canApplyTransaction,
  createTransaction,
  revertTransaction,
} from './transaction/transaction.js';
// 列表行编辑（回车续写、Tab 缩进），纯字符串处理，供 UI 层调用。
export {
  LIST_INDENT_UNIT,
  continueList,
  exitEmptyListItem,
  indentListLine,
  isListRaw,
  lineAtItemIndex,
  lineOffsetToRawOffset,
  mergeBlockMarkdown,
  listItemLines,
  outdentListLine,
  renumberOrderedList,
  trimTrailingEmptyListItems,
  parseListItem,
  plainOffsetToRawOffset,
  splitLines as splitListLines,
} from './lists.js';

// 括号自动配对（纯判定，DOM 落地在 main.js）。
export {
  AUTO_CLOSERS,
  AUTO_PAIRS,
  insideEmptyPair,
  isSelfPaired,
  pairFor,
  shouldDeletePair,
  shouldPair,
  shouldSkipOver,
} from './input/auto-pair.js';

export {
  detectStructured,
  flattenStructured,
  parseYaml,
} from './preview/structured.js';
