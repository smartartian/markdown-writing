# 粘贴与跨块选区

编辑器有两个层面：用户真正编辑的是 `.block-rendered`（渲染层），而 `beforeinput` 拦截挂在隐藏的 `.block-source` 上（`hookBlockEvents` 里的 `onBlockBeforeInput`）。两者不是同一个元素，所以只挂在 source 上的拦截对真实输入不生效。

这条差别是历史上多行粘贴一直不生效的根因：粘进来的段落全靠 WebKit 原生插入，再由 `syncRenderedBlock` 回写。粘进 `h1` 时 WebKit 会把每一行都复制成 `<h1>`，回写后整段变成 `# 甲段。`；粘进段落块时 `##`、`- ` 全成为字面量。

## 多行粘贴按块解析

拦截点在渲染层：`frontend/src/main.js` 的 `onRenderedBlockPaste`。

1. `event.defaultPrevented` 早退；从 `event.target.closest('.block')` 拿块，从 `clipboardData.getData('text/plain')` 拿纯文本。
2. `shouldPasteAsBlocks(blockType, text)` 判定（`frontend/src/editor-core/commands/paste-blocks.js`）：文本含换行，且块类型不是 `code` / `raw`。代码块里的换行是内容本身，不拆。
3. `domSelectionToModel('#block-editor')` 的 anchor 与 head 落在同一块时，`preventDefault()` 后交给 `pasteMarkdownAsBlocks(blockId, merged)`。
4. 解析失败或不在同一块，退回原来的 rAF `syncRenderedBlock`。

`pasteMarkdownAsBlocks` 用 `remove` + 按序 `insert`，不是 `transaction.replace`：`replace` 只改 raw/attrs，不改块类型，首块要从段落变标题必须换块。光标落在最后一个非分隔块末尾，随后 `activateBlock`。

`parsePastedBlocks(merged)`：`parseMarkdown` 后不足 2 块、或首块是 `separator` 就返回 `null`，让调用方退回原路径。

## 跨块选区粘贴

选区跨块时，块内拦截不适用，改由文档级 `paste` 捕获监听接管（紧跟跨块 `cut` 监听之后）：`selectionBlockSpan()` 存在就 `preventDefault()`，交给 `pasteOverBlockSpan(text)`。

- 用 `blockFragmentMarkdown` 取首块前缀、尾块后缀；`isAtomicBlock`（代码块、表格）取空，避免把半张表格拼进文本。
- `merged = prefix + text + suffix`，解析成功则一个事务里 `remove` 中间块 + `remove(startId)` + 按序 `insert`；失败则 `replace(startId, merged)`。
- 收尾：`endBlockRangeSelect()`、`apply`、`syncIncrementalBlocks`、`updateWordCount`、`updateTitleDirty`、`scheduleAutoSave`、`activateBlock`，光标手动放到块尾。

## 扩选一次按键选整块

`frontend/src/editor-core/selection/block-span.js` 的 `nextHeadStep`：

- head 在块尾按下 `Shift+↓`：直接跳到下一个非空块的**块尾**。
- head 在块首按下 `Shift+↑`：直接跳到上一个非空块的**块首**。
- 交叉越界（新 head 越过 anchor）时收拢到 anchor，不再空转。

旧实现的第一次按键只产出一次空的高亮，`Cmd+C` 拿到的是 1 字节换行。

## 已知边界

- 标题块在块内粘贴后可能比上一段少一个空行；`parseMarkdown` 仍能稳定还原成 heading，不再处理。
- `parseMarkdown` 的 `raw` 带尾随换行，测试比对要 `.trim()`。
- `document.requireBlock` 会抛 `MissingBlockError`，测试与实现里用 `getBlock`。
- 用 `Meta+Down` 在块编辑器里只到当前块末尾，不是文档末尾；追加长文本前要先确认光标位置。

## 验证

- 单测：`frontend/src/editor-core/tests/paste-blocks.test.js`（6 条）、`block-span.test.js`。改 `editor-core` 后跑 `cd frontend && npm test`。
- 真机：段落块内粘两段（应拆成两块，标记保留）、标题块内粘两段（不应整行变 `h1`）、单块选中后粘两段（只替换该块）、文档全选后粘两段（整篇替换）、5 万字文件粘贴（页脚词数应为 2× 原文，标题渲染成标题而非字面量 `##`）。