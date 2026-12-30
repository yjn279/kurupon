# くるポン

コインを入れて、回して、開けて、集める。自分でも作って売れる、カプセルトイの iPhone アプリ。
Expo（iPhone）と Supabase でできている。画面は `src/lib` の型つき関数だけでサーバーを呼ぶ。

## 起動

Node 22 と Docker が要る。

```sh
npm install
npm run server   # 手元の Supabase を空の状態から起動する（データは毎回消える）
npm run store    # Apple と Claude API の代役（http://127.0.0.1:8787）。起動したままにする
npm run demo     # 確認用の機械1台、審査待ち1つ、交換2件を入れる
```

`.env.example` を `.env` に写し、`EXPO_PUBLIC_SUPABASE_URL` と `EXPO_PUBLIC_SUPABASE_KEY` に `npx supabase status` の API URL と Publishable key を入れてから、確認用の Web 版を開く。

```sh
npx expo start --web
```

止めるときは `npx supabase stop --no-backup`。

## 試験

`npm run server` と `npm run store` を動かした状態で実行する。

```sh
npm run typecheck
npm test
npx expo export --platform ios
```

画面は、Web 版をスマホの大きさで、初めて開いてから退会するまで一続きに操作して確かめる。操作できない所か、ブラウザーのエラーが1件でもあれば失敗する。無料の1回、本登録、コインの購入、回す、棚、交換、言葉から作る、審査、収益の申請、通報とブロック、規約、退会の順に進み、途中で通信も落とす。

```sh
# 初めての1回だけ。操作に使うブラウザーを入れる
npm install --no-save playwright && npx playwright install chromium

npm run server
npm run store          # 起動したままにする
npm run demo
npx expo start --web   # 起動したままにする
npm run walk           # 画像は dist/walk に残る
```

やり直すときは `npm run server` から始める。立体を CPU で描く環境では20分ほどかかる。画像の置き場所と Web 版の URL は `npm run walk -- <置き場所> <URL>` で変えられる。

## 確認用の代役

Web 版は iPhone の機能を代役に置き換える。Web 版は公開しない。

- Apple でサインイン：手元のサーバーのメール登録。`localStorage` の `web-apple-id` が同じなら同じ口座、無ければ新しい口座になる。
- コインの購入：代役が署名した取引を `confirm-purchase` に送る。`localStorage` の `web-store` を `cancel` にすると購入をやめた結果、`pending` にすると承認待ちになる。

言葉からの作成では、代役が言葉ごとに題材と色を選んで品を返す。「たこ」「扇風」「ラッコ」「ポスト」を含む言葉は、その題材になる。言葉に次の印を入れると、失敗を試せる。

| 印 | 画面に届くエラー | 作れる回数 |
|---|---|---|
| `[断る]`、`[refusal]` | `words_refused` | 減る |
| `[max_tokens]`、`[context]`、`[schema]`、`[pause]` | `make_unusable` | 減る |
| `[形式]`、`[長い名前]` | `make_unusable` | 減る |
| `[混雑]`、`[切断]` | `make_failed` | 減らない |
| `[無応答]` | `make_failed`（約45秒後） | 減らない |
| `[遅い]` | なし（1.5秒後に答える） | 減る |

## リリース

初めての1回は、上から順に準備する。版を出すたびに行うのは「TestFlight へ送る」と「審査に出す」。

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

### Apple の登録と Claude Console

- Apple Developer の Identifiers に `com.yjn279.kurupon` を登録し、「Sign in with Apple」を有効にする。
- App Store Connect に、この識別子のアプリを作る。
- 消耗型の商品を2つ登録する：`com.yjn279.kurupon.coin1`（100円）、`com.yjn279.kurupon.coin10`（1,000円）。
- App Store Server Notifications（バージョン2）の送り先に、本番と Sandbox の両方で `https://<プロジェクトの ID>.supabase.co/functions/v1/apple-notifications` を登録する。
- Claude Console で、月の費用の上限を決める。AI が答えなかった作成は回数に数えないので、費用はこの上限で止める。

### アプリの設定

次の値を、リポジトリの直下の `.env.production.local` に書く（`.env.example` と同じ形。Git には入らない）。環境変数で渡してもよく、両方にあれば環境変数を使う。1つでも欠けると、ビルドの前に足りない名前を出して止まる。

| 名前 | 値 |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | Supabase の接続先 |
| `EXPO_PUBLIC_SUPABASE_KEY` | Supabase の Publishable key |
| `EXPO_PUBLIC_OPERATOR_NAME` | 運営者の氏名 |
| `EXPO_PUBLIC_OPERATOR_ADDRESS` | 運営者の住所 |
| `EXPO_PUBLIC_OPERATOR_PHONE` | 運営者の電話番号 |
| `EXPO_PUBLIC_OPERATOR_EMAIL` | 問い合わせ先のメール |
| `EXPO_PUBLIC_TERMS_START` | 利用規約が始まる日。`2027-01-31` の形。日付でなければビルドの前に止まる |

### TestFlight へ送る

Mac で、`origin/main` の先頭をビルドして送る。App Store Connect の処理が終わると、GitHub のタグとリリースが付く。

```sh
scripts/release.sh 0.1.0
```

- 版は `0.<minor>.<patch>` の形で、最新のタグより大きい物を指定する。ビルド番号は、App Store Connect にあるビルドの最大の番号 + 1 になる。版の正は GitHub のタグ、ビルド番号の正は App Store Connect で、リポジトリには書かない。
- Xcode、CocoaPods、Node 22.18 以上、リポジトリに書き込めるアカウントでログインした `gh` が要る。環境変数は、App Store Connect の API キーの `ASC_KEY_ID`・`ASC_ISSUER_ID`・`ASC_KEY_PATH`（キーのファイルの絶対パス）と、Apple のチーム ID の `EXPO_APPLE_TEAM_ID`。
- 失敗するとそこで止まり、途中のファイルとログの場所を出す。リリースが付くまでは、同じ版でやり直せる。ログには API キーの ID が入り、途中のファイルには本番の設定があるので、公開の場所に貼らない。

### 審査に出す

App Store Connect で次を入れ、TestFlight のビルドを選んで審査に出す。

- App 情報の「プライバシーポリシーURL」：アプリの「プライバシー」の文章（`src/ui/legal.ts`）を載せた、だれでも開ける Web ページ。「App のプライバシー」の質問にも、この文章に合わせて答える。
- 版の「サポートURL」：運営者の住所、メール、電話番号を載せた Web ページ。
- スクリーンショットなど、ほかの必須の欄。
- 契約：有料 App 契約（Paid Apps Agreement）に Account Holder が同意する。同意しないと、アプリ内課金を提供できない。
- 最初のアプリ内課金は、アプリの版と同じ提出に、2つの商品を加える。
- App Review に関する情報：連絡先と、次のメモ。確認用の口座は渡せない（サインインは Apple だけ）。

  > 登録なしで、毎日1回無料で回せます。「つくる」と「コインの購入」は、Apple でサインインすると試せます。最初の1セットは無料で作れます。定番を4種以上作ると審査に出せ、運営が承認すると並びます。購入は Sandbox の扱いで、請求されません。

審査の人が「つくる」と「買う」を試せるように、提出の前に、上の設定（Supabase、Edge Function、商品、Claude Console）を本番で済ませ、TestFlight のビルドでサインイン、作成、購入を一度通しておく。審査の間も、審査待ちのセットを「審査」の手順で確かめる。

## 運営の手順

専用の管理画面は無い。Supabase の管理画面の SQL Editor で行う。

### 審査

審査待ちの全品を、アプリと同じ見た目で前と後ろから見る。`.env` の `EXPO_PUBLIC_SUPABASE_URL` を見たいサーバーの API URL にし、`SUPABASE_SECRET_KEY` にそのサーバーの Secret key を足してから、手元で起動する。Secret key は何でも読み書きできる鍵なので、`EXPO_PUBLIC_` の付く名前では置かない（アプリに入ってしまう）。

```sh
npm run review   # http://127.0.0.1:8790
```

見るのは、すでにあるキャラクターや商品に似ていないか、だれかを傷つけないか、個人の情報が無いか。1台ずつ、ページに出ている機械の番号で次のどれかを行う。戻す理由は、作った人の画面にそのまま出る。

```sql
-- 承認して並べる
update sets set status = 'live' where id = '<機械の番号>' and status = 'pending';
-- 理由を書いて戻す（作った人が直して送り直せる）。作り直せるように、作れる回数を5ふやす
update sets set status = 'returned', note = '<理由>', make_limit = make_limit + 5
where id = '<機械の番号>' and status = 'pending';
-- 並んだ機械を下げる（回せず、交換できない。持っている人の棚には残る）
update sets set status = 'closed' where id = '<機械の番号>' and status = 'live';
```

### 通報

```sql
select s.id, s.name, s.status, count(*) as reports, max(r.created_at) as latest
from reports r join sets s on s.id = r.set_id
group by s.id
order by latest desc;
```

### 振り込み

まだ振り込んでいない申請を読み、振り込みは手で行う。

```sql
select id, user_id, yen, email, created_at from payouts where paid_at is null order by created_at;
```

振り込んだら印を付ける。

```sql
update payouts set paid_at = now() where id = '<申請の番号>' and paid_at is null;
```

振り込みの前に、返金された購入を持つ人が、申請者の機械を回していないかを確かめる。返金されても作った人の収益は残る。申請した人、回した人、買った人の番号は、退会しても残る。

```sql
select c.pulled_by as buyer, count(*) as rolls, sum(c.creator_yen) as yen
from capsules c
join items i on i.id = c.item_id
join sets s on s.id = i.set_id
where s.creator_id = '<申請者の user_id>' and c.creator_yen > 0
  and exists (select from purchases p where p.user_id = c.pulled_by and p.refunded_at is not null)
group by c.pulled_by;
```

振り込み後、法令で定められた保存期間が過ぎたら、手元の口座の情報を消し、申請の記録からメールアドレスを消す。

```sql
update payouts set email = null where id = '<申請の番号>' and paid_at is not null;
```

申請の記録の行は消さない。未申請の額は、収益の合計から申請の記録の額を引いて出すので、行を消すと、振り込んだ分をもう一度申請できる。

### 数字

```sql
select * from daily_numbers order by day desc;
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
