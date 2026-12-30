#!/bin/bash
# シミュレータに入っている見本版を、データを消した状態から操作して、画像と時間を残す。アプリはビルドしない。
# 使い方: e2e/run.sh <シミュレータの udid> <結果の置き場所> [test1Roll test3Coins …]
set -euo pipefail
export LANG=en_US.UTF-8 CI=1

fail() {
  echo "$1" >&2
  exit 1
}

[[ $# -ge 2 ]] || fail "使い方: e2e/run.sh <udid> <結果の置き場所> [テスト名…]"
udid=$1
mkdir -p "$2"
results=$(cd "$2" && pwd)
shift 2
cd "$(dirname "$0")/.."

selection=(-parallel-testing-enabled NO)
for name in "$@"; do
  grep -qF "func $name()" e2e/KuruponUITests/KuruponUITests.swift || fail "テスト $name はありません。"
  selection+=("-only-testing:KuruponUITests/KuruponUITests/$name")
done

rm -rf "$results/shots" "$results/result.xcresult" "$results/e2e"
rm -f "$results/timings.tsv" "$results/summary.txt" "$results/test.log"
mkdir -p "$results/shots"
# xcodebuild は project の中に控えを書くので、写しで流す。
cp -R e2e "$results/e2e"

xcrun simctl bootstatus "$udid" -b > /dev/null
xcrun simctl ui "$udid" appearance light
xcrun simctl ui "$udid" content_size large
data=$(xcrun simctl get_app_container "$udid" com.yjn279.kurupon data) ||
  fail "このシミュレータに com.yjn279.kurupon が入っていません。"
# 前の実行で入れたテストの本体が残っていると、書き換える前のテストが動くことがある。
xcrun simctl uninstall "$udid" com.yjn279.kurupon.uitests.xctrunner 2> /dev/null || true

SECONDS=0
status=0
TEST_RUNNER_APP_DATA=$data TEST_RUNNER_SHOTS=$results/shots \
  xcodebuild test -project "$results/e2e/KuruponUITests.xcodeproj" -scheme KuruponUITests -destination "id=$udid" \
  -derivedDataPath "$results/DerivedData" -resultBundlePath "$results/result.xcresult" \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 180 "${selection[@]}" \
  > "$results/test.log" 2>&1 || status=$?

sed -nE "s/^Test Case '-\[.* (test.*)\]' passed \((.*) seconds\)\.$/通過 \1（\2 秒）/p; s/^Test Case '-\[.* (test.*)\]' failed \((.*) seconds\)\.$/失敗 \1（\2 秒）/p" \
  "$results/test.log" | tee "$results/summary.txt"
if [[ -f $results/timings.tsv ]]; then
  echo "--- 押してから次の表示まで（Mac のシミュレータでの値）"
  cat "$results/timings.tsv"
fi
echo "テストの時間: ${SECONDS} 秒"
echo "画像: $results/shots"
echo "ログ: $results/test.log"
if [[ $status != 0 || ! -s $results/summary.txt ]]; then
  grep -E 'error: ' "$results/test.log" | cut -c 1-300 | head -20 >&2 || true
  fail "通っていないテストがあります。"
fi
echo "すべて通りました。"
