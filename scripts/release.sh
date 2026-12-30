#!/bin/bash
# origin/main の先頭を TestFlight へ送り、GitHub のタグとリリースを付ける。
# 使い方と必要な設定は README.md の「リリース」にある。
set -euo pipefail
export LANG=en_US.UTF-8
cd "$(dirname "$0")/.."

fail() {
  echo "$1" >&2
  exit 1
}

version=${1:-}
[[ $version =~ ^0(\.(0|[1-9][0-9]*)){2}$ ]] || fail '使い方: scripts/release.sh 0.<minor>.<patch>'
: "${ASC_KEY_ID:?}" "${ASC_ISSUER_ID:?}" "${ASC_KEY_PATH:?}" "${EXPO_APPLE_TEAM_ID:?}"

latest=$(git ls-remote --refs --tags --sort=-v:refname origin 'refs/tags/v*' | sed -n '1s#.*/v##p')
[[ $version != "$latest" && $(printf '%s\n' "$latest" "$version" | sort -V | tail -1) == "$version" ]] ||
  fail "最新のタグ v${latest} より大きい版を指定してください"
[[ $(gh api 'repos/{owner}/{repo}' --jq .permissions.push) == true ]] || fail 'gh に、このリポジトリへ書き込む権限がありません'

git fetch --quiet origin main
sha=$(git rev-parse origin/main)
build=$(node scripts/asc.mjs next-build)

work=$(realpath "$(mktemp -d)")
trap '(($? == 0)) || echo "失敗しました。途中のファイルとログ: $work" >&2' EXIT
echo "v${version}（ビルド ${build}、${sha}）をビルドして送ります。ログ: $work/build.log"

git archive "$sha" | tar -x -C "$work"
# 本番の設定は Git に無い。Expo が prebuild でも JS のまとめでも読む .env.local の名前で写す。
[[ ! -f .env.production.local ]] || cp .env.production.local "$work/.env.local"
# 本番の指定と版はビルドの中だけに置く（asc.mjs も app.config.ts を読むので、外へ出すと設定を求められる）。
# xcodebuild は鍵の ID を出力に含めるため、出力は画面に出さずファイルに残す。
(
  cd "$work"
  export APP_ENV=production APP_VERSION="$version" APP_BUILD_NUMBER="$build"
  npm ci > build.log 2>&1
  # 本番の設定が欠けていれば、ここで名前を画面に出して止まる。
  npx expo config > /dev/null
  exec >> build.log 2>&1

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
url=$(gh release create "v$version" --target "$sha" --title "v$version" --generate-notes)

rm -rf "$work"
echo "版: $version"
echo "ビルド番号: $build"
echo "SHA: $sha"
echo "リリース: $url"
