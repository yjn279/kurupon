# くるポン

コインを入れて、回して、開けて、集める。自分でも作って売れる、カプセルトイの iPhone アプリ。
Expo（iPhone）と Supabase でできている。画面は `src/lib` の型つき関数だけでサーバーを呼ぶ。

## 遊び方

カプセルと品は、ボタンを押さずに指で直接さわる。

| したいこと | 操作 |
|---|---|
| カプセルをあける | 合わせ目の上をつまんで左へ、下をつまんで右へなぞる |
| 品を回して見る | 品をなぞる。はじくと、しばらく回る |
| 仕掛けを動かす | 仕掛けに触れる。仕掛けは1品に1〜2か所で、品が出た時に一度だけ小さく動いて場所を知らせる |
| やわらかい品をへこませる | 指を置いたままにする。離すと弾んで戻る |
| 傾けて動かす | 品を手に取る画面で、iPhone を傾ける |

画面の端から右へなぞると、前の画面に戻る。読み上げ（VoiceOver）では「ひねってあける」「回して見る」「さわる」「もうひとつ、さわる」のボタンで同じ操作ができる。「視差効果を減らす」では傾きで動かず、仕掛けの動きは控えめになる。

品は言葉から作る。できた品は「ここを変える」に直し方を書くと、今の姿をもとに直る。どちらも Claude API を使う。送るのは、書いたテーマや言葉、品を入れる機械の名前と、直す時はその品の品名と設計図。機械の名前、品名、設計図は、サーバーがデータベースから読む。見本版は AI が無く、直すと、いちばん大きい色だけが替わる。

機械には、探すためのラベルが自動で付く。ラベルは大分類と小分類の2階層で、機械に付くのは小分類。AI が品ごとに小分類を1つ選び、審査に出す時に、品の小分類の多い順に3つまでが機械に付く。見本版は、機械の名前、品名、作る時の言葉に含まれる言葉で決め、当たる言葉が無ければ付かない。

見える機械が24台より多いと、「まわす」の上にラベルの列が出て、大分類、小分類の順にたどって絞れる。機械が無いラベルは出ない。

## 2つの版

1つのコードから、本番用と見本版を作る。画面は同じ。

| `APP_VARIANT` | 中身 |
|---|---|
| `live` | 本番用。Supabase のサーバーにつながる |
| `demo` | 見本版。サーバー無しで、端末の中だけで動く。Apple でのサインインはすぐ済み、コインを買ってもお金はかからない。iPhone だけ |

どちらを作るかは環境変数 `APP_VARIANT`、アプリの版の番号は `APP_VERSION` で指定する。どちらもいつも必須で、配らないビルドの版は `0.0.0` にする。見本版では、`src/lib` のうちサーバーと端末の機能を呼ぶファイルが、`src/lib/demo` の同じ名前のファイルに差し替わる（`metro.config.js`）。

Node 22.18 以上が要る。はじめに `npm install` を実行する。

## 見本版

Mac と Xcode（iPhone 17 のシミュレーターを含む）、CocoaPods が要る。

「まわす」には40台が並ぶ。運営の5台、その色違いの34台、ほかの人の1台。

サインインすると、シークレットの未開封カプセルが1つ届く。開けると、「こうかん」でシークレット同士の交換を試せる。

「こうかん」の「友だち」には、初めから友だちが1人いて、その棚を見られる。友だちの合言葉は `KAERU234` で、やめた後に入れると、また友だちになる。

### 起動

```sh
APP_VARIANT=demo APP_VERSION=0.0.0 npx expo run:ios
```

### 確かめる

```sh
npm run typecheck
node --test tests/bundle.test.ts   # 2つの版のまとめに、相手の版の処理が入らないこと
e2e/run.sh                         # シミュレーターで全部の流れを操作する
e2e/run.sh test1Roll               # 指定した流れだけ
```

`e2e/run.sh` は、専用のシミュレーター「Kurupon iPhone 17」を（無ければ作って）使い、ビルド、導入、操作の確認まで行う。コミットしていない変更も含める。アプリの中身が変わらなければ、ビルドは飛ばす。画像、流れ全体の動画、ログの場所は、終わりに表示される。どれも次の実行で消えるので、残す物は別の場所へ写す。表示される時間はシミュレーターでの値で、iPhone の値ではない。傾き、音、振動、VoiceOver は、シミュレーターでは確かめられないので実機で確かめる。

### TestFlight へ送る

初めての1回だけ、Apple の側を用意する。

1. [Identifiers](https://developer.apple.com/account/resources/identifiers) に `com.yjn279.kurupon` を「Sign in with Apple」を付けて登録する
2. [App Store Connect](https://appstoreconnect.apple.com/apps) で、そのバンドル ID の App を新しく作る
3. App Store Connect の API キー（`.p8` のファイル）を作る

次の環境変数を設定して、版を `0.<minor>.<patch>` の形で指定して実行する。`0.0.0` は送れない。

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

## 本番用

### 起動

Docker が要る。

```sh
npm run server   # 手元の Supabase を空の状態から起動する（データは毎回消える）
npm run store    # Apple と Claude API の代役（http://127.0.0.1:8787）。起動したままにする
npm run demo     # 手元のサーバーに、確認用の機械1台、審査待ち1つ、交換2件を入れる
```

`npm run demo` は手元のサーバーに確認用のデータを入れる命令で、見本版（`APP_VARIANT=demo`）とは別の物。

`.env.example` を `.env` に写し、`EXPO_PUBLIC_SUPABASE_URL` と `EXPO_PUBLIC_SUPABASE_KEY` に `npx supabase status` の API URL と Publishable key を入れてから、確認用の Web 版を開く。

```sh
npx expo start --web
```

止めるときは `npx supabase stop --no-backup`。

### 確かめる

`npm run server` と `npm run store` を動かした状態で実行する。

```sh
npm run typecheck
npm test   # 本番用と見本版の iPhone 向けのまとめも確かめる
```

画面は、Web 版をスマホの大きさで操作して確かめる。操作できない所か、ブラウザーのエラーが1件でもあれば失敗する。まわす側は、初めて開いて、無料の回、本登録、コインの購入、回す、棚、交換、友だち、通報とブロックの順に進む。作る側は、無料の回、本登録、コインの購入の後、言葉から作る、審査、収益の申請、テーマから作る、規約、退会の順に進む。どちらも途中で通信を落とす。機械が多い時の確認は、機械を3000台足して、一覧を送り、ラベルをたどり、機械へ入って戻る。

```sh
# 初めての1回だけ。操作に使うブラウザーを入れる
npm install --no-save playwright && npx playwright install chromium

npm run server
npm run store          # 起動したままにする
npm run demo
npx expo start --web   # 起動したままにする
npm run walk           # 画像は dist/walk に残る
```

やり直すときは `npm run server` から始める。通しの確認は、まわす側（`play`）、作る側（`make`）、機械が多い時（`many`）の3つに分かれ、`npm run walk -- play` のように1つだけ流せる。何も付けなければ全部を順に流し、立体を CPU で描く環境では50分ほどかかる。画像の置き場所と Web 版の URL は `npm run walk -- all <置き場所> <URL>` で変えられる。

### 確認用の代役

Web 版は iPhone の機能を代役に置き換える。Web 版は公開しない。

- Apple でサインイン：手元のサーバーのメール登録。`localStorage` の `web-apple-id` が同じなら同じ口座、無ければ新しい口座になる。
- コインの購入：代役が署名した取引を `confirm-purchase` に送る。`localStorage` の `web-store` を `cancel` にすると購入をやめた結果、`pending` にすると承認待ちになる。

言葉からの作成では、代役が言葉ごとに題材と色を選んで品を返す。「たこ」「扇風」「ラッコ」「ポスト」を含む言葉は、その題材になる。直す依頼には、今の品名のまま、設計図の最初の色を替えて返す。言葉に次の印を入れると、失敗を試せる。

| 印 | 画面に届くエラー | 作れる回数 |
|---|---|---|
| `[断る]`、`[refusal]` | `words_refused` | 減る |
| `[max_tokens]`、`[context]`、`[schema]`、`[pause]` | `make_unusable` | 減る |
| `[形式]`、`[長い名前]`、`[ラベルなし]`、`[ラベル外]` | `make_unusable` | 減る |
| `[混雑]`、`[切断]` | `make_failed` | 減らない |
| `[無応答]` | `make_failed`（約45秒後） | 減らない |
| `[遅い]` | なし（1.5秒後に答える） | 減る |
| `[一度混雑]` | 同じ言葉の1回目だけ `make_failed` | 減らない（2回目は減る） |

テーマを1つ書いてまとめて作れるのは、言葉から作れる残りが10回（1台分の最大）以上の機械だけで、足りない機械では言葉から1品ずつ作る。テーマから題材を決める時は、代役が指定の数の題材を返す。おまかせの定番は、「7つ道具」のような数があればその数、無ければ6個、シークレットは1個。テーマにも上の印が使え（題材が決まった回は、回数が減らない）、次の印も使える。

| テーマの印 | 画面に届くエラー | 作れる回数 |
|---|---|---|
| `[定番4]`、`[シークレット3]` のような数 | 指定や範囲と合わなければ `make_unusable` | 合わなければ減る |
| `[重なり]`、`[空の題材]`、`[長い題材]` | `make_unusable` | 減る |
| `[一席混雑]` | 2席目の品だけ、1回目が `make_failed` | その回は減らない |

### ビルドと提出

Expo の口座と、Apple Developer Program への加入が要る。ビルドは Expo のサーバー（EAS）で行い、送ったビルドは、処理が終わると TestFlight に出る。

`eas` の命令は手元でも `app.config.ts` を読むので、先に版の種類と番号を指定する。

```sh
export APP_VARIANT=live APP_VERSION=<版>
npm install --global eas-cli
eas login
eas init   # EAS にアプリを登録する
```

`app.config.ts` は自動で書き換わらないので、`eas init` が示すプロジェクトの ID を `extra` に `eas: { projectId: '<ID>' }` として書き足し、コミットする。

次の値を `eas env:set` で1つずつビルドの環境に入れる。`APP_VARIANT` と `APP_ENV=production` は `eas.json` の production が指定する。`APP_ENV=production` では、値が欠けているとビルドが失敗する。

| 名前 | 値 |
|---|---|
| `APP_VERSION` | アプリの版。`0.1.0` の形 |
| `EXPO_PUBLIC_SUPABASE_URL` | Supabase の接続先 |
| `EXPO_PUBLIC_SUPABASE_KEY` | Supabase の Publishable key |
| `EXPO_PUBLIC_OPERATOR_NAME` | 運営者の氏名 |
| `EXPO_PUBLIC_OPERATOR_ADDRESS` | 運営者の住所 |
| `EXPO_PUBLIC_OPERATOR_PHONE` | 運営者の電話番号 |
| `EXPO_PUBLIC_OPERATOR_EMAIL` | 問い合わせ先のメール |
| `EXPO_PUBLIC_TERMS_START` | 利用規約が始まる日。`2027-01-31` の形。日付でなければビルドが失敗する |

値を入れたら、ビルドして App Store Connect へ送る。

```sh
eas env:set --environment production --visibility plaintext --name <名前> --value '<値>'
eas build --platform ios --profile production   # Apple の口座でのサインインを求められる
eas submit --platform ios
```

`eas submit` は、App Store Connect にアプリが無ければ作る。

## Cloudflare のサーバー

`server/` は、Cloudflare Workers と、SQLite を持つ Durable Object 1個で動くサーバー。匿名の開始とトークンの確かめ、Apple でサインイン、匿名の持ち物の引き継ぎ、退会、残高と無料の回数、機械の一覧と中身、回して開ける操作、「ほしい」の印、通報とブロック、コインの購入と返金、機械を作って審査に出す操作、AI の品作り、収益の申請、交換、呼び名と友だち、運営の入口と日ごとの数字を持つ。アプリがつながるのは Supabase のサーバー。

手元では Docker も Cloudflare のサインインも要らない。

```sh
npm run server:cf   # http://127.0.0.1:8788（PORT で変える）と、Apple と Claude API の代役。起動のたびに空の状態から始まる
npm run test:cf     # 試験。ファイルごとに自分のサーバーを起動するので、server:cf は要らない
```

サインインと退会に使う設定は、バンドル ID と Apple の接続先が `server/wrangler.json`、秘密の値が `APPLE_TEAM_ID`、`APPLE_KEY_ID`、`APPLE_PRIVATE_KEY`（`npx wrangler secret put <名前> --config server/wrangler.json` で入れる）。

購入の取引と通知は、`server/wrangler.json` の `APPLE_ROOT_CERTS`（信頼するルート。Apple Root CA - G3 の DER を base64 にした公開の値）につながる署名だけを受け付ける。アプリは `POST /purchases/confirm` に `{ transaction }` を送り、App Store の通知（本番と Sandbox）の送り先は `/apple/notifications`。検証できない物は 400、ほかの失敗は 500 で、Apple は 500 の通知を送り直す。

AI の品作りは `POST /make/item` と `POST /make/plan`。鍵は秘密の値 `ANTHROPIC_API_KEY`（同じく `wrangler secret put` で入れる）、送り先は `server/wrangler.json` の `ANTHROPIC_BASE_URL`。AI の答えが返らなかった回（残高切れ、混雑、打ち切りなど）は回数を減らさず、原因を `AI の答えが返らなかった` で始まる記録に残す。

運営の入口は `GET /ops/pending`（審査待ちの機械と品を返す）だけで、秘密の値 `OPERATOR_KEY` を `Authorization: Bearer <鍵>` で受ける（「運営の手順」の「審査」）。鍵が無いか違えば 401、サーバーに鍵が設定されていなければ 500。ほかの運営の操作は Data Studio の SQL で行う。

### 費用

開発と TestFlight は無料の枠で動かし、App Store の審査に出す前に有料（月5ドル）にする。無料の枠を超えると、請求ではなく停止になる。最初に当たる上限は、読んだ行の1日500万。

サーバーは呼び出しごとに、読んだ行と書いた行の数を記録する。並んでいる機械が3000台の時に読む行は次のとおり（`tests/cf/thousands.test.ts`）。

| 呼び出し | 読んだ行 |
|---|---|
| 一覧の最初のページ（ラベルで絞っても同じ） | 約32,000 |
| 一覧の続きのページ | 約110（ラベルで絞ると約180） |
| 手元の機械（うち運営の機械が2005台） | 約4,300 |

一覧の最初のページは、台数とラベルを数えるので、1台あたり約11行を読む。無料の枠で開けるのは、1日におよそ、100台なら4,500回、1,000台なら450回、3000台なら150回。

手元の機械は、運営の機械のうち新しい1台を探すのに、運営の機械の全部を読む。

## GitHub Actions

Pull Request と main への push ごとに、秘密の値を使わずに次の3つが流れる。

| 仕事 | 中身 |
|---|---|
| `test` | 型の確認と、手元の Supabase と代役を起動しての `npm test`（2つの版のまとめを含む） |
| `test-cf` | Cloudflare のサーバーの試験（`npm run test:cf`） |
| `walk` | 手元のサーバーに確認用のデータを入れ、Web 版の画面の通しの確認（`npm run walk`）。`play`、`make`、`many` を別々の実行機で同時に流す。失敗すると画像とログが残る |

## 本番の設定

### Edge Function

`supabase secrets set --env-file <ファイル>` で入れる。ファイルは git に入れない。

| 名前 | 値 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API の鍵。`ANTHROPIC_BASE_URL` は設定しない |
| `APPLE_ROOT_CERTS` | Apple のルート証明書（Apple Root CA - G3）の DER を base64 にした値。複数はカンマ区切り |
| `APPLE_BUNDLE_ID` | `com.yjn279.kurupon` |
| `APPLE_TEAM_ID` | Apple Developer の Team ID |
| `APPLE_KEY_ID` | Sign in with Apple の鍵の ID |
| `APPLE_PRIVATE_KEY` | その鍵の `.p8` の中身。1行にして、改行を `\n`、全体を `"` で囲む |
| `APPLE_ID_URL` | `https://appleid.apple.com` |

### Supabase

```sh
npx supabase login
npx supabase link --project-ref <プロジェクトの ID>
npx supabase db push
npx supabase functions deploy
```

認証の設定（管理画面）：

- 匿名のサインインと、手動の口座の結びつけ（manual linking）を有効にする。
- Apple を有効にし、Client ID に `com.yjn279.kurupon` を入れる。
- 本登録は Apple だけにする。Email を無効にし、Confirm Email は有効のままにして、独自の SMTP は設定しない。Email を無効にしても、匿名の利用者はメールを後から付けられる。Confirm Email が有効なら確認のメールが要り、標準の送信は組織の人の宛先にしか届かない。
- 匿名のサインインの上限（同じ回線から1時間30人）を引き上げる。携帯の回線は多くの人で共有される。

設定の後に、匿名の利用者が公開の鍵でメールと合言葉を付ける呼び出しが失敗することを確かめる。2つ目がエラーになればよい。成功して `"is_anonymous": false` が返ったら、設定が違う。

```sh
URL=https://<プロジェクトの ID>.supabase.co
KEY=<Publishable key>
TOKEN=$(curl -s "$URL/auth/v1/signup" -H "apikey: $KEY" -H 'Content-Type: application/json' -d '{}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).access_token')
curl -s -X PUT "$URL/auth/v1/user" -H "apikey: $KEY" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"email":"<組織に入っていないメールアドレス>","password":"check-password-1234"}'
```

### App Store Connect と Claude Console

- 消耗型の商品を2つ登録する：`com.yjn279.kurupon.coin1`（100円）、`com.yjn279.kurupon.coin10`（1,000円）。
- App Store Server Notifications（バージョン2）の送り先に、本番と Sandbox の両方で `https://<プロジェクトの ID>.supabase.co/functions/v1/apple-notifications` を登録する。
- Claude Console で、月の費用の上限を決める。AI が答えなかった作成は回数に数えないので、費用はこの上限で止める。

### 審査に出す

App Store Connect で次を入れ、ビルドを選んで審査に出す。

- App 情報の「プライバシーポリシーURL」：アプリの「プライバシー」の文章（`src/ui/legal.ts`）を載せた、だれでも開ける Web ページ。「App のプライバシー」の質問にも、この文章に合わせて答える。
- 版の「サポートURL」：運営者の住所、メール、電話番号を載せた Web ページ。
- スクリーンショットなど、ほかの必須の欄。
- 契約：有料 App 契約（Paid Apps Agreement）に Account Holder が同意する。同意しないと、アプリ内課金を提供できない。
- 最初のアプリ内課金は、アプリの版と同じ提出に、2つの商品を加える。
- App Review に関する情報：連絡先と、次のメモ。確認用の口座は渡せない（サインインは Apple だけ）。

  > 登録なしで無料で回せます。初めて回した日は10回、2日目と3日目は1日5回、4日目から7日目は1日3回、8日目からは1日1回で、回した日が7日たまるごとに、その日は1回ふえます。「つくる」と「コインの購入」は、Apple でサインインすると試せます。セットを作り始めるには、1台ごとにコイン3枚（300円）が要るので、先に購入してください。定番を4種以上作ると審査に出せ、運営が承認すると並びます。購入は Sandbox の扱いで、請求されません。

審査の人が「つくる」と「買う」を試せるように、提出の前に、上の設定（Supabase、Edge Function、商品、Claude Console）を本番で済ませ、TestFlight のビルドでサインイン、作成、購入を一度通しておく。審査の間も、審査待ちのセットを「審査」の手順で確かめる。

## 運営の手順

専用の管理画面は無い。Cloudflare の管理画面の [Durable Objects](https://dash.cloudflare.com/?to=/:account/workers/durable-objects) でこのサーバーの名前空間を選び、「Data Studio」を開いて、Object の名前に `main` を入れて SQL を流す。流した SQL は本番の表をそのまま書き換え、サーバーの決まりを通らない。

- 1文ずつ流す。`<…>` は値に置き換える。
- 書く文の前には、対象を見る文がある。先に流して、対象が合っていることを確かめる。書く文は書いた行を返すので、行が返らなければ何も変わっていない。
- 日時は UTC で保存している。

### 審査

審査待ちの全品（シークレットを含む）を、アプリと同じ見た目で前と後ろから見る。`.env` の `EXPO_PUBLIC_SERVER_URL` に見たいサーバーの番地、`OPERATOR_KEY` に運営の鍵を入れて、手元で起動する。

```sh
npm run review   # http://127.0.0.1:8790
```

運営の鍵は審査待ちを読むための物。初めての1回だけ、次のように作り、画面に出さずに `.env` とサーバーの両方へ入れる。`EXPO_PUBLIC_` の付く名前では置かない（アプリに入ってしまう）。

```sh
key=$(openssl rand -hex 32)
printf '\nOPERATOR_KEY=%s\n' "$key" >> .env
printf %s "$key" | npx wrangler secret put OPERATOR_KEY --config server/wrangler.json
unset key
```

手元のサーバー（`npm run server:cf`）の番地は `http://127.0.0.1:8788`、鍵は `test-operator-key`。

見るのは、すでにあるキャラクターや商品に似ていないか、だれかを傷つけないか、個人の情報が無いか。ページに出るラベルが中身に合わなければ、「ラベル」の手順で直す。1台ずつ、ページに出ている機械の番号で、まず対象を見る。

```sql
select id, name, status, note, make_limit from sets where id = '<機械の番号>';
```

次のどれかを行う。戻す理由は、作った人の画面にそのまま出る。

承認して並べる。

```sql
update sets set status = 'live' where id = '<機械の番号>' and status = 'pending'
returning id, name, status;
```

理由を書いて戻す（作った人が直して送り直せる）。直せるように、作れる回数を5ふやす。

```sql
update sets set status = 'returned', note = '<理由>', make_limit = make_limit + 5
where id = '<機械の番号>' and status = 'pending'
returning id, name, status, make_limit;
```

並んだ機械を下げる（回せず、交換できず、友だちの棚に出ない。持っている人の棚には残る）。

```sql
update sets set status = 'closed' where id = '<機械の番号>' and status = 'live'
returning id, name, status;
```

### ラベル

付け外しは、承認の前でも、並んだ後でもできる。ラベルの数え直しは審査に出す時だけなので、戻して出し直された機械は付き直す。

ラベルの一覧と、付いている機械の数。`parent` が空の行は大分類。

```sql
select l.id, p.name as parent, l.name, count(x.set_id) as machines
from labels l
left join labels p on p.id = l.parent_id
left join set_labels x on x.label_id = l.id
group by l.id, p.id
order by coalesce(p.position, l.position), coalesce(p.id, l.id), p.id is not null, l.position, l.id;
```

機械ごとの付き方と、審査待ちか並んでいるのにラベルが無い機械。

```sql
select s.id, s.name, s.status, group_concat(l.name, '、' order by l.id) as labels
from sets s join set_labels x on x.set_id = s.id join labels l on l.id = x.label_id
group by s.id
order by s.created_at desc;
```

```sql
select s.id, s.name, s.status from sets s
where s.status in ('pending', 'live') and not exists (select 1 from set_labels x where x.set_id = s.id)
order by s.created_at desc;
```

機械に付ける、外す。付けるのは小分類だけ。

```sql
insert into set_labels (set_id, label_id) values ('<機械の番号>', <小分類の番号>)
returning set_id, label_id;
```

```sql
delete from set_labels where set_id = '<機械の番号>' and label_id = <小分類の番号>
returning set_id, label_id;
```

小分類を足す、名前を変える。名前は20字以内で、ほかのラベルと重ねない。足した小分類は、次に作る品から AI が選ぶ。

```sql
insert into labels (parent_id, name, position)
select <大分類の番号>, '<名前>', coalesce(max(position), 0) + 1 from labels where parent_id = <大分類の番号>
returning id, parent_id, name;
```

```sql
update labels set name = '<名前>' where id = <ラベルの番号>
returning id, name;
```

### 通報

```sql
select s.id, s.name, s.status, count(*) as reports, max(r.created_at) as latest
from reports r join sets s on s.id = r.set_id
group by s.id
order by latest desc;
```

### 振り込み

まだ振り込んでいない申請を読む。

```sql
select id, user_id, yen, email, created_at from payouts where paid_at is null order by created_at;
```

振り込みの前に、返金された購入を持つ人が、申請者の機械を回していないかを確かめる。返金されても作った人の収益は残る。申請した人、回した人、買った人の番号は、退会しても残る。

```sql
select c.pulled_by as buyer, count(*) as rolls, sum(c.creator_yen) as yen
from capsules c
join items i on i.id = c.item_id
join sets s on s.id = i.set_id
where s.creator_id = '<申請者の user_id>' and c.creator_yen > 0
  and exists (select 1 from purchases p where p.user_id = c.pulled_by and p.refunded_at is not null)
group by c.pulled_by;
```

振り込みは手で行う。振り込んだら、対象を見てから印を付ける。

```sql
select id, yen, email, created_at, paid_at from payouts where id = '<申請の番号>';
```

```sql
update payouts set paid_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = '<申請の番号>' and paid_at is null
returning id, yen, paid_at;
```

振り込み後、法令で定められた保存期間が過ぎたら、手元の口座の情報を消し、対象を見てから、申請の記録のメールアドレスを消す。

```sql
select id, yen, paid_at from payouts where id = '<申請の番号>';
```

```sql
update payouts set email = null where id = '<申請の番号>' and paid_at is not null
returning id, yen, paid_at;
```

申請の記録の行は消さない。未申請の額は、収益の合計から申請の記録の額を引いて出すので、行を消すと、振り込んだ分をもう一度申請できる。

### コインを渡す

運営が渡したコインは残高に足す。購入の記録には入らない。受けた利用者は、その後も作り手の収益を生まず、日ごとの数字の回転と未使用コインに数えない（自分で買った分も同じ）。取り消す手順は無い。

渡せるのは本登録の利用者だけ。匿名に渡した分はサインインの引き継ぎで移らないので、表が断る。相手にアプリで Apple でサインインしてもらい、「こうかん」の「友だち」に出る呼び名（例 `ねぼすけラッコ 30`）を聞く。呼び名から利用者を探す。1行だけが返る。

```sql
select p.user_id, u.apple_sub is not null as registered, u.created_at
from profiles p join users u on u.id = p.user_id
where json_extract('["ねぼすけ","のんびり","くいしんぼ","はりきり","ふんわり","まんまる","ぴかぴか","ころころ","うっかり","にこにこ","すやすや","わくわく","てくてく","もぐもぐ","しっかり","のびのび","ほかほか","そよそよ","きらきら","ゆらゆら","ぽかぽか","はらぺこ","ごきげん","ひなたの"]', '$[' || p.word1 || ']')
  || json_extract('["ラッコ","カエル","タコ","ペンギン","ハリネズミ","フクロウ","アザラシ","リス","カメ","クジラ","ヤギ","モグラ","プリン","だんご","おにぎり","どんぐり","ポスト","ふうせん","こけし","だるま","ヨーヨー","やかん","じょうろ","こま"]', '$[' || p.word2 || ']')
  || ' ' || p.number = '<呼び名>';
```

すでに渡していないかを見る。流し直すと、その分だけ増える。

```sql
select id, coins, reason, created_at from grants where user_id = '<利用者の番号>' order by id;
```

渡す。

```sql
insert into grants (user_id, coins, reason) values ('<利用者の番号>', <枚数>, '<理由>')
returning id, user_id, coins, reason, created_at;
```

### 数字

直近の30日。読む行が多く、180日分の記録があって利用者1,000人が18,000回回した状態で約82万行、全部の日を読むと約420万行になる（無料の枠は1日500万行）。

```sql
select * from daily_numbers where day > date('now', '+9 hours', '-30 days') order by day desc;
```

| 列 | 数える物 |
|---|---|
| `day` | 日本の日付 |
| `rollers` | 回した人 |
| `returned` | その日に回し、翌日も回した人 |
| `payers`、`paid_rolls` | コインで回した人と回数 |
| `sets_created` | その日に作り始め、審査に出したことのあるセット |
| `trades_completed` | 成立した交換 |
| `unused_coins` | その日の終わりの未使用コイン（退会した人の分は含めない） |

`rollers`、`returned`、`payers`、`paid_rolls`、`unused_coins` は、Sandbox の購入者と、コインを渡した利用者を数えない。

