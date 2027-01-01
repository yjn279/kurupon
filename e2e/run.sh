#!/bin/bash
# いまの作業ツリーのアプリを専用のシミュレータに入れ、手元のサーバーにつないで、iPhone でしか分からない流れを確かめる。
# 使い方: e2e/run.sh [test1Launch test2Touch …]（指定しなければ全部）
set -euo pipefail
export LANG=en_US.UTF-8 CI=1 WRANGLER_SEND_METRICS=false
unset APP_ENV
# 配らないビルドなので、版は 0.0.0。端末の機能（Apple でサインイン、App Store）は代役にする
export APP_VERSION=0.0.0 APP_STANDIN=1

fail() {
  echo "$1" >&2
  exit 1
}

simulator='Kurupon iPhone 17'

# ビルドとシミュレータは 1 組だけなので、別の実行が終わるまで待つ。
cache=$HOME/Library/Caches/kurupon-e2e
mkdir -p "$cache"
[[ -n ${E2E_LOCKED:-} ]] || E2E_LOCKED=1 exec lockf -k "$cache/lock" "$0" "$@"

cd "$(dirname "$0")/.."
results=$cache/results
rm -rf "$results"
mkdir -p "$results"
selection=(-parallel-testing-enabled NO)
for name in "$@"; do
  grep -qF "func $name()" e2e/KuruponUITests/KuruponUITests.swift || fail "テスト $name はありません。"
  selection+=("-only-testing:KuruponUITests/KuruponUITests/$name")
done

# 手元のサーバーの番地。8790 番台の空いている所を使う。
port=
for candidate in {8790..8799}; do
  if ! lsof -nP -iTCP:"$candidate" -sTCP:LISTEN > /dev/null; then
    port=$candidate
    break
  fi
done
[[ -n $port ]] || fail "8790〜8799 番に空きがありません。"
export EXPO_PUBLIC_SERVER_URL=http://127.0.0.1:$port

udid=$(xcrun simctl list devices available | sed -nE "s/^ *$simulator \(([0-9A-F-]{36})\) .*/\1/p" | head -1)
if [[ -z $udid ]]; then
  echo "シミュレータ「${simulator}」を作ります。"
  udid=$(xcrun simctl create "$simulator" "iPhone 17")
fi

# 片付けるのは、この実行が起動した物だけ。サーバーは子のプロセスを持つので、まとまりごと止める。
server=
booted=
cleanup() {
  if [[ -n $server ]]; then kill -- "-$server" 2> /dev/null || echo "サーバーは先に終わっていました。" >&2; fi
  if [[ -n $booted ]]; then xcrun simctl shutdown "$udid"; fi
}
trap cleanup EXIT

# アプリの中身になるファイル（コミットしていない変更を含む）の写しと、その内容のハッシュ。ビルドの設定を持つこのファイルも含める。
cp "$(git rev-parse --git-path index)" "$cache/index"
tree=$(
  export GIT_INDEX_FILE=$cache/index
  git add -A && git rm -rq --cached --ignore-unmatch -- e2e '*.md' ':!e2e/run.sh' && git write-tree
)
app=$cache/DerivedData/Build/Products/Release-iphonesimulator

# 接続先はアプリに焼き込まれるので、番地が変わった時もビルドする。
if [[ $(cat "$cache/built" 2> /dev/null) != "$tree $EXPO_PUBLIC_SERVER_URL" ]]; then
  echo "アプリをビルドします。ログ: $cache/build.log"
  rm -rf "$cache/built" "$app"
  mkdir -p "$cache/src"
  find "$cache/src" -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} +
  git archive "$tree" | tar -x -C "$cache/src"
  # 手元だけで通る署名（-）を付ける。前のビルドの接続先が残らないように、まとめ直しの控えは使わない。
  (
    cd "$cache/src" &&
      npm ci &&
      npx expo prebuild --platform ios --clean &&
      name=$(basename ios/*.xcodeproj .xcodeproj) &&
      EXTRA_PACKAGER_ARGS=--reset-cache xcodebuild build -workspace "ios/$name.xcworkspace" -scheme "$name" \
        -configuration Release -destination "id=$udid" -derivedDataPath "$cache/DerivedData" \
        ONLY_ACTIVE_ARCH=YES CODE_SIGN_IDENTITY=-
  ) > "$cache/build.log" 2>&1 || fail "ビルドに失敗しました。ログ: $cache/build.log"
  grep -qaF "$EXPO_PUBLIC_SERVER_URL" "$app"/*.app/main.jsbundle || fail "アプリに接続先が入っていません。"
  grep -qaF web-apple-sub "$app"/*.app/main.jsbundle || fail "アプリに代役が入っていません。"
  echo "$tree $EXPO_PUBLIC_SERVER_URL" > "$cache/built"
  echo "ビルドしました（${SECONDS} 秒）。"
fi

set -m
PORT=$port npm run server > "$results/server.log" 2>&1 &
server=$!
set +m
until grep -qxF "$EXPO_PUBLIC_SERVER_URL" "$results/server.log"; do
  kill -0 "$server" 2> /dev/null || fail "サーバーが起動しません。ログ: $results/server.log"
  sleep 0.2
done

if ! xcrun simctl list devices booted | grep -qF "$udid"; then booted=1; fi
xcrun simctl bootstatus "$udid" -b > /dev/null
xcrun simctl ui "$udid" appearance light
xcrun simctl ui "$udid" content_size large
xcrun simctl install "$udid" "$app"/*.app
# 前の実行で入れたテストの本体が残っていると、テストを書き換えたあとの 1 回目に、書き換える前のものが動く。
xcrun simctl uninstall "$udid" com.yjn279.kurupon.uitests.xctrunner
data=$(xcrun simctl get_app_container "$udid" com.yjn279.kurupon data)

# xcodebuild は project の中に控えを書くので、写しで流す。中身が変わったファイルだけを今の時刻で写し、テストのビルドに変更を気づかせる。
rsync -rc --delete e2e/ "$cache/e2e/"

SECONDS=0
status=0
TEST_RUNNER_APP_DATA=$data TEST_RUNNER_SERVER_URL=$EXPO_PUBLIC_SERVER_URL \
  xcodebuild test -project "$cache/e2e/KuruponUITests.xcodeproj" -scheme KuruponUITests -destination "id=$udid" \
  -derivedDataPath "$cache/DerivedData-e2e" -resultBundlePath "$results/result.xcresult" \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 600 "${selection[@]}" \
  > "$results/test.log" 2>&1 || status=$?

sed -nE "s/^Test Case '-\[.* (test.*)\]' passed \((.*) seconds\)\.$/通過 \1（\2 秒）/p; s/^Test Case '-\[.* (test.*)\]' failed \((.*) seconds\)\.$/失敗 \1（\2 秒）/p" \
  "$results/test.log" | tee "$results/summary.txt"
echo "テストの時間: ${SECONDS} 秒"
echo "ログ: $results/test.log（失敗した画面は $results/result.xcresult）"
if [[ $status != 0 || ! -s $results/summary.txt ]]; then
  grep -F 'error: ' "$results/test.log" | cut -c 1-300 | head -20 >&2 || true
  fail "通っていないテストがあります。"
fi
echo "すべて通りました。"
