# Prime Mark

A local-first Markdown desktop writing tool for macOS Apple Silicon, built with Tauri v2, Rust, SQLite, and a vanilla JavaScript frontend. No account and no sync service: your documents stay as plain `.md` files in the folder you choose.

**Current release: `0.1.0`** · [Download](https://github.com/smartartian/markdown-writing/releases/latest) · [Changelog](CHANGELOG.md)

## Features

### Writing

- Block-oriented Markdown editing: each block is an editable unit you can move, duplicate, and format on its own, with the rendered view and the document model kept in sync.
- Markdown source mode (`Cmd+/`) for precise control, plus per-block **source peek** (`F5`) to edit the raw Markdown of the current block without leaving the structured view.
- GFM support: tables, task lists with clickable `- [ ]` / `- [x]` checkboxes, fenced code, block quotes, nested lists, and `==highlight==`.
- Model-level undo/redo, selection mapping, and IME composition handling inside the editor core.
- In-document find and replace: next, previous, replace, replace all, and case-sensitive matching.
- Customisable shortcuts, editor font, font size, line height, and a 70% content width.

### Workspace

- Folder-based document tree with create, rename, delete, inline renaming, and context menus.
- Recent files, outline navigation, and native drag-and-drop opening.
- Autosave with an unsaved-change marker (`*`) next to the file name, plus `Cmd+S`.
- Split-pane layout controls for the recent-files panel and the editor sidebar.

### Safety

- Atomic saves: content is written to a temporary file first, then the original is replaced.
- Deleted documents move into an in-app recycle bin instead of being erased, and can be restored or purged.
- Crash-recovery snapshots detect an editing session that never finished saving.
- Path-scoped desktop file access: file operations are limited to the active document directory or files you explicitly opened.

### Delivery

- Export to plain text, PNG, PDF, or a Word-compatible document; the Markdown source stays the source of truth.
- Percentage image widths through `{width=50%}` metadata, with a configurable default for new images.

### Appearance and extension

- Light and dark modes with independently selected theme families, and `color-scheme` kept in sync.
- Four built-in theme families (paper, sepia, graphite, ocean) with light and dark variants, plus JSON user themes — see [docs/theme-config.md](docs/theme-config.md).
- Trusted local Lattice plugin packages with an inventory and status panel: enable, disable, restart, retry, logs, and restore across launches — see [docs/plugin-packages.md](docs/plugin-packages.md).
- Interface language: follow system, Chinese, or English.
- In-app update check.

## Keyboard shortcuts

Defaults; every binding can be changed in `Settings > Shortcuts`.

<details>
<summary>Show all default shortcuts</summary>

| Action | Shortcut |
| --- | --- |
| Save | `Cmd+S` |
| Find / Replace | `Cmd+F` / `Cmd+H` |
| Toggle source mode | `Cmd+/` |
| Block source peek | `F5` |
| Toggle sidebar | `Cmd+Shift+B` |
| Open settings | `Cmd+,` |
| Undo / Redo | `Cmd+Z` / `Cmd+Shift+Z` |
| Bold / Italic | `Cmd+B` / `Cmd+I` |
| Strikethrough | `Cmd+Shift+S` |
| Inline code | `Cmd+E` |
| Highlight | `Cmd+Shift+H` |
| Link | `Cmd+Shift+K` |
| Code block | `Cmd+Shift+C` |
| Quote | `Cmd+Alt+Q` |
| Unordered / Ordered / Task list | `Cmd+Shift+U` / `O` / `T` |
| Headings H1-H6 | `Option+Cmd+1` … `6` |
| Paragraph | `Option+Cmd+0` |
| Insert table | `Option+Cmd+T` |
| Insert MDX component | `Cmd+Shift+M` |
| Duplicate block | `Cmd+Shift+D` |
| Move block up / down | `Alt+Up` / `Alt+Down` |

</details>

## Editor architecture

The self-developed editor kernel lives in `frontend/src/editor-core/`. It is layered, and `npm test` enforces the boundary:

- **L0 — document logic** (`model/`, `transaction/`, `parser/`, `serializer/`, `session/`, `commands/`): immutable documents, stable block IDs, reversible transactions, revision conflict detection, and Markdown golden tests. No DOM, no `window`, no `localStorage`, no Web Workers.
- **L1 — host adapters** (`selection/`, `composition/`, `worker/`): DOM range mapping, composition events, and parser worker support.

The kernel must not import the app layer (`ui/`, `modules/`, `services/`, `main.js`) or third-party parsing libraries (`marked`, `turndown`, `dompurify`, `lattice`).

`frontend/scripts/check-editor-core-layers.mjs` runs as part of `npm test`. It fails on any new violation, and its baseline is empty, so `editor-core layers: clean` means zero tolerated violations. The rules are recorded in [AGENTS.md](AGENTS.md).

## Project structure

```text
src-tauri/             Tauri shell: window options, native menu, and the file APIs exposed to JavaScript
  src/commands/        one module per API domain (app, document, search, update, …)
  src/core.rs          long-lived sidecar client for the Rust search/parse core
  native/icon.m        Objective-C bridge for the runtime Dock icon
core/                  Rust sidecar (primemark-core): markdown parse, image, tantivy index
build/                 application icon, DMG layout script, and the release script
frontend/
  src/editor-core/     editor kernel, see Editor architecture above
  src/ui/              editor surface: WYSIWYG, source peek, find/replace, outline, paste, splitter, brand
  src/modules/         editor wiring, file tree, settings, export, safety
  src/services/        storage adapters (Tauri, Wails, or browser) selected by document-store
  src/themes/          theme registry, built-in palettes, validation and migration
  src/markdown/        renderer, sanitizer, and asset resolution
  src/i18n/            language resolution, translations, runtime switching
  src/plugin-runtime/  Lattice application runtime and plugin inventory bridge
  src/dev-tools/       development-only shadow comparison, loaded only in dev builds
  scripts/             editor-core layering gate, theme colour audit, editor benchmark
website/               static product website
docs/                  theme configuration, plugin packages, manual GUI QA checklist
```

## Requirements

- **Packaged app:** macOS on Apple Silicon (M1 and later). Intel Mac, Windows, and Linux packages are not published, and macOS builds are unsigned, so the first launch may require confirmation in System Settings → Privacy & Security.
- **Building from source:** Rust stable, the Tauri CLI v2, and Node.js 22+. The legacy Go sources still build with Go 1.23+ and the Wails CLI v2.12.0, but they are no longer the shipping shell.

## Development

Install frontend dependencies and run the desktop app with hot reload:

```sh
cd frontend
npm install
```

```sh
cargo tauri dev
```

Run checks:

```sh
cd frontend && npm test
cd frontend && npm run build
cd ../website && npm run check && npm test
cargo test --manifest-path core/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

The Go sources are still exercised by `go test ./...` and `go vet ./...` until the legacy shell is removed.

`npm test` covers the editor-core layering gate, the editor-core suites, and the `src/ui` integration suites. Two extra frontend scripts are available:

```sh
cd frontend
npm run audit:theme    # audit theme token colours
npm run bench:editor   # benchmark the editor core
```

## Build

```sh
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/primemark.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""
./build/release-macos.sh
```

The script builds the sidecar, compiles the Tauri app, packages `Prime Mark-<version>-macos-arm64.dmg` with the Finder layout from `build/create-installer-dmg.sh`, and emits the updater artifacts (`.app.tar.gz`, `.sig`) plus `latest.json` into `build/bin/`. Signing stays adhoc; there is no Apple Developer ID.

## Release

Pushing a `v*` tag triggers `.github/workflows/release.yml`:

1. `verify` runs the same checks as CI on Ubuntu.
2. `package-macos` checks that the tag matches `src-tauri/tauri.conf.json`, runs `build/release-macos.sh`, and publishes a GitHub Release with the DMG, its `.sha256`, the updater artifacts, and `latest.json`; the release notes come from `CHANGELOG.md`.

Two repository secrets are required: `TAURI_SIGNING_PRIVATE_KEY` (the minisign private key) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty string when the key has no password). The in-app updater reads `releases/latest/download/latest.json`, verifies the `.sig`, and replaces the app bundle in place.

## Data locations

```text
<user-config>/Prime Mark/
  primemark.db          app state (window size, pending changes), settings, recent files, recycle-bin index, recovery snapshot
  themes/               JSON user themes
  plugins/              local Lattice plugin packages
  recycle-bin/          documents removed from the document folder
```

`<user-config>` is `~/Library/Application Support` on macOS. Documents are never copied into this directory: they stay as `.md` files in the folder you opened.

Upgrading from the pre-rename release moves `<user-config>/md-editor-desktop/` to `<user-config>/Prime Mark/` on first launch, including `markdown-writing.db` → `primemark.db`, so window size, recent files, recycle-bin index, and the recovery snapshot survive the rename.

## Official website

The standalone product website lives in `website/` and is published through GitHub Pages by `.github/workflows/pages.yml`. Preview it locally:

```sh
python3 -m http.server 4173 -d website
```

`website/releases.json` is a cached release manifest built from the GitHub Releases API; when it is empty or stale, the site reads the API directly instead. The repository must have Pages enabled with **GitHub Actions** as the source for the deploy workflow to publish.

## Manual GUI QA

Native IME, close, save-failure, table, code block, drag-and-drop, and large-document checks are documented in [docs/manual-qa.md](docs/manual-qa.md).

## Security notes

- Rendered Markdown is sanitized before it is inserted into the DOM.
- Desktop file operations are limited to the active document directory or files explicitly opened by the user.
- Local file writes use a temporary file and an atomic rename to reduce corruption risk.
- Plugin packages are trusted local files; only install packages you have reviewed.
