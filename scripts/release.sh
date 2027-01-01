#!/bin/bash
# いまの HEAD（コミット済みの中身）の本番用アプリを TestFlight へ送る。使い方と必要な設定は README.md にある。
set -euo pipefail
export LANG=en_US.UTF-8
cd "$(dirname "$0")/.."

fail() {
  echo "$1" >&2
  exit 1
}

version=${1:-}
[[ $version =~ ^0(\.(0|[1-9][0-9]*)){2}$ && $version != 0.0.0 ]] || fail '使い方: scripts/release.sh 0.<minor>.<patch>'
# 本番の値は、.env の EXPO_PUBLIC_ の行だけを使う。シェルに残る値と代役の指定は持ち込まない
[[ -f .env ]] || fail '.env がありません。.env.example を写して、本番の値を入れます'
unset APP_STANDIN ${!EXPO_PUBLIC_@}
export APP_ENV=production APP_VERSION="$version"
while IFS= read -r -d '' pair; do export "$pair"; done < <(node -e '
  const env = require("node:util").parseEnv(require("node:fs").readFileSync(".env", "utf8"))
  for (const [name, value] of Object.entries(env))
    if (name.startsWith("EXPO_PUBLIC_")) process.stdout.write(`${name}=${value}\0`)')
# 値が欠けるか形が違えば、ここで止まる
node app.config.ts

missing=
for name in ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH EXPO_APPLE_TEAM_ID; do
  [[ -n ${!name:-} ]] || missing="$missing $name"
done
[[ -z $missing ]] || fail "環境変数が足りません:$missing"
[[ -f $ASC_KEY_PATH ]] || fail "ASC_KEY_PATH の鍵のファイルがありません: $ASC_KEY_PATH"

sha=$(git rev-parse HEAD)
# アプリが App Store Connect に無ければ、ここで手順を出して止まる。
build=$(node scripts/asc.mjs next-build)

work=$(realpath "$(mktemp -d)")
trap '(($? == 0)) || echo "失敗しました。途中のファイルとログ: $work" >&2' EXIT
echo "v${version}（ビルド ${build}、${sha}）をビルドして送ります。ログ: $work/build.log"

git archive "$sha" | tar -x -C "$work"
# ビルド番号はビルドの中だけに置く。
# xcodebuild は鍵の ID を出力に含めるため、出力は画面に出さずファイルに残す。
(
  cd "$work"
  export APP_BUILD_NUMBER="$build"
  exec > build.log 2>&1
  npm ci

  npx expo prebuild --platform ios --clean
  # Xcode の名前はアプリの名前から Expo が決めるので、作られた物を読む。
  name=$(basename ios/*.xcodeproj .xcodeproj)

  cat > ExportOptions.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>upload</string>
<key>signingStyle</key><string>automatic</string>
<key>teamID</key><string>${EXPO_APPLE_TEAM_ID}</string>
<key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
  auth=(-allowProvisioningUpdates -authenticationKeyPath "$ASC_KEY_PATH"
    -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
  xcodebuild archive -workspace "ios/$name.xcworkspace" -scheme "$name" -configuration Release \
    -destination generic/platform=iOS -archivePath app.xcarchive "${auth[@]}" \
    DEVELOPMENT_TEAM="$EXPO_APPLE_TEAM_ID"
  xcodebuild -exportArchive -archivePath app.xcarchive -exportPath export \
    -exportOptionsPlist ExportOptions.plist "${auth[@]}"
)

echo "ビルド ${build} を送りました。App Store Connect の処理を待ちます。"
node scripts/asc.mjs wait "$version" "$build"

rm -rf "$work"
echo "版: $version"
echo "ビルド番号: $build"
echo "SHA: $sha"
