#!/usr/bin/env bash
# Builds the demo APK without Gradle or the Android SDK. Needs, on Ubuntu:
#   apt install aapt apksigner zipalign dalvik-exchange libandroid-23-java default-jdk imagemagick
# and `npm ci` done in apps/web. Usage: KEYSTORE=/path/key.jks KEYPASS=... ./build.sh out.apk
set -euo pipefail
cd "$(dirname "$0")"
out=$(realpath -m "${1:-Trade-Pulsar-Demo.apk}"); w=$(mktemp -d); trap 'rm -rf "$w"' EXIT
jar=/usr/lib/android-sdk/platforms/android-23/android.jar; web=../../web; icon=$web/public/icons
mkdir -p "$w"/{assets,classes,res}; cp -r res/. "$w/res"
for d in "mdpi 48" "hdpi 72" "xhdpi 96" "xxhdpi 144" "xxxhdpi 192"; do set -- $d
  mkdir -p "$w/res/mipmap-$1"; convert $icon/icon-512.png -resize "$2x$2" "$w/res/mipmap-$1/ic_launcher.png"
  convert $icon/maskable-512.png -resize "$(($2 * 9 / 4))x$(($2 * 9 / 4))" "$w/res/mipmap-$1/ic_front.png"
done
fonts=${FONTS:-$web/node_modules/@fontsource-variable/manrope/files}
cp web/index.html web/app.css "$w/assets"; cp "$fonts/manrope-latin-wght-normal.woff2" "$w/assets/latin.woff2"; cp "$fonts/manrope-latin-ext-wght-normal.woff2" "$w/assets/latin-ext.woff2"
NODE_PATH=$web/node_modules ${ESBUILD:-npx esbuild} web/main.jsx --bundle --minify --charset=utf8 --jsx=automatic --target=chrome87 --define:process.env.NODE_ENV='"production"' --outfile="$w/assets/app.js" --log-level=warning
javac -nowarn -source 8 -target 8 -Xlint:-options -bootclasspath $jar -d "$w/classes" java/app/tradepulsar/demo/*.java
dalvik-exchange --dex --min-sdk-version=24 --output="$w/classes.dex" "$w/classes"
aapt package -f -M AndroidManifest.xml -S "$w/res" -A "$w/assets" -I $jar -0 arsc -F "$w/a.apk"
(cd "$w" && aapt add a.apk classes.dex >/dev/null)
zipalign -p -f 4 "$w/a.apk" "$w/b.apk"
apksigner sign --ks "$KEYSTORE" --ks-pass env:KEYPASS --min-sdk-version 24 --out "$out" "$w/b.apk"; rm -f "$out.idsig"
