#!/usr/bin/env bash
# 临时出一个「带 Applications 拖拽链接」的 DMG，不美化、不碰 Finder。
#
# 做法：把已构建的 .app 拷进暂存目录，在里面建 Applications -> /Applications 软链接，
# 再用 hdiutil 直接压成 UDZO。全程无需 AppleScript，无人值守也不会卡。
#
# 用法：
#   bash scripts/make-dmg.sh            # 版本号取自 src-tauri/tauri.conf.json
#   bash scripts/make-dmg.sh 1.0.4      # 指定版本（需与已构建的 app 一致）
#
# 前置：先跑过一次 npm run tauri build，产物在
#   src-tauri/target/release/bundle/macos/HG Desktop.app
#
# 输出：dist-release/<版本>/hg-desktop-<版本>-aarch64.dmg

set -euo pipefail

cd "$(dirname "$0")/.."
ROOT=$(pwd)
CONF="$ROOT/src-tauri/tauri.conf.json"

VERSION="${1:-$(python3 -c 'import json;print(json.load(open("'"$CONF"'"))["version"])')}"
# 第二个参数指定架构：aarch64（默认，Apple Silicon）或 x86_64（Intel）
ARCH="${2:-aarch64}"
case "$ARCH" in
  aarch64|x86_64) ;;
  *) echo "架构只支持 aarch64 或 x86_64，收到：$ARCH" >&2; exit 1 ;;
esac

if [[ "$ARCH" == "aarch64" ]]; then
  BUNDLE_DIR="$ROOT/src-tauri/target/release/bundle"
else
  BUNDLE_DIR="$ROOT/src-tauri/target/$ARCH-apple-darwin/release/bundle"
fi
APP="$BUNDLE_DIR/macos/HG Desktop.app"

if [[ ! -d "$APP" ]]; then
  echo "找不到已构建的 app：$APP" >&2
  echo "先执行：npm run tauri build -- --target $ARCH-apple-darwin" >&2
  exit 1
fi

APP_VERSION=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$APP/Contents/Info.plist")
if [[ "$APP_VERSION" != "$VERSION" ]]; then
  echo "版本不一致：app 是 $APP_VERSION，要打的是 $VERSION" >&2
  echo "改好 tauri.conf.json 后先重新构建，再出 DMG。" >&2
  exit 1
fi

OUT_DIR="$ROOT/dist-release/$VERSION"
OUT="$OUT_DIR/hg-desktop-$VERSION-$ARCH.dmg"
STAGE=$(mktemp -d /tmp/hg-dmg-stage.XXXXXX)
MOUNT_PT="$STAGE-mnt"
mkdir -p "$MOUNT_PT"
cleanup() {
  hdiutil detach -quiet "$MOUNT_PT" 2>/dev/null || true
  rm -rf "$STAGE" "$MOUNT_PT"
}
trap cleanup EXIT

mkdir -p "$OUT_DIR"
echo "暂存目录：${STAGE}（${ARCH}）"
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"

echo "生成镜像：$OUT"
hdiutil create -quiet -volname "HG Desktop" -srcfolder "$STAGE" -ov -format UDZO "$OUT"

# 挂起来确认链接和版本都在
hdiutil attach -quiet -nobrowse -mountpoint "$MOUNT_PT" "$OUT"
if [[ -L "$MOUNT_PT/Applications" ]]; then
  echo "✓ 已含 Applications 拖拽链接"
else
  echo "✗ 缺少 Applications 链接" >&2
fi
/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$MOUNT_PT/HG Desktop.app/Contents/Info.plist"
hdiutil detach -quiet "$MOUNT_PT"

ls -lh "$OUT"
echo "完成。这个 DMG 只用于手动安装，不参与在线更新。"
