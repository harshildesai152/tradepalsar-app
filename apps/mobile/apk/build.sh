#!/usr/bin/env bash
# Builds the APK from the login in web/ and the screens in apps/web, without Gradle or the Android SDK. GitHub runs the same file:
# .github/workflows/android-apk.yml. By hand, on Ubuntu:
#   sudo apt install aapt apksigner zipalign dalvik-exchange libandroid-23-java default-jdk imagemagick
#   npm ci && ./build.sh out.apk
set -euo pipefail
cd "$(dirname "$0")"
out=$(realpath -m "${1:-Trade-Pulsar.apk}"); w=$(mktemp -d); trap 'rm -rf "$w"' EXIT
jar=/usr/lib/android-sdk/platforms/android-23/android.jar; icon=../../web/public/icons
mkdir -p "$w"/{assets,classes,res}; cp -r res/. "$w/res"
for d in "mdpi 48" "hdpi 72" "xhdpi 96" "xxhdpi 144" "xxxhdpi 192"; do set -- $d
  mkdir -p "$w/res/mipmap-$1"; convert $icon/icon-512.png -resize "$2x$2" "$w/res/mipmap-$1/ic_launcher.png"
  convert $icon/maskable-512.png -resize "$(($2 * 9 / 4))x$(($2 * 9 / 4))" "$w/res/mipmap-$1/ic_front.png"
done
fonts=node_modules/@fontsource-variable/manrope/files
cp -r web/index.html web/app.css ../../web/public/logos "$w/assets"; cp "$fonts/manrope-latin-wght-normal.woff2" "$w/assets/latin.woff2"; cp "$fonts/manrope-latin-ext-wght-normal.woff2" "$w/assets/latin-ext.woff2"
# for the website's pages (web/site): the stocks' logos as the website has them, and its typefaces
cp -r web/site/logos "$w/assets/site-logos"
for k in 400 500 600; do cp web/site/styles/dm-sans-latin-$k-normal.woff2 "$w/assets/dm-sans-$k.woff2"; done
node site-css.mjs "$w/assets/site.css"
v=node_modules/@fontsource-variable; for f in inter sora jetbrains-mono archivo-narrow; do cp $v/$f/files/$f-latin-wght-normal.woff2 "$w/assets/$f.woff2"; done
for k in 400 500 600 700; do cp node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-$k-normal.woff2 "$w/assets/plex-$k.woff2"; done
# "@/..." is how the website's own files name each other: here that is web/site. One React for the screens and for this page, even when apps/web has its own copy
node_modules/.bin/esbuild web/main.jsx --alias:@=./web/site --loader:.js=jsx --loader:.webp=file --asset-names=sectors/[name] --alias:react=./node_modules/react --alias:react-dom=./node_modules/react-dom --bundle --minify --charset=utf8 --jsx=automatic --target=chrome87 --define:process.env.NODE_ENV='"production"' --define:process.env.NEXT_PUBLIC_LOGOS='"logos"' --outfile="$w/assets/app.js" --log-level=warning
mkdir "$w/gen" "$w/stubs"; aapt package -m -J "$w/gen" -M AndroidManifest.xml -S "$w/res" -I $jar
java8="-nowarn -source 8 -target 8 -Xlint:-options -bootclasspath $jar"
javac $java8 -d "$w/stubs" stubs/android/webkit/*.java # classes that newer phones have and the android.jar here has not: not put into the app
javac $java8 -classpath "$w/stubs" -d "$w/classes" java/app/tradepulsar/demo/*.java "$w"/gen/app/tradepulsar/demo/R.java
dalvik-exchange --dex --min-sdk-version=24 --output="$w/classes.dex" "$w/classes"
n=$(git rev-list --count HEAD) # grows with every commit, so a phone accepts the new one as an update
aapt package -f --version-code "$n" --version-name "1.1.$n" -M AndroidManifest.xml -S "$w/res" -A "$w/assets" -I $jar -0 arsc -F "$w/a.apk"
(cd "$w" && aapt add a.apk classes.dex >/dev/null)
zipalign -p -f 4 "$w/a.apk" "$w/b.apk"
apksigner sign --ks demo-debug.jks --ks-pass pass:android --min-sdk-version 24 --out "$out" "$w/b.apk"; rm -f "$out.idsig"
