#!/bin/zsh
# The iPad's ink engine (src-tauri/ink/ios/Sources) checked on the Mac, with no app and no simulator: the plugin's own
# sources built for Mac Catalyst, driven by touches made by hand (src-tauri/ink/ios/check). Three parts at once: the
# scripted checks, every pen through the store and back, and random walks against a plain model (45 s). It says
# nothing of UIKit's own gestures, the web page over the surface, or the feel of a Pencil.
#   scripts/ink-check.sh [seed]
# Needs a built iOS plugin once (`tauri ios build` or `ios dev`), for swift-rs's sources.
cd "$(dirname "$0")/.." || exit 1
ink=$PWD/src-tauri/ink; out=${TMPDIR:-/tmp}/ilmi-ink-check; mkdir -p "$out"
sdk=$(xcrun --sdk macosx --show-sdk-path); sup=$sdk/System/iOSSupport
v=$(awk '/^name = "tauri"$/ { getline; gsub(/"/, "", $3); print $3; exit }' src-tauri/Cargo.lock)
api=$(find ~/.cargo/registry/src -maxdepth 2 -name "tauri-$v" | head -1)/mobile/ios-api/Sources/Tauri
rs=$(find src-tauri/target -type d -path "*checkouts/swift-rs/src-swift" 2>/dev/null | head -1)
[ -d "$api" ] && [ -n "$rs" ] || { echo "no Tauri or swift-rs sources: build the iOS app once"; exit 1; }
f=(-target arm64-apple-ios17.0-macabi -sdk $sdk -Fsystem $sup/System/Library/Frameworks -I $sup/usr/lib/swift -L $sup/usr/lib/swift -I $out -L $out -swift-version 5 -Onone -suppress-warnings)
rs=$PWD/$rs; pdf=$PWD/samples/double-major/library/lindqvist-statistical-physics.pdf
cd "$out" && rm -f check || exit 1
xcrun swiftc $f -parse-as-library -emit-module -emit-library -static -module-name SwiftRs $(find $rs -name "*.swift") -o libSwiftRs.a || exit 1
xcrun swiftc $f -parse-as-library -emit-module -emit-library -static -module-name Tauri $(find $api -name "*.swift") -o libTauri.a || exit 1
for m in $ink/native/*.m; do xcrun clang -c -w -fobjc-arc -target arm64-apple-ios17.0-macabi -isysroot $sdk -iframework $sup/System/Library/Frameworks $m -o $(basename $m .m).o || exit 1; done
xcrun swiftc $f -module-name inkcheck $ink/ios/Sources/*.swift $ink/ios/check/*.swift *.o -lTauri -lSwiftRs -framework PencilKit -framework PDFKit -framework WebKit -framework ImageIO -framework CoreHaptics -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker $ink/ios/check/Info.plist -o check || exit 1
seed=${1:-$RANDOM}
./check $pdf > script.log 2>&1 & a=$!
./check $pdf pens > pens.log 2>&1 & b=$!
./check $pdf $seed 80 > walk.log 2>&1 & c=$!
bad=0; for p in $a $b $c; do wait $p || bad=1; done
grep -hv "^pass" script.log pens.log walk.log
echo "held: $(grep -c '^pass' script.log) checks, $(grep -c '^pass' pens.log) pens, $(grep -c '^pass' walk.log) walks from seed $seed"
exit $bad
