#!/bin/bash
# float 离线版 APK：把 android-apk/app/src/main/assets/www 打包成一个能直接装的包。
#
# 前置：先把 www 生成出来 →
#   node scripts/build-apk-web.mjs
#
# 然后：
#   bash android-apk/build.sh
#
# 产物：android-apk/out/float.apk
#
# 说明：手机上跑不了 Google 的 build-tools 可执行文件（它们只有 x86_64），
# 所以 aapt2 / zipalign / apksigner 用系统自带的 arm64 版，d8 用 build-tools 里
# 那个 bash 包装（内部调 java，跨架构）。在 x86_64 机器（比如 GitHub Actions）上
# 这些命令也都存在，路径会自动挑。
set -e

SRC=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$SRC/.." && pwd)
OUT="$SRC/out"
WORK=${WORK:-/tmp/float-apk-build}

SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/workspace/android/sdk}}
# 平台：优先 android-34，没有就挑一个现有的（GitHub runner 上版本会变）
PLAT=""
for v in 34 35 36 33; do
  [ -f "$SDK/platforms/android-$v/android.jar" ] && { PLAT="$SDK/platforms/android-$v/android.jar"; break; }
done
[ -z "$PLAT" ] && PLAT=$(ls "$SDK"/platforms/*/android.jar 2>/dev/null | head -1)
[ -f "$PLAT" ] || { echo "找不到 android.jar（SDK=$SDK）"; exit 1; }
BT=$(ls -d "$SDK"/build-tools/*/ 2>/dev/null | sort -V | tail -1)
BT=${BT%/}
[ -n "$BT" ] || { echo "找不到 build-tools"; exit 1; }

pick() {
  for c in "$@"; do
    [ -x "$c" ] && { echo "$c"; return 0; }
  done
  return 1
}

AAPT2=$(pick /usr/bin/aapt2 "$BT/aapt2") || { echo "缺 aapt2"; exit 1; }
ZIPALIGN=$(pick /usr/bin/zipalign "$BT/zipalign") || { echo "缺 zipalign"; exit 1; }
APKSIGNER=$(pick /usr/bin/apksigner "$BT/apksigner") || { echo "缺 apksigner"; exit 1; }
D8="$BT/d8"

JAVA_HOME=${JAVA_HOME:-$(ls -d /usr/lib/jvm/java-17-openjdk-* 2>/dev/null | head -1)}
[ -n "$JAVA_HOME" ] && export PATH="$JAVA_HOME/bin:$PATH"

KS=${FLOAT_KS:-$SRC/keystore.jks}
if [ ! -f "$KS" ] && [ -f "$SRC/keystore.b64" ]; then
  base64 -d "$SRC/keystore.b64" > "$KS" 2>/dev/null || true
fi
KS_PASS=${FLOAT_KS_PASS:-dddddd}
KS_ALIAS=${FLOAT_KS_ALIAS:-dd}

echo "== 工具 =="
echo "aapt2=$AAPT2"
echo "d8=$D8"
echo "java=$(command -v java)"
java -version 2>&1 | head -1

echo "== 0. 检查 www =="
[ -f "$SRC/app/src/main/assets/www/index.html" ] || { echo "缺 assets/www/index.html，先跑 node scripts/build-apk-web.mjs"; exit 1; }

echo "== 1. 编译资源 =="
rm -rf "$WORK"
mkdir -p "$WORK"/{gen,classes,dex} "$OUT"
"$AAPT2" compile --dir "$SRC/app/src/main/res" -o "$WORK/res.zip"

echo "== 2. 链接（含 assets） =="
"$AAPT2" link -o "$WORK/base.apk" \
  -I "$PLAT" \
  --manifest "$SRC/app/src/main/AndroidManifest.xml" \
  --java "$WORK/gen" \
  --min-sdk-version 26 \
  --target-sdk-version 34 \
  --version-code 1 \
  --version-name 1.0.0 \
  -A "$SRC/app/src/main/assets" \
  "$WORK/res.zip"

echo "== 3. javac =="
find "$SRC/app/src/main/java" "$WORK/gen" -name '*.java' > "$WORK/srcs.txt"
javac -encoding UTF-8 -source 11 -target 11 -nowarn \
  -bootclasspath "$PLAT" -classpath "$PLAT" \
  -d "$WORK/classes" @"$WORK/srcs.txt" 2> "$WORK/javac.err" || {
    cat "$WORK/javac.err" | head -20
    javac -encoding UTF-8 -source 11 -target 11 -nowarn \
      -classpath "$PLAT" -d "$WORK/classes" @"$WORK/srcs.txt"
}

echo "== 4. d8 =="
find "$WORK/classes" -name '*.class' > "$WORK/classes.txt"
"$D8" --lib "$PLAT" --min-api 26 --release --output "$WORK/dex" @"$WORK/classes.txt"

echo "== 5. 打包 dex =="
cp "$WORK/base.apk" "$WORK/step.apk"
( cd "$WORK/dex" && zip -q -j "$WORK/step.apk" classes.dex )

echo "== 6. zipalign =="
"$ZIPALIGN" -f -p 4 "$WORK/step.apk" "$WORK/aligned.apk"

echo "== 7. 签名 =="
if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -alias "$KS_ALIAS" -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=float, OU=shell, O=dd, C=CN" >/dev/null 2>&1
  echo "keystore 新建：$KS"
fi
"$APKSIGNER" sign --ks "$KS" --ks-key-alias "$KS_ALIAS" \
  --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --min-sdk-version 26 \
  --out "$OUT/float.apk" "$WORK/aligned.apk"

echo "== 8. 验签 =="
"$APKSIGNER" verify "$OUT/float.apk" && echo "签名 ok"
ls -lh "$OUT/float.apk"
echo "OK -> $OUT/float.apk"
