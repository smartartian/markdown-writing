#!/bin/sh
# 打 macOS 正式包：sidecar → Tauri release 包 → 复刻外观的 DMG → 更新清单。
#
# 用法：
#   ./build/release-macos.sh              # 版本取 src-tauri/tauri.conf.json
#   SKIP_CORE=1 ./build/release-macos.sh  # 复用已编好的 sidecar
#
# 需要的环境变量（updater 签名，缺一不可）：
#   TAURI_SIGNING_PRIVATE_KEY          私钥内容；未设置时回退读 ~/.tauri/primemark.key
#   TAURI_SIGNING_PRIVATE_KEY_PASSWORD 私钥口令；无口令时设为空字符串
#
# 产物：
#   build/bin/Prime Mark.app                                 可直接运行的 app
#   build/bin/Prime Mark-<version>-macos-arm64.dmg           拖到 Applications 的安装包
#   build/bin/Prime Mark-<version>-macos-arm64.dmg.sha256
#   build/bin/Prime Mark.app.tar.gz / .sig                   updater 包与签名
#   build/bin/latest.json                                    挂到 Release 的更新清单
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/.." && pwd)
APP_NAME="${APP_NAME:-Prime Mark}"
cd "$REPO_ROOT"

export PATH="/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:$HOME/.cargo/bin:${PATH:-}"

VERSION=$(python3 -c "import json;print(json.load(open('src-tauri/tauri.conf.json'))['version'])")
RELEASE_DIR="src-tauri/target/release/bundle/macos"
APP="$RELEASE_DIR/$APP_NAME.app"
TARBALL="$RELEASE_DIR/$APP_NAME.app.tar.gz"
SIGFILE="$TARBALL.sig"
OUT_DIR="build/bin"
DMG="$OUT_DIR/$APP_NAME-$VERSION-macos-arm64.dmg"

# ---- 1. sidecar ----
if [ "${SKIP_CORE:-0}" = "1" ]; then
  echo "== 跳过 sidecar 构建（SKIP_CORE=1）"
else
  echo "== 构建 sidecar primemark-core (release)"
  cargo build --release --manifest-path core/Cargo.toml
fi
CORE_BIN="core/target/release/primemark-core"
[ -x "$CORE_BIN" ] || { echo "缺少 sidecar: $CORE_BIN" >&2; exit 1; }

# ---- 2. Tauri release 包 + updater 签名 ----
if [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  if [ -f "$HOME/.tauri/primemark.key" ]; then
    TAURI_SIGNING_PRIVATE_KEY=$(cat "$HOME/.tauri/primemark.key")
  else
    echo "缺少 TAURI_SIGNING_PRIVATE_KEY（或 ~/.tauri/primemark.key），无法签更新包" >&2
    exit 1
  fi
fi
export TAURI_SIGNING_PRIVATE_KEY
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD-}"

echo "== 构建 Tauri release 包 v$VERSION"
cargo tauri build --bundles app
[ -d "$APP" ] || { echo "缺少构建产物: $APP" >&2; exit 1; }
[ -f "$SIGFILE" ] || { echo "缺少更新签名: $SIGFILE" >&2; exit 1; }

# ---- 3. DMG（沿用 Wails 时代的外观脚本，只换输入）----
echo "== 生成安装镜像"
mkdir -p "$OUT_DIR"
rm -rf "$OUT_DIR/$APP_NAME.app"
ditto "$APP" "$OUT_DIR/$APP_NAME.app"
SOURCE_APP="$OUT_DIR/$APP_NAME.app" \
OUTPUT_DMG="$DMG" \
VOLUME_NAME="$APP_NAME" \
  "$SCRIPT_DIR/create-installer-dmg.sh" >/dev/null
shasum -a 256 "$DMG" | cut -d' ' -f1 > "$DMG.sha256"

# updater 包也放进 build/bin，方便一次性挂到 Release
cp "$TARBALL" "$OUT_DIR/$APP_NAME.app.tar.gz"
cp "$SIGFILE" "$OUT_DIR/$APP_NAME.app.tar.gz.sig"

# ---- 4. latest.json ----
echo "== 生成 latest.json"
python3 - "$APP_NAME" "$VERSION" "$OUT_DIR" <<'PY'
import json, sys
from datetime import datetime, timezone
app_name, version, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
signature = open(f"{out_dir}/{app_name}.app.tar.gz.sig", encoding="utf-8").read().strip()
asset = f"{app_name}.app.tar.gz".replace(" ", "%20")
payload = {
    "version": version,
    "notes": f"Prime Mark {version}（Tauri 版）",
    "pub_date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "platforms": {
        "darwin-aarch64": {
            "signature": signature,
            "url": f"https://github.com/smartartian/markdown-writing/releases/download/v{version}/{asset}",
        }
    },
}
with open(f"{out_dir}/latest.json", "w", encoding="utf-8") as fh:
    json.dump(payload, fh, ensure_ascii=False, indent=2)
    fh.write("\n")
PY

echo
echo "== 完成 v$VERSION"
echo "   app        $OUT_DIR/$APP_NAME.app"
echo "   dmg        $DMG  ($(wc -c < "$DMG" | tr -d ' ') 字节)"
echo "   dmg sha256 $(cat "$DMG.sha256")"
echo "   updater    $OUT_DIR/$APP_NAME.app.tar.gz + .sig"
echo "   manifest   $OUT_DIR/latest.json"
echo
echo "发布到 GitHub Releases 时，需要上传：$APP_NAME.app.tar.gz、$APP_NAME.app.tar.gz.sig、latest.json、以及 DMG。"