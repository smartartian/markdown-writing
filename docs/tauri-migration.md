# Tauri v2 外壳迁移记录

Go + Wails v2 的外壳已经换成 Tauri v2，前端与自研块编辑器保持原样（`frontend/src` 里除平台适配层外没有改动语义）。
这份文档记录命令对照、数据兼容的关键约束、已经真机验证过的项、以及还剩哪些没做。

## 为什么只换外壳

Wails 和 Tauri 都只是 WebView 宿主，外壳层没有代差；真正的差距在编辑内核（本项目是「Markdown 文本是真相 + 渲染 HTML + turndown 反推」）。
所以这次不改内核、不改前端框架，只把「宿主 + 后端命令 + 打包」换成 Rust。

## 命令对照

旧的 Go 方法名（`window.go.main.App.Xxx`）统一改成 `<域>_<动作>` 的 Tauri 命令，参数一律具名 + camelCase。
前端通过 `frontend/src/services/tauri-adapter.js` 映射，`platform.js` 只留 Tauri 与浏览器两条分支
（`wails-adapter.js` 与 `frontend/wailsjs/` 随 Go 外壳一并删除，历史在 `v0.0.6`）。

| 域 | 命令 |
| --- | --- |
| app | `app_info_get` `app_version_get` `app_state_get` `app_state_save` `app_icon_ratio_get` |
| settings | `settings_get_all` `settings_set` |
| recent | `recent_list` `recent_add` `recent_remove` `recent_open` |
| workspace | `workspace_pick_directory` `workspace_set_root` `workspace_root_get` |
| document | `document_open_dialog` `document_accept_drop` `document_list` `document_tree` `document_read` `document_write` `document_write_if_unchanged` `document_create` `document_delete` `document_rename` `document_reveal` `document_save_as` `document_save_export` `document_recycle_list` `document_recycle_restore` `document_recycle_purge` |
| image | `image_write` `image_read` |
| theme | `theme_dir_get` `theme_list` `theme_save` `theme_delete` `theme_reveal` |
| plugin | `plugin_dir_get` `plugin_list` `plugin_save` `plugin_delete` `plugin_reveal` |
| recovery | `recovery_save` `recovery_load` `recovery_clear` |
| window | `window_size_get` `window_size_remember` `window_set_pending_changes` `window_confirm_close` `window_set_app_icon` |
| search | `search_sync` `search_query` `document_outline` `core_status` |
| update | `update_check` `update_install` `update_relaunch` |

错误文案是接口契约，前端 `core/dirty-state.js` 与 `main.js` 靠字符串分支，改一个字就会坏：
`canceled`、`document changed externally`、`cannot save a conflicted draft over the original external file`、
`invalid document name`、`destination already exists`、`original path already exists`。

## 数据兼容（硬性要求）

数据目录、库结构、索引位置一律与 Wails 版一致，升级后不做任何迁移动作：

- 目录：`~/Library/Application Support/Prime Mark/`（`primemark.db`、`search-index/`、`themes/`、`plugins/`、`recycle/`）
- 库：rusqlite + WAL，`busy_timeout 5000`，`schema_migrations` 1–4 与 Go 侧逐条一致（`app_state` / `settings` / `recent_files` / `recycle_bin`）
- 兼容链：`md-editor-desktop`（最早）→ `markdown-writing` → `primemark.db`，仍是同一套升级顺序
- 索引：`search-index/` 里 tantivy 索引由 sidecar 维护，路径与 Wails 版相同

**路径规范化差异（最容易踩的坑）**：Go 的 `canonicalPath` 容许路径不存在，Rust 原生 `canonicalize` 会直接报错，
会让「新建文件 / 另存为」全盘失败。Rust 侧统一走 `fsutil::canonical_lenient`（解析父目录再拼末段），
`require_allowed` 也不要求文件已存在。

### 已经真机验证过的项

- 直接用真实用户库启动，首页「最近文件」读出全部记录；点开即读，写入同步落盘
- 新建 / 重命名 / 删除（含回收站三步事务与回滚）/ 另存为 / 导出
- 打开工作区、侧栏文件树、拖入 .md
- 主题切换即时写 `settings` 表；主题目录、插件目录的读写与在访达中显示
- 全文搜索：`search-index/` 生成 tantivy 索引（约 276K），搜「实体」命中并打开 `实体分类体系.md`
- 更新：本地端点跑通 0.1.0 → 0.1.1，签名校验、原地替换、重启后最近文件/主题/索引全在
- 最老目录链迁移：用隔离 HOME 造出 `md-editor-desktop/markdown-writing.db`，启动后被搬到 `Prime Mark/primemark.db`，
  29 条最近文件与 7 项设置原样保留，`themes/` `plugins/` `recycle/` 自动补齐

## 运行期差异

- **sidecar 改成常驻进程**：`CoreClient` 一行 JSON 请求/一行 JSON 响应，20s 超时，进程死了下次调用自动重启并计数；
  解析顺序 `PRIMEMARK_CORE_BIN` → exe 同级 → `../Resources` → `../Frameworks` → `core/target/{release,debug}`。
  打包时由 `bundle.resources` 放成 `Contents/Resources/primemark-core`。
- **原生菜单**：Prime Mark / 文件（保存 ⌘S、另存为… ⇧⌘S、关闭窗口）/ 编辑 / 窗口；
  菜单事件转成 `menu:save` / `menu:saveas` 事件，前端 `main.js` 原有的监听直接复用。
- **Dock 图标**：Tauri v2 没有公开 API，走 `src-tauri/native/icon.m`（cc 编译的 ObjC 桥）调
  `NSApplication.setApplicationIconImage:`；macOS 26 起运行时图标不会被系统自动缩进，所以先按 824/1024 预缩进。
- **软件更新**：Tauri updater + minisign，清单挂 `releases/latest/download/latest.json`。
  安装后不自动重启，由提示里的「立即重启」触发。

## 旧外壳的下场

Go + Wails 的源码（`app.go` `db.go` `coresidecar.go` `main.go` `application_icon*.go` 及单测、`go.mod` `go.sum`
`wails.json`）、生成的 `frontend/wailsjs/`、Wails 的 `build/darwin` 与 `build/windows` 模板、`build/build-core.sh`
已从主分支删除，`v0.0.6` 是可回退的最后一个 Go 版本。

## 还没做

- Windows 目标与 Windows sidecar（第一版只发 macOS arm64）
- `.md` 文件关联（双击打开），Go 版本也没有，属既有缺失