# Changelog

## 0.1.1 - 2026-12-09

Writing-experience release. The editor gains focus, typewriter and read-only modes, a command palette, version history, KaTeX formulas, Mermaid diagrams, structure-aware cross-block selection and paste, and an application-owned PDF export with a corrected text layer.

### Added

- Writing views: Focus (collapses the sidebar, dims other blocks), Typewriter (keeps the caret line at 45% of the viewport), and Read-only (drops `contenteditable`, keeps copy, select-all and find). All three persist across restarts.
- Command palette (⌘K): 33 commands in six groups, ranked prefix > word-start > contains > group name > subsequence, with the live shortcut hints from settings.
- Version history: every save keeps a document snapshot (30 per document, skipped when unchanged) with preview, restore, delete and clear.
- Find and replace: whole-word and regular-expression options, with `$1`–`$9` and `$&` back-references. CJK text does not participate in word-boundary matching.
- KaTeX formulas: inline `$…$` and block `$$…$$`, rendered only outside the active block so the TeX source stays editable.
- Mermaid diagram blocks, YAML/JSON structured preview, and single-file HTML export.
- Auto-pair for brackets and quotes, with Tab jumping out of an empty pair.
- Two-stage smart select-all: ⌘A selects the current block, a second ⌘A selects the whole document.
- Printable-font setting, documented in Settings.
- PDF export runs inside the app: `NSPrintOperation` saves straight to the chosen path, paper is fixed to A4 (595.276 × 841.890 pt, 18 mm top/bottom, 16 mm left/right), and the ToUnicode map is repaired in place so copied Chinese no longer turns into Kangxi radicals.

### Changed

- One document per window instead of swapping files inside a single window.
- Cross-block selection: `Shift+↑`/`Shift+↓` at a block edge jumps to the neighbouring block edge in one keypress; Delete, Backspace and ⌘X over a cross-block selection are committed as one transaction.
- Multi-line paste is re-parsed into blocks before it lands (`code` and `raw` blocks keep their raw newlines), including over a cross-block selection.

### Fixed

- `window.print()` is a no-op inside `WKWebView`, so export produced nothing; export now goes through the host command.
- Print styles leaked the sidebar and status bar into the PDF and clipped the body to one page.
- Copied Chinese from the PDF came out as Kangxi radical and radical-supplement variants.
- Block formulas never paired: `marked` splits multi-line `$$…$$` into several text nodes.
- Focus was lost after a paste that rebuilds blocks and after undo/redo, so the next keystroke or ⌘Z went nowhere.

### Docs

- `docs/pdf-text-layer.md` (print pipeline, ToUnicode repair, A4 constraints) and `docs/paste-and-selection.md` (paste-as-blocks and cross-block selection rules).

## 0.1.0 - 2026-12-07

Desktop shell migration release: the Wails v2 + Go host is replaced by Tauri v2 + Rust. The editor kernel and the frontend are unchanged; the data directory, SQLite schema (`schema_migrations` 1–4), and the tantivy search index are read in place, so an upgrade keeps settings, recent files, themes, plugins, the recovery snapshot, and the recycle bin.

### Changed

- Shell: Tauri v2 with the same window geometry, overlay title bar, and minimum size; window size is restored on launch.
- Native menu: Prime Mark / File (Save ⌘S, Save As… ⇧⌘S, Close Window) / Edit / Window, routed to the existing `menu:save` and `menu:saveas` handlers.
- API: every Go method is replaced by a `<domain>_<action>` Tauri command with named camelCase parameters. The error strings remain the contract (`canceled`, `document changed externally`, `destination already exists`, …).
- Search core: the Rust sidecar now runs as a long-lived process with a 20 s timeout and automatic restart, instead of being spawned per call.
- Updates: the in-app updater downloads and verifies a minisign-signed bundle from GitHub Releases and replaces the app in place, instead of only comparing tags and pointing at the release page.
- Runtime Dock icon: the brand logo is applied through an Objective-C bridge (`NSApplication.setApplicationIconImage:`), pre-inset to 824/1024 on macOS 26+ so it matches the packaged icon.
- Release: `build/release-macos.sh` builds the sidecar, the app, the DMG with the existing Finder layout, and the updater artifacts plus `latest.json`; the release workflow publishes all of them.
- Window dragging: the title bar and side panel drag the window through `startDragging()` on mousedown, because WKWebView ignores `-webkit-app-region`.

### Removed

- The Go + Wails shell: `app.go`, `db.go`, `coresidecar.go`, `main.go`, `config.go`, the `application_icon` files and their tests, `go.mod`, `go.sum`, `wails.json`, the generated `frontend/wailsjs/` bindings, the Wails `build/darwin` and `build/windows` templates, and `build/build-core.sh`. `v0.0.6` is the last Go release and stays available for rollback.

### Fixed

- Local images referenced from a document did not render in the Tauri shell: the asset resolver was gated on the Wails runtime and now goes through the storage adapter.
- Path normalization: Rust's `canonicalize` rejects paths that do not exist yet, which broke create and save-as; the shell now resolves the parent directory and appends the last segment, matching the Go behaviour.

## 0.0.6 - 2026-12-07

Editor reliability release. Every editable operation in the visual editor was regression-tested on a real install, and the structural and formatting commands now actually work on macOS.

### Changed

- Updated application version metadata to `0.0.6`.

### Fixed

- Lists: pressing Enter inside an item splits the line inside the block instead of splitting the block, so numbering and nesting survive; Tab and Shift+Tab indent and outdent through `editor-core/lists.js`, with the indent width derived from the parent item's content column; pasting a whole list line no longer leaves a trailing empty item.
- Block editing: Backspace at the start of a block merges it into the previous block, skipping the blank separator; Backspace in an empty block removes the block; undo rebuilds a removed block from the document model instead of leaving the document unparsable; duplicating a block keeps the blank lines around it.
- Structure shortcuts existed only on the hidden source textarea, so the rendered editor had no way to run them; they are now handled in the rendered editor as well.
- Shortcuts containing Option never matched on macOS because `event.key` turns into a special character; matching now falls back to the physical key code.
- Applying an inline format a second time removed nothing and produced doubled markers such as `====`; the command now toggles off.
- Formatting a selected range no longer swallows the selection; the whole anchor/head range is applied.
- Source mode: switching back left every block read-only; the block you were on is re-activated. Tab in source mode indents instead of moving focus out of the editor.
- Table and MDX inserts were pasted into the current block; they now become their own blocks, with correct blank-line spacing. Code fences no longer gain an extra blank line, and un-fencing no longer glues the next paragraph on.
- MDX components rendered as blank blocks; they now render as text blocks and survive editing instead of being rewritten into fenced code.
- Quote default shortcut changed from `Cmd+Shift+Q` (taken by macOS log out) to `Cmd+Alt+Q`, and Link from `Cmd+K` (intercepted by WebKit) to `Cmd+Shift+K`; stored shortcuts are migrated.

### Known limitations

- Shift+Enter inside a list item does not insert a soft line break: the rendered-to-Markdown pipeline has no rich-text state to keep an empty continuation line.

## 0.0.5 - 2026-12-06

Product rename: the application is now **Prime Mark**. This release also adds the Rust sidecar that powers full-text search.

### Changed

- Updated application and website version metadata to `0.0.5`.

- The product name is Prime Mark everywhere: window title, welcome page, settings preview, `Prime Mark.app`, DMG and installer scripts, release workflow, official website, and documentation.
- Bundle identifier is now `com.smartartian.primemark` (development builds use `com.smartartian.primemark.dev`), and the Go module is `primemark`.
- Application data lives in `<user-config>/Prime Mark/` with `primemark.db`. On first launch the old `<user-config>/md-editor-desktop/` directory is moved there and `markdown-writing.db` is renamed to `primemark.db`.
- Browser-preview storage uses the `primemark_*` namespace; existing `md_editor_*` values are still read once.
- Website release cache and language preference keys moved to `primemark-*` / `primemark-site-language`, with legacy keys still read.

### Note

- The GitHub repository slug is unchanged, so release and download URLs keep pointing at `smartartian/Markdown-writing`.

### Added

- Rust sidecar `primemark-core`（`core/`）：通过 stdin/stdout 的 JSON 行协议，为主进程提供全文索引与检索（tantivy，中文按字＋二元组切分，带高亮片段）、Markdown 结构化解析（标题大纲与统计）、图片缩略图（等比缩放到指定尺寸，输出 PNG/WebP）以及 Markdown → HTML 导出。
- Go 侧 `coresidecar.go`：懒启动、20 秒超时后自动重启、随主进程退出；新增 `SearchDocuments`、`SyncSearchIndex`、`DocumentOutline`、`CorePing`。索引只建在用户已授权的文档根下，落盘在 `<user-config>/Prime Mark/search-index/`。
- `build/build-core.sh` 在 `wails build` 之后把 sidecar 放进应用包并重做 adhoc 签名；CI 增加 `core` 任务，编译 sidecar 后跑 Go 集成测试。
- 增量索引按 `mtime + 体积` 比对，只重解析变化的文件；索引与服务全部在本地，不上传内容。
- 侧栏搜索框改为全文检索：输入即检索当前工作区，结果同时覆盖文件名与正文，按相关度混排，每条显示文件名、相对目录与两行高亮片段；回车打开第一条，Esc 恢复文件树。文件名过滤逻辑已并入该列表。
- Windows 版 sidecar 需要在 Windows runner 上编译，暂未接入发布流水线。

### Fixed

- Recent Files no longer lists documents that have been moved or deleted. Opening one that disappears shows a clear error instead of doing nothing.
- Opening a document from Recent Files now switches the workspace to that document's folder, so the sidebar file tree lists its files instead of staying empty.
- The DMG installer no longer carries a `.fseventsd` folder, so the disk image shows only the app and the Applications link.
- Icons in the DMG window sit in the middle of the dashed background slots again, and the footer tagline now reads `Prime Mark · Local-first Markdown writing`.

## 0.0.4 - 2026-12-05

Workspace safety and document-workflow maintenance release.

### Changed

- Updated application and website version metadata to `0.0.4`.
- Added coverage for external-modification conflicts, safe-save adapters, welcome-page draft protection, and application-modal dialogs.

### Fixed

- Recent-file, rename, recycle-bin, and external-modification conflict flows now preserve pending drafts and require confirmation before potentially destructive navigation.
- Saving uses revision-aware conflict detection and safe-save handling, including compatible storage plugins.
- Welcome-page navigation no longer discards an unsaved draft when opening another document.
- TXT export preserves underscores inside words while still removing Markdown emphasis markers.

## 0.0.3 - 2026-09-23

Editor interaction release: paste, typing, block operations, task lists, and window handling.

### Added

- Block-level Source Peek (`F5`) that shows and edits the raw Markdown of the current block.
- Clickable GFM task-list checkboxes in the rendered editor: `- [ ]` / `- [x]` toggle on click and stay in sync with the document model.
- The desktop window remembers its size: the app reopens at the size you last resized it to, with a minimum width of 700px.
- An editor-core layering gate in `npm test`, so the editor core can no longer import app-layer modules or third-party parsing libraries.
- Refreshed brand assets, native application icon, and a customised DMG installer layout.

### Changed

- Highlight syntax is unified on `==text==` across the parser, serializer, renderer, and WYSIWYG editing.
- Rich-text and plain-text pastes now share one deterministic path; the block is re-rendered from the document model afterwards, so pasted tables and lists get editor styling immediately.
- Table block detection now matches the Markdown parser (header row plus delimiter row), removing the mismatch between the document model and the rendered view.
- Removed version history and DB-backed document APIs; saving, the recycle bin, and crash recovery were simplified accordingly.
- Updated application and website version metadata to `0.0.3`.

### Fixed

- Pasting content no longer leaves the editor unresponsive — Enter, the unsaved-change marker, and the word count update again.
- Fixed characters being inserted out of order when typing inside list, quote, and task-list blocks.
- Fixed the block editor losing its editable block after merging blocks or undoing, which previously required clicking a block before typing again.
- Fixed Enter in an empty block, undo-to-empty followed by redo, caret drift after redo, and click-to-activate on a block.
- Fixed `Cmd+/` shortcuts never matching because the shortcut parser split the key on `/`.
- Fixed empty containers (`>`, `-`, headings, empty code fences) being dropped when the rendered DOM was converted back to Markdown.
- Fixed `Alt+↑`/`Alt+↓` block moving skipping over the blank-line separators between blocks.

## 0.0.2 - 2026-09-21

Browser and desktop workflow release.

### Added

- Browser mode now uses the File System Access API to open, create, and save documents directly to local files and folders when supported.
- Native drag-and-drop document opening, export file dialogs, and reveal-in-file-manager actions on the desktop.
- File-tree context menus, inline renaming, active-folder highlighting, and automatic reveal of the current document.
- Split-pane layout controls for the home recent-files panel and the editor sidebar.
- A customizable DMG installer layout for macOS releases.

### Changed

- Improved Markdown block editing so plain text is not escaped, paragraph breaks use standard blank lines, and generated list markers stay compact.
- Refined opening and editing recently used files, including matching file-tree navigation and hover states.
- Improved export handling across Markdown, text, PNG, PDF, and Word-compatible output.
- Updated desktop window dragging and file-drop behavior for a more stable Wails experience.
- Updated application and website version metadata to `0.0.2`.

### Fixed

- Fixed blocking issues with browser-mode file save-back, block-editor line breaks, and list Markdown output.
- Fixed the missing application favicon request.

## 0.0.1 - 2026-09-19

Initial public desktop release.

### Added

- Local-first Markdown desktop editor built with Wails, Go, SQLite, and vanilla JavaScript.
- Self-developed editor core with immutable document revisions, transactions, selection mapping, composition handling, commands, and model-level undo/redo.
- Block-oriented Markdown editing, source mode, revision-aware saving, atomic file replacement, version history, recycle bin, and crash recovery snapshots.
- Markdown, text, PNG, PDF, and Word-compatible export.
- In-document find and replace with next, previous, replace, replace-all, and case-sensitive matching.
- File-tree create, rename, and delete actions with recycle-bin recovery.
- Percentage image widths through `{width=50%}` Markdown metadata and a configurable default width for newly inserted images.
- A real plugin inventory and status panel backed by Lattice `pluginInventory` and `pluginManager`.
- Runtime plugin controls for enable, disable, restart, and retry, with protected application plugins kept read-only.
- Interface language settings with Follow System, Chinese, and English options.
- Four built-in theme families with light and dark variants, plus JSON-based user themes.
- Light and dark themes are selected independently and can use different theme families in system mode.
- User plugin packages can be installed, upgraded, uninstalled, logged, and restored across launches.

### Changed

- Updated application version metadata to `0.0.1`.
- Content width is configured as a percentage and now defaults to `70%`, with automatic migration from older pixel values.
- Markdown body text, headings, and table headers consistently follow the configured editor font.
- Markdown editing, rendering, and shortcut services are represented as one Markdown Editor Core plugin.
- System theme selection now reports the resolved system appearance and keeps `color-scheme` in sync.
- Theme tokens now drive the settings workspace, sidebar, editor shell, and plugin status panel consistently.

### Notes

- This is the first public version and desktop packages are published through GitHub Releases.
- macOS builds are unsigned unless a separate signing configuration is added.
