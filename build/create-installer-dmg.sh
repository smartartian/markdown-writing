#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="${0:A:h}"
REPO_ROOT="${SCRIPT_DIR:h}"

resolve_path() {
  case "$1" in
    /*) print -r -- "$1" ;;
    *) print -r -- "${REPO_ROOT}/$1" ;;
  esac
}

APP_NAME="${APP_NAME:-Prime Mark}"
APP_BUNDLE="${APP_BUNDLE:-${APP_NAME}.app}"
SOURCE_APP="$(resolve_path "${SOURCE_APP:-build/bin/Prime Mark.app}")"
OUTPUT_DMG="$(resolve_path "${OUTPUT_DMG:-build/bin/${APP_NAME}-Installer.dmg}")"
VOLUME_NAME="${VOLUME_NAME:-${APP_NAME} Installer}"
BACKGROUND="$(resolve_path "${BACKGROUND:-build/installer-background.png}")"
WINDOW_WIDTH="${WINDOW_WIDTH:-640}"
# Finder 的 bounds 包含标题栏。背景图高 400pt；标题栏约 28pt，
# 因此总高设为 428pt，避免内容区不足而出现滚动条。
WINDOW_HEIGHT="${WINDOW_HEIGHT:-428}"
WINDOW_X="${WINDOW_X:-400}"
WINDOW_Y="${WINDOW_Y:-100}"
APP_X="${APP_X:-140}"
APP_Y="${APP_Y:-200}"
APPS_X="${APPS_X:-500}"
APPS_Y="${APPS_Y:-200}"
ICON_SIZE="${ICON_SIZE:-104}"

if [[ ! -d "$SOURCE_APP" ]]; then
  print -u2 -- "Missing built app at $SOURCE_APP"
  exit 1
fi

if [[ ! -f "$BACKGROUND" ]]; then
  print -u2 -- "Missing installer background at $BACKGROUND"
  exit 1
fi

tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/primemark-installer.XXXXXX")"
stage="$tmp_dir/stage"
dmg="$tmp_dir/raw.dmg"
device=""
# Finder 把背景图存为别名，别名按卷名解析。布局卷名必须与最终卷名一致，
# 否则最终镜像里背景会变成空白；所以先卸载同名旧卷，避免挂载成 "... 1"。
layout_volume_name="$VOLUME_NAME"
if [[ -d "/Volumes/$layout_volume_name" ]]; then
  print -u2 -- "Ejecting existing volume named $layout_volume_name before layout"
  hdiutil detach "/Volumes/$layout_volume_name" -quiet >/dev/null 2>&1 || {
    print -u2 -- "Please eject /Volumes/$layout_volume_name and retry"
    exit 1
  }
fi

cleanup() {
  if [[ -n "$device" ]]; then
    hdiutil detach "$device" -quiet >/dev/null 2>&1 || true
  fi
  rm -rf "$tmp_dir"
}

trap cleanup EXIT INT TERM

mkdir -p "$stage"
ditto "$SOURCE_APP" "$stage/$APP_BUNDLE"
# 背景放在 App 副本的 Resources 中，而不是卷根目录的点目录。这样即使 Finder
# 开启“显示所有文件”，安装窗口也不会多出 .background 图标。
# 资源名带 -screen 后缀：Finder 按路径缓存背景位图，换过图的老路径会继续显示旧图。
ditto "$BACKGROUND" "$stage/$APP_BUNDLE/Contents/Resources/installer-background-screen.png"
codesign --force --sign - "$stage/$APP_BUNDLE"
ln -s /Applications "$stage/Applications"

mkdir -p "${OUTPUT_DMG:h}"

hdiutil create \
  -srcfolder "$stage" \
  -volname "$layout_volume_name" \
  -fs HFS+ \
  -fsargs "-c c=64,a=16,e=16" \
  -format UDRW \
  -ov \
  "$dmg" >/dev/null

attach_output="$(hdiutil attach -readwrite -noautoopen "$dmg")"
device="$(print -r -- "$attach_output" | awk '/^\/dev\/disk/ { print $1; exit }')"
volume="$(print -r -- "$attach_output" | awk -F '\t' '$3 != "" { print $3; exit }')"

if [[ -z "$device" || ! -d "$volume" ]]; then
  print -u2 -- "Failed to mount installer dmg"
  exit 1
fi

if [[ -e "$volume/$APP_BUNDLE" ]]; then
  xattr -d com.apple.quarantine "$volume/$APP_BUNDLE" >/dev/null 2>&1 || true
fi

osascript - \
  "$layout_volume_name" \
  "$APP_BUNDLE" \
  "$WINDOW_X" \
  "$WINDOW_Y" \
  "$WINDOW_WIDTH" \
  "$WINDOW_HEIGHT" \
  "$APP_X" \
  "$APP_Y" \
  "$APPS_X" \
  "$APPS_Y" \
  "$ICON_SIZE" \
  "$volume" <<'APPLESCRIPT'
on run argv
  set volumeName to item 1 of argv
  set appBundleName to item 2 of argv
  set windowX to item 3 of argv as integer
  set windowY to item 4 of argv as integer
  set windowWidth to item 5 of argv as integer
  set windowHeight to item 6 of argv as integer
  set appX to item 7 of argv as integer
  set appY to item 8 of argv as integer
  set appsX to item 9 of argv as integer
  set appsY to item 10 of argv as integer
  set iconSize to item 11 of argv as integer
  set volumePath to item 12 of argv

  tell application "Finder"
    set installerDisk to missing value
    repeat 40 times
      try
        set installerDisk to first disk whose name is volumeName
        exit repeat
      on error
        delay 0.25
      end try
    end repeat

    if installerDisk is missing value then error "Installer disk was not mounted"

    tell installerDisk
      open
      delay 1
      set installerWindow to container window
      set current view of installerWindow to icon view
      set toolbar visible of installerWindow to false
      set statusbar visible of installerWindow to false
      set pathbar visible of installerWindow to false
      set sidebar width of installerWindow to 0
      set bounds of installerWindow to {windowX, windowY, windowX + windowWidth, windowY + windowHeight}

      set viewOptions to the icon view options of installerWindow
      set arrangement of viewOptions to not arranged
      set icon size of viewOptions to iconSize
      set shows item info of viewOptions to false
      set backgroundPicture to POSIX file (volumePath & "/" & appBundleName & "/Contents/Resources/installer-background-screen.png") as alias
      set background picture of viewOptions to backgroundPicture

      set position of item appBundleName of installerWindow to {appX, appY}
      set position of item "Applications" of installerWindow to {appsX, appsY}
      update without registering applications
      delay 1
      close installerWindow
    end tell
  end tell
end run
APPLESCRIPT

sync
hdiutil detach "$device" -quiet
device=""

# 布局镜像只用来产出 .DS_Store：读写挂载会让 fseventsd 在卷根生成 .fseventsd，
# 那个目录会作为额外图标出现在安装窗口里，而且在普通权限下删不掉。
# 因此最终镜像改为从干净的暂存目录重新生成，全程不读写挂载，
# 体积更小，也不含 .fseventsd / .Trashes 这类系统文件。
layout_mount="$(mktemp -d "${TMPDIR:-/tmp}/primemark-layout.XXXXXX")"
hdiutil attach -readonly -nobrowse -mountpoint "$layout_mount" "$dmg" >/dev/null
if [[ ! -f "$layout_mount/.DS_Store" ]]; then
  print -u2 -- "Layout image has no .DS_Store; Finder layout was not applied"
  hdiutil detach "$layout_mount" -quiet >/dev/null 2>&1 || true
  exit 1
fi
cp "$layout_mount/.DS_Store" "$tmp_dir/DS_Store"
hdiutil detach "$layout_mount" -quiet >/dev/null 2>&1 || true
rmdir "$layout_mount" 2>/dev/null || true

final_stage="$tmp_dir/final"
mkdir -p "$final_stage"
ditto "$stage/$APP_BUNDLE" "$final_stage/$APP_BUNDLE"
ln -s /Applications "$final_stage/Applications"
cp "$tmp_dir/DS_Store" "$final_stage/.DS_Store"

mkdir -p "${OUTPUT_DMG:h}"
rm -f "$OUTPUT_DMG"
hdiutil create \
  -srcfolder "$final_stage" \
  -volname "$VOLUME_NAME" \
  -fs HFS+ \
  -fsargs "-c c=64,a=16,e=16" \
  -format UDZO \
  -imagekey zlib-level=9 \
  -ov \
  "$OUTPUT_DMG" >/dev/null

# 交付前确认镜像里只有预期内容：多了隐藏文件说明构建流程又混进了系统缓存。
verify_mount="$(mktemp -d "${TMPDIR:-/tmp}/primemark-verify.XXXXXX")"
hdiutil attach -readonly -nobrowse -mountpoint "$verify_mount" "$OUTPUT_DMG" >/dev/null
unexpected="$(ls -a "$verify_mount" | grep -E '^\.' | grep -v -E '^\.{1,2}$' | grep -v -E '^\.DS_Store$' || true)"
hdiutil detach "$verify_mount" -quiet >/dev/null 2>&1 || true
rmdir "$verify_mount" 2>/dev/null || true
if [[ -n "$unexpected" ]]; then
  print -u2 -- "Installer image contains unexpected hidden entries: $unexpected"
  exit 1
fi

print -r -- "$OUTPUT_DMG"
