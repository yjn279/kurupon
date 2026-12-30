# くるポン 見本版

機械を回してカプセルを開け、小さな立体の品を集める iPhone アプリの見本。サーバーは無く、中身は端末の中だけで動く。Apple でのサインインはすぐ済み、コインを買ってもお金はかからない。

## 必要な物

- Mac と Xcode（iPhone 17 のシミュレーターを含む）
- Node 22.18 以上と CocoaPods

## シミュレーターで確認する

```sh
e2e/run.sh              # 全部の流れ
e2e/run.sh test1Roll    # 指定した流れだけ
```

専用のシミュレーター「Kurupon iPhone 17」を（無ければ作って）使い、ビルド、導入、操作の確認まで行う。コミットしていない変更も含める。アプリの中身が変わらなければ、ビルドは飛ばす。画像（`shots/`）、時間（`timings.tsv`）、ログ（`test.log`）は `~/Library/Caches/kurupon-e2e/results` に残る。時間はシミュレーターでの値で、iPhone の値ではない。

## TestFlight へ送る

初めての1回だけ、Apple の側を用意する。

1. [Identifiers](https://developer.apple.com/account/resources/identifiers) に `com.yjn279.kurupon` を「Sign in with Apple」を付けて登録する
2. [App Store Connect](https://appstoreconnect.apple.com/apps) で、そのバンドル ID の App を新しく作る
3. App Store Connect の API キー（`.p8` のファイル）を作る

次の環境変数を設定して、版を指定して実行する。

| 名前 | 中身 |
|---|---|
| `ASC_KEY_ID` | API キーの ID |
| `ASC_ISSUER_ID` | API キーの Issuer ID |
| `ASC_KEY_PATH` | `.p8` のファイルの場所 |
| `EXPO_APPLE_TEAM_ID` | 開発チームの ID |

```sh
scripts/release.sh 0.1.0
```

送るのは、いまの HEAD のコミット済みの中身。ビルド番号は自動で次の番号になり、App Store Connect の処理が終わるまで待つ。
