# Build Directory

构建资源与发布脚本。桌面外壳已从 Wails v2 迁移到 Tauri v2，日常构建走 `src-tauri/`，
但 `build/` 里的图标与安装镜像外观资源仍然复用。

* `bin` - 产物目录（已在 `.gitignore`，不入库）
* `appicon.png` / `installer-background.*` - 应用图标源图与 DMG 背景图
* `create-installer-dmg.sh` - DMG 外观与打包
* `release-macos.sh` - 一条命令跑完 sidecar → 应用包 → DMG → `latest.json`

## macOS

### 打正式包

```sh
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/primemark.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""   # 私钥无口令时填空字符串
./build/release-macos.sh
```

脚本依次完成：

1. `cargo build --release --manifest-path core/Cargo.toml` 编译 sidecar（`SKIP_CORE=1` 可跳过）；
2. `cargo tauri build --bundles app`，产出 `Prime Mark.app` 与 updater 用的 `.app.tar.gz` + `.sig`；
3. 调用 `create-installer-dmg.sh`，把 Tauri 的 `.app` 塞进沿用至今的 DMG 外观模板；
4. 生成 `latest.json`（darwin-aarch64 平台条目）与 DMG 的 sha256。

产物都在 `build/bin/`：

- `Prime Mark.app` — 可直接运行
- `Prime Mark-<version>-macos-arm64.dmg` + `.sha256` — 分发用安装包
- `Prime Mark.app.tar.gz` + `.sig` — updater 包
- `latest.json` — 更新清单

### 发布

在 GitHub 建 `v<version>` Release，上传 `.app.tar.gz`、`.app.tar.gz.sig`、`latest.json`、DMG 与 sha256。
`latest.json` 里的下载地址写死为 `releases/download/v<version>/Prime%20Mark.app.tar.gz`，
所以 tag 名必须与版本号一致，否则旧客户端拉不到更新包。

签名保持 adhoc（无 Apple 开发者账号），首次打开需要用户右键 → 打开。

### 安装镜像外观

`create-installer-dmg.sh` 保持原样，只是输入从 `wails build` 的产物换成 Tauri 的产物。它自己会：

- 把背景图复制进 app 包 `Contents/Resources/installer-background-screen.png`；
- 用 Finder 脚本摆好窗口尺寸（640×428）、图标大小 104、app 与 Applications 的坐标；
- 只保留布局镜像里的 `.DS_Store`，最终镜像从干净暂存目录重建，避免 `.fseventsd` 之类的系统文件混进卷根。

窗口文案与配色都在 `installer-background.svg` 里，改完导出同名 PNG 即可。

## Windows

尚未配置 Windows 目标（第一版只发 macOS arm64）。Go 时代的 NSIS 模板已随旧外壳删除，
后续要做时需要按 Tauri 的 `bundle.targets` 重新配一遍。