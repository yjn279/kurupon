# くるポン

コインを入れて、回して、開けて、集める。自分でも作って売れる、カプセルトイの iPhone アプリ。
Expo（iPhone）と Cloudflare Workers でできている。画面は `src/lib` の型つき関数だけでサーバーを呼ぶ。

## 遊び方

硬貨、取っ手、カプセル、品は、ボタンを押さずに指で直接さわる。

| したいこと | 操作 |
|---|---|
| 硬貨を入れる | 硬貨を投入口へ運ぶ。タップでも入る。有料の硬貨は、1回目のタップで手本が動き、3秒以内の2回目のタップで入る |
| まわす | 取っ手を回す。タップでも回る |
| カプセルを取り出す | 受け口のカプセルをタップする |
| カプセルをあける | 合わせ目の上をつまんで左へ、下をつまんで右へなぞる。タップでもあく |
| 品を回して見る | 品をなぞる。はじくと、しばらく回る |
| 仕掛けを動かす | 仕掛けに触れる。仕掛けは1品に1〜2か所で、品が出た時に一度だけ小さく動いて場所を知らせる |
| やわらかい品をへこませる | 指を置いたままにする。離すと弾んで戻る |
| 傾けて動かす | 品を手に取る画面で、iPhone を傾ける。揺れる仕掛けは、iPhone を振っても揺れる |
| 出た品をしまう | 下の「下へ引いて、たなへ」を下へ引く |
| もう一度まわす | 下の硬貨をタップするか、上へはじく。機械の画面に戻る |

画面の端から右へなぞると、前の画面に戻る。「視差効果を減らす」では傾きや振りで動かず、仕掛けの動きは控えめになる。

品は言葉から作る。できた品は、その言葉をタップして直し方を書くと、今の姿をもとに直る。品を作る時と直す時は、写真の一覧から写真を1枚添えられる。どれも Claude API を使う。送るのは、書いたテーマや言葉、品を入れる機械の名前、直す時はその品の品名と設計図、添えた写真。機械の名前、品名、設計図は、サーバーがデータベースから読む。写真はアプリが長辺1024px以下の JPEG に直し（撮影場所などの情報は残らない）、品ができるか頼みをやめるまで端末に持つ。

機械には、探すためのラベルが自動で付く。ラベルは大分類と小分類の2階層で、機械に付くのは小分類。AI が品ごとに小分類を1つ選び、審査に出す時に、品の小分類の多い順に3つまでが機械に付く。

見える機械が24台より多いと、「まわす」の上にラベルの列が出て、大分類、小分類の順にたどって絞れる。機械が無いラベルは出ない。

## 手元で動かす

Node 22.18 以上が要る。はじめに `npm install` を実行する。Docker も Cloudflare のサインインも要らない。

アプリの版の番号は環境変数 `APP_VERSION`、サーバーの接続先は `EXPO_PUBLIC_SERVER_URL` で指定する。どちらも必須で、配らないビルドの版は `0.0.0` にする。

```sh
npm run server   # 手元のサーバー（http://127.0.0.1:8788。PORT で変える）と、Apple と Claude API の代役。起動のたびに空の状態から始まる
```

`.env.example` を `.env` に写し、`EXPO_PUBLIC_SERVER_URL` に `http://127.0.0.1:8788` を入れてから、確認用の Web 版を開く。

```sh
npx expo start --web
```

ほかの番地でサーバーを起動した時は、`npm run walk` にも、同じ番地を `EXPO_PUBLIC_SERVER_URL` で渡す。

### 確かめる

```sh
npm run typecheck
npm test   # 試験。ファイルごとに自分のサーバーを起動するので、npm run server は要らない。iPhone 向けのまとめも確かめる
```

画面は、Web 版をスマホの大きさで操作して確かめる（`tests/walk.cjs`）。利用者1人が、一覧を開き、機械を開き、指で回して開け、棚の品を回し、コインを買って回し、交換し、写真を添えて言葉から品を作り、審査に出して並べ、退会する。コイン、品、残りの回数は、手元のサーバーのデータで確かめる。支払いと回転は返事を落とし、指で回す途中では描画を止める。操作できない所か、ブラウザーのエラーが1件でもあれば失敗する。

```sh
# 初めての1回だけ。操作に使うブラウザーを入れる
npm install --no-save playwright && npx playwright install chromium

npm run server         # 起動したままにする
npx expo start --web   # 起動したままにする
npm run walk           # 画像は dist/walk に残る
```

Mac では GPU で描き、1分ほどで終わる。`npm run walk -- ci` は、描画装置の無い実行機向けの短い手順で、指でなぞる代わりに硬貨、取っ手、受け口、カプセルをタップして1回まわし、コインを買って回すまでを確かめる。画像の置き場所と Web 版の URL は `npm run walk -- all <置き場所> <URL>` で変えられる。画面の通しの確認が全部の手順を流すのは手元だけなので、main に入れる前に流す。

### 確認用の代役

Web 版は iPhone の機能を代役に置き換える。Web 版は公開しない。iPhone 向けのビルドも、`APP_STANDIN=1` を付けると端末の機能だけが代役になる。`APP_ENV=production` と一緒には使えない。

- Apple でサインイン：代役が署名した identity token を使う。`localStorage` の `web-apple-id` が同じなら同じ口座、無ければ新しい口座になる。
- コインの購入：代役が署名した取引をサーバーの `/purchases/confirm` に送る。`localStorage` の `web-store` を `cancel` にすると購入をやめた結果、`pending` にすると承認待ちになる。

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

### シミュレーターで確かめる

iPhone でしか分からない4つの流れを、シミュレーターで確かめる。

| 名前 | 確かめること |
|---|---|
| `test1Launch` | 消した状態で起動し、一覧の絵がそろう |
| `test2Touch` | 指で硬貨を入れ、取っ手をまわし、受け口のカプセルをひねって品を回す。次の硬貨を上へはじいて機械へ戻り、もう1回まわして、下へ引いて「たな」へ入る。持っている品の画面は、端からなぞって戻る |
| `test3Keep` | サインインして1回回し、アプリを終了して起動し直すと、同じ利用者と品がある |
| `test4Return` | 機械の画面でホームに出て戻っても、絵と操作の段階が残り、回せる |

Mac と Xcode（iPhone 17 のシミュレーターを含む）、CocoaPods が要る。はじめに `npm install` を実行する。

```sh
e2e/run.sh              # 4つ全部
e2e/run.sh test2Touch   # 指定した流れだけ
```

`e2e/run.sh` は、専用のシミュレーター「Kurupon iPhone 17」を（無ければ作って）使う。手元のサーバーを8790番台の空いている番地で起動し、そこにつながるアプリ（端末の機能は代役）を作って入れ、確かめ終わると起動した物を止める。コミットしていない変更も含める。アプリの中身も番地も変わらなければ、ビルドは飛ばす。ログと結果（`result.xcresult`。通った画面と失敗した画面の写しが入る）の場所は、終わりに表示される。どれも次の実行で消える。傾き、音、振動は、シミュレーターでは確かめられないので実機で確かめる。

## コマンドから作る

自分の機械を、アプリの「つくる」と同じように、コマンドで作って審査に出せる。コイン、言葉から作れる回数、審査はアプリと同じで、Apple でサインインした利用者が使える。

`.env` の `EXPO_PUBLIC_SERVER_URL` にサーバーの番地を入れ、鍵を作る。1つ目の命令は、初めての1回だけ実行して、鍵を `.env` に足す。2つ目は鍵の SHA-256 を出すので、「運営の手順」の「コマンドの鍵」で利用者に足す。

```sh
printf '\nMACHINE_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
sed -n 's/^MACHINE_KEY=//p' .env | tail -n 1 | tr -d '\n' | shasum -a 256 | cut -c1-64
```

使える命令は、順に、自分の機械と品の一覧、テーマから1台、品を足す、直す、はずす、審査に出す。`create` は `--standard 5〜8` と `--secrets 0〜2` で個数を指定でき、`add` は `--secret` でシークレットになる。

```sh
npm run machine -- list
npm run machine -- create "お風呂セット"
npm run machine -- add <機械の番号> "正座するタコ"
npm run machine -- edit <品の番号> "ふたが開くようにする"
npm run machine -- remove <品の番号>
npm run machine -- submit <機械の番号>
```

`add` と `edit` は、`--photo <ファイル>` で写真を1枚添えられる。写真は形と色の手がかりで、言葉は写真があっても要る。サーバーは写真を AI に送るだけで、保存も記録もしない。使えるのは750,000バイトまでの JPEG。大きい写真やほかの形式は、macOS の `sips` で長辺1024px の JPEG にする。撮影場所などの写真の情報は、ファイルに残っていれば一緒に送られる。

```sh
sips -s format jpeg -Z 1024 <元の写真> --out photo.jpg
npm run machine -- add <機械の番号> "正座するタコ" --photo photo.jpg
```

名前と色と形はアプリで直す。失敗は `失敗 <エラー名>` と出て、0以外で終わる。

`create` が機械の番号を出した後に失敗したら、`list` で確かめる。その番号の機械があれば、指定を直して、同じ番号で続ける。無ければ、番号なしで作り直す。

```sh
npm run machine -- create "お風呂セット" --machine <機械の番号>
```

続きでは、機械と済んだ品は作り直さず、機械のコインは二度使わない。`make_running` はサーバーが作っている途中なので、1分後に続ける。`words_refused` か `make_unusable` の品は、続けても同じ失敗になるので、`add` で別の言葉にする。`remove` ではずした品の席は、`invalid_set` と出る。

`add` と `edit` が `失敗 network` の時は、`list` で確かめてから流し直す。

## TestFlight へ送る

初めての1回だけ、Apple の側を用意する。

1. [Identifiers](https://developer.apple.com/account/resources/identifiers) に `com.yjn279.kurupon` を「Sign in with Apple」を付けて登録する
2. [App Store Connect](https://appstoreconnect.apple.com/apps) で、そのバンドル ID の App を新しく作る
3. App Store Connect の API キー（`.p8` のファイル）を作る

`.env.example` を `.env` に写し、次の本番の値を入れる。

| `.env` の名前 | 値 |
|---|---|
| `EXPO_PUBLIC_SERVER_URL` | サーバーの接続先。本番は `https://kurupon.yjn279.workers.dev`（末尾の `/` なし） |
| `EXPO_PUBLIC_OPERATOR_NAME` | 運営者の氏名 |
| `EXPO_PUBLIC_OPERATOR_ADDRESS` | 運営者の住所 |
| `EXPO_PUBLIC_OPERATOR_PHONE` | 運営者の電話番号 |
| `EXPO_PUBLIC_OPERATOR_EMAIL` | 問い合わせ先のメール |
| `EXPO_PUBLIC_TERMS_START` | 利用規約が始まる日。`2027-01-31` の形 |

次の環境変数も設定する。

| 環境変数 | 中身 |
|---|---|
| `ASC_KEY_ID` | API キーの ID |
| `ASC_ISSUER_ID` | API キーの Issuer ID |
| `ASC_KEY_PATH` | `.p8` のファイルの場所 |
| `EXPO_APPLE_TEAM_ID` | 開発チームの ID |

版を `0.<minor>.<patch>` の形で指定して実行する。`0.0.0` は送れない。

```sh
scripts/release.sh 0.9.0
```

送るのは本番用のアプリで、中身はいまの HEAD のコミット済みの物。本番の値が欠けるか形が違うと、ビルドの前に失敗する。ビルド番号は自動で次の番号になり、App Store Connect の処理が終わるまで待つ。

## Cloudflare のサーバー

`server/` は、Cloudflare Workers と、SQLite を持つ Durable Object 1個で動くサーバー。匿名の開始とトークンの確かめ、Apple でサインイン、匿名の持ち物の引き継ぎ、退会、残高と無料の回数、機械の一覧と中身、回して開ける操作、「ほしい」の印、通報とブロック、コインの購入と返金、機械を作って審査に出す操作、AI の品作り、収益の申請、交換、呼び名と友だち、運営の入口と日ごとの数字を持つ。

サインインと退会に使う設定は、バンドル ID と Apple の接続先が `server/wrangler.json`、秘密の値が `APPLE_TEAM_ID`、`APPLE_KEY_ID`、`APPLE_PRIVATE_KEY`（`npx wrangler secret put <名前> --config server/wrangler.json` で入れる）。

購入の取引と通知は、`server/wrangler.json` の `APPLE_ROOT_CERTS`（信頼するルート。Apple Root CA - G3 の DER を base64 にした公開の値）につながる署名だけを受け付ける。アプリは `POST /purchases/confirm` に `{ transaction }` を送り、App Store の通知（本番と Sandbox）の送り先は `/apple/notifications`。検証できない物は 400、ほかの失敗は 500 で、Apple は 500 の通知を送り直す。

AI の品作りは `POST /make/item` と `POST /make/plan`。`/make/item` は、任意の `photo`（base64 の JPEG、1,000,000字まで。`data:` の接頭辞は付けない）を AI に画像として渡し、保存も記録もしない。鍵は秘密の値 `ANTHROPIC_API_KEY`（同じく `wrangler secret put` で入れる）、送り先は `server/wrangler.json` の `ANTHROPIC_BASE_URL`。AI の答えが返らなかった回（残高切れ、混雑、打ち切りなど）は回数を減らさず、原因を `AI の答えが返らなかった` で始まる記録に残す。

運営の入口は `GET /ops/pending`（審査待ちの機械と品を返す）だけで、秘密の値 `OPERATOR_KEY` を `Authorization: Bearer <鍵>` で受ける（「運営の手順」の「審査」）。鍵が無いか違えば 401、サーバーに鍵が設定されていなければ 500。ほかの運営の操作は Data Studio の SQL で行う。

### 費用

サーバーは Cloudflare の無料プランで動かし、無料の枠が足りなくなったら有料（月5ドル）へ切り替える。無料の枠は Cloudflare のアカウント全体で数える。枠を超えると、請求ではなく停止になる。最初に当たる上限は、読んだ行の1日500万。

サーバーは呼び出しごとに、読んだ行と書いた行の数を記録する。並んでいる機械が3000台の時に読む行は次のとおり。

| 呼び出し | 読んだ行 |
|---|---|
| 一覧の最初のページ（ラベルで絞っても同じ） | 約29,000 |
| 一覧の続きのページ | 約110（ラベルで絞ると約180） |
| 手元の機械（うち運営の機械が2005台） | 約4,300 |

一覧の最初のページは、ラベルを数えるので、1台あたり約10行を読む。無料の枠で開けるのは、1日におよそ、100台なら5,000回、1,000台なら500回、3000台なら170回。

手元の機械は、運営の機械のうち新しい1台を探すのに、運営の機械の全部を読む。

利用者の状態（`my_state`）は、作った機械の収益のある回転の全部と、回した人ごとの購入の行を読む。返金した人の分は、その人の回した記録も読むので、その分だけ増える。

## GitHub Actions

Pull Request と main への push ごとに、秘密の値を使わずに次の2つが流れる。

| 仕事 | 中身 |
|---|---|
| `test` | 型の確認と `npm test` |
| `walk` | Web 版の画面の通しの確認の短い手順（`npm run walk -- ci`）。失敗すると画像とログが残る |

## 本番の設定

### Cloudflare

```sh
npx wrangler login
npx wrangler deploy --config server/wrangler.json
npx wrangler secret put <名前> --config server/wrangler.json   # 秘密の値を1つずつ入れる
```

| 秘密の値 | 中身 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API の鍵 |
| `APPLE_TEAM_ID` | Apple Developer の Team ID |
| `APPLE_KEY_ID` | Sign in with Apple の鍵の ID |
| `APPLE_PRIVATE_KEY` | その鍵の `.p8` の中身 |
| `OPERATOR_KEY` | 運営の鍵（「運営の手順」の「審査」） |

秘密でない値は `server/wrangler.json` に入っている。

### App Store Connect と Claude Console

- 消耗型の商品を2つ登録する：`com.yjn279.kurupon.coin1`（100円）、`com.yjn279.kurupon.coin10`（1,000円）。
- App Store Server Notifications（バージョン2）の送り先に、本番と Sandbox の両方で `https://kurupon.yjn279.workers.dev/apple/notifications` を登録する。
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

審査の人が「つくる」と「買う」を試せるように、提出の前に、上の設定（Cloudflare、商品、Claude Console）を本番で済ませ、TestFlight のビルドでサインイン、作成、購入を一度通しておく。審査の間も、審査待ちのセットを「審査」の手順で確かめる。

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

手元のサーバー（`npm run server`）の番地は `http://127.0.0.1:8788`、鍵は `test-operator-key`。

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

返金で残高がマイナスになった人の回は、マイナスの枚数だけ、新しい順に収益に数えない。申請の後に返金があると、申請の額が収益より多いことがあるので、振り込みの前に、申請ごとに振り込む額を出す。`yen` は申請の額、`payable` は申請していない額（返金の分を引いた物）、`transfer` は振り込む額。同じ人の申請が2件あることもあるので、1件ずつ、額を直すか行を消してから、次の申請の額を出す。

```sql
with applicant as (
  select id, user_id, yen from payouts where id = '<申請の番号>' and paid_at is null
),
refunded as (
  select u.user_id, max(
    (select count(*) from capsules c where c.pulled_by = u.user_id and c.free_on is null)
    + (select coalesce(sum(s.paid_coins), 0) from sets s where s.creator_id = u.user_id)
    - (select coalesce(sum(p.coins), 0) from purchases p
       where p.user_id = u.user_id and p.paid_at is not null and p.refunded_at is null)
    - (select coalesce(sum(g.coins), 0) from grants g where g.user_id = u.user_id),
    0) as unpaid
  from (select distinct user_id from purchases where refunded_at is not null) u
),
rolls as (
  select c.item_id, c.creator_yen, r.unpaid,
    row_number() over (partition by c.pulled_by order by c.created_at desc, c.id desc) as newest
  from refunded r join capsules c on c.pulled_by = r.user_id and c.creator_yen > 0
),
net as (
  select a.id, a.yen,
    (select coalesce(sum(c.creator_yen), 0) from sets s join items i on i.set_id = s.id join capsules c on c.item_id = i.id
     where s.creator_id = a.user_id)
    - (select coalesce(sum(r.creator_yen), 0) from rolls r join items i on i.id = r.item_id join sets s on s.id = i.set_id
       where r.newest <= r.unpaid and s.creator_id = a.user_id)
    - (select sum(p.yen) from payouts p where p.user_id = a.user_id) as payable
  from applicant a
)
select id, yen, payable, max(yen + min(payable, 0), 0) as transfer from net;
```

`transfer` が `yen` より小さく、0より大きい時は、申請の額を書き直してから振り込む。

```sql
update payouts set yen = <振り込む額> where id = '<申請の番号>' and paid_at is null and yen > <振り込む額>
returning id, yen;
```

`transfer` が0の時は振り込まず、申請の行を消す。

```sql
delete from payouts where id = '<申請の番号>' and paid_at is null
returning id, yen;
```

返金した人が退会していて、審査で並んでいない機械を持っていた場合は、機械の費用の記録が退会で消えているので、引く額が本来より少なくなり、`transfer` が多く出ることがある。次の文で行が返れば、返金して退会した人が申請者の機械を回していて、これに当たる可能性がある。

```sql
select c.pulled_by as gone_player, count(*) as rolls
from capsules c join items i on i.id = c.item_id join sets s on s.id = i.set_id
where s.creator_id = (select user_id from payouts where id = '<申請の番号>') and c.creator_yen > 0
  and not exists (select 1 from users u where u.id = c.pulled_by)
  and exists (select 1 from purchases p where p.user_id = c.pulled_by and p.refunded_at is not null)
group by c.pulled_by;
```

行が返った時は、その人の購入と回した記録を見て、悪用なら支払わず、そうでなければ `transfer` の額を支払う。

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

振り込んだ申請の行は消さない。未申請の額は、収益の合計から申請の記録の額を引いて出すので、行を消すと、振り込んだ分をもう一度申請できる。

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

### コマンドの鍵

「コマンドから作る」の鍵を、本登録の利用者に足す。鍵を持つ人は、収益の申請も含めて、その利用者として何でもできる。利用者の番号は、「コインを渡す」の呼び名の問い合わせで調べる。利用者がいないか匿名なら、行は返らず、何も足されない。

```sql
select id, apple_sub is not null as registered, created_at from users where id = '<利用者の番号>';
```

```sql
insert into sessions (token_hash, user_id)
select '<鍵の SHA-256>', id from users where id = '<利用者の番号>' and apple_sub is not null
returning user_id;
```

鍵を無効にする時は、その鍵の行を消す。鍵を作り直す時は、先に消す。

```sql
select user_id from sessions where token_hash = '<鍵の SHA-256>';
```

```sql
delete from sessions where token_hash = '<鍵の SHA-256>' returning user_id;
```
