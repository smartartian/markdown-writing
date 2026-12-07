#!/bin/sh
# 把 Rust sidecar 编译好并放进应用包里。
# 必须在 wails build 之后运行：wails 会清空 build/bin 与应用目录。
#
# 用法（macOS 本地）：
#   ./build/build-core.sh
# 用法（指定 tripe，供 CI 交叉/本机构建）：
#   ./build/build-core.sh aarch64-apple-darwin
#   ./build/build-core.sh x86_64-pc-windows-msvc
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/.." && pwd)
APP_NAME="${APP_NAME:-Prime Mark}"
TARGET_TRIPLE="${1:-}"

cd "$REPO_ROOT"

if [ -n "$TARGET_TRIPLE" ]; then
  cargo build --release --manifest-path core/Cargo.toml --target "$TARGET_TRIPLE"
  BIN="core/target/$TARGET_TRIPLE/release/primemark-core"
else
  cargo build --release --manifest-path core/Cargo.toml
  BIN="core/target/release/primemark-core"
fi

case "$TARGET_TRIPLE" in
  *windows*)
    BIN="$BIN.exe"
    DEST_DIR="${DEST_DIR:-build/bin}"
    ;;
  *)
    DEST_DIR="${DEST_DIR:-build/bin/$APP_NAME.app/Contents/MacOS}"
    ;;
esac

if [ ! -d "$DEST_DIR" ]; then
  echo "目标目录不存在: $DEST_DIR（先执行 wails build）" >&2
  exit 1
fi

cp "$BIN" "$DEST_DIR/"
chmod +x "$DEST_DIR/$(basename "$BIN")"

# 往已签名的 .app 里塞新二进制会让原有签名失效，这里重新做一次 adhoc 签名。
if [ -d "build/bin/$APP_NAME.app" ] && command -v codesign >/dev/null 2>&1; then
  codesign --force --deep --sign - "build/bin/$APP_NAME.app" >/dev/null 2>&1 || \
    echo "警告: adhoc 重签失败，如需分发请手动检查签名" >&2
fi

# 体积与指纹一起打出来，便于确认打包的是新二进制。
SIZE=$(wc -c < "$DEST_DIR/$(basename "$BIN")" | tr -d ' ')
SHA=$(shasum -a 256 "$DEST_DIR/$(basename "$BIN")" 2>/dev/null | cut -d' ' -f1 || sha256sum "$DEST_DIR/$(basename "$BIN")" | cut -d' ' -f1)
echo "sidecar 已就位: $DEST_DIR/$(basename "$BIN")  ${SIZE} 字节  sha256=$SHA"