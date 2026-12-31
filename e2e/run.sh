#!/bin/bash
# いまの作業ツリーの見本版を専用のシミュレータに入れ、主な流れを操作して、画像と動画と時間を残す。
# 使い方: e2e/run.sh [test1Roll test3Coins …]（指定しなければ全部）
set -euo pipefail
export LANG=en_US.UTF-8 CI=1
unset APP_ENV
# 配らないビルドなので、版は 0.0.0
export APP_VARIANT=demo APP_VERSION=0.0.0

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
mkdir -p "$results/shots"
selection=(-parallel-testing-enabled NO)
for name in "$@"; do
  grep -qF "func $name()" e2e/KuruponUITests/KuruponUITests.swift || fail "テスト $name はありません。"
  selection+=("-only-testing:KuruponUITests/KuruponUITests/$name")
done

udid=$(xcrun simctl list devices available | sed -nE "s/^ *$simulator \(([0-9A-F-]{36})\) .*/\1/p" | head -1)
if [[ -z $udid ]]; then
  echo "シミュレータ「${simulator}」を作ります。"
  udid=$(xcrun simctl create "$simulator" "iPhone 17")
fi

# アプリの中身になるファイル（コミットしていない変更を含む）の写しと、その内容のハッシュ。ビルドの設定を持つこのファイルも含める。
cp "$(git rev-parse --git-path index)" "$cache/index"
tree=$(
  export GIT_INDEX_FILE=$cache/index
  git add -A && git rm -rq --cached --ignore-unmatch -- e2e '*.md' ':!e2e/run.sh' && git write-tree
)
app=$cache/DerivedData/Build/Products/Release-iphonesimulator

if [[ $(cat "$cache/built" 2> /dev/null) != "$tree" ]]; then
  echo "アプリをビルドします。ログ: $cache/build.log"
  rm -rf "$cache/built" "$app"
  mkdir -p "$cache/src"
  find "$cache/src" -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} +
  git archive "$tree" | tar -x -C "$cache/src"
  # 手元だけで通る署名（-）を付ける。
  (
    cd "$cache/src" &&
      npm ci &&
      npx expo prebuild --platform ios --clean &&
      name=$(basename ios/*.xcodeproj .xcodeproj) &&
      xcodebuild build -workspace "ios/$name.xcworkspace" -scheme "$name" -configuration Release \
        -destination "id=$udid" -derivedDataPath "$cache/DerivedData" ONLY_ACTIVE_ARCH=YES CODE_SIGN_IDENTITY=-
  ) > "$cache/build.log" 2>&1 || fail "ビルドに失敗しました。ログ: $cache/build.log"
  echo "$tree" > "$cache/built"
  echo "ビルドしました（${SECONDS} 秒）。"
fi

xcrun simctl bootstatus "$udid" -b > /dev/null
xcrun simctl ui "$udid" appearance light
xcrun simctl ui "$udid" content_size large
xcrun simctl install "$udid" "$app"/*.app
# 前の実行で入れたテストの本体が残っていると、テストを書き換えたあとの 1 回目に、書き換える前のものが動く。
xcrun simctl uninstall "$udid" com.yjn279.kurupon.uitests.xctrunner
data=$(xcrun simctl get_app_container "$udid" com.yjn279.kurupon data)

# xcodebuild は project の中に控えを書くので、写しで流す。中身が変わったファイルだけを今の時刻で写し、テストのビルドに変更を気づかせる。
rsync -rc --delete e2e/ "$cache/e2e/"

# 流れ全体の動画を撮る。止める合図で書き出すので、途中で終わる時も合図を送る。
xcrun simctl io "$udid" recordVideo --codec h264 --force "$results/flow.mov" > "$results/record.log" 2>&1 &
recorder=$!
trap 'kill -INT "$recorder" 2> /dev/null || true' EXIT

SECONDS=0
status=0
TEST_RUNNER_APP_DATA=$data TEST_RUNNER_SHOTS=$results/shots \
  xcodebuild test -project "$cache/e2e/KuruponUITests.xcodeproj" -scheme KuruponUITests -destination "id=$udid" \
  -derivedDataPath "$cache/DerivedData-e2e" -resultBundlePath "$results/result.xcresult" \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 180 "${selection[@]}" \
  > "$results/test.log" 2>&1 || status=$?
kill -INT "$recorder"
wait "$recorder"
trap - EXIT

sed -nE "s/^Test Case '-\[.* (test.*)\]' passed \((.*) seconds\)\.$/通過 \1（\2 秒）/p; s/^Test Case '-\[.* (test.*)\]' failed \((.*) seconds\)\.$/失敗 \1（\2 秒）/p" \
  "$results/test.log" | tee "$results/summary.txt"
if [[ -f $results/timings.tsv ]]; then
  echo "--- 押してから次の表示までの時間（Mac のシミュレータでの値）と、押した回数"
  cat "$results/timings.tsv"
fi
echo "テストの時間: ${SECONDS} 秒"
echo "画像: $results/shots"
echo "動画: $results/flow.mov"
echo "ログ: $results/test.log"
if [[ $status != 0 || ! -s $results/summary.txt ]]; then
  grep -F 'error: ' "$results/test.log" | cut -c 1-300 | head -20 >&2 || true
  fail "通っていないテストがあります。"
fi
echo "すべて通りました。"
