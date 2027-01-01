-- 番号は小文字の UUID。日時は UTC の固定幅の文字（2027-01-01T00:00:00.000Z。JavaScript の toISOString と同じ形）で、
-- 文字のまま大小を比べられる。日本の日付は date(日時, '+9 hours')。真偽は 0 か 1

-- apple_sub が空の利用者は匿名。nonce は Apple の確認の前に渡す値
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  apple_sub TEXT UNIQUE,
  nonce TEXT,
  nonce_expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- 端末が持つトークン。値そのものは持たず、SHA-256（16進）だけを持つ。期限は無い
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE
) STRICT;
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE sets (
  id TEXT PRIMARY KEY,
  -- 作った人。空は運営の機械だけ。振り込み前の確認に使うので、退会しても番号を残す（利用者への参照にしない）
  creator_id TEXT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 20),
  color TEXT NOT NULL CHECK (length(color) = 7 AND color GLOB '#*' AND substr(color, 2) NOT GLOB '*[^0-9a-fA-F]*'),
  capsule_color TEXT NOT NULL CHECK (length(capsule_color) = 7 AND capsule_color GLOB '#*' AND substr(capsule_color, 2) NOT GLOB '*[^0-9a-fA-F]*'),
  shape TEXT NOT NULL CHECK (shape IN ('box', 'dome', 'gable', 'ears')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'live', 'returned', 'closed')),
  note TEXT,
  -- このセットで言葉から作れる回数。運営が差し戻すときに増やす
  make_limit INTEGER NOT NULL DEFAULT 20,
  -- この機械を作るのに支払ったコインの枚数
  paid_coins INTEGER NOT NULL DEFAULT 0 CHECK (paid_coins >= 0),
  -- 題材決めが済んだ機械のテーマと、席ごとの題材 [{"words": 言葉, "secret": 真偽}]
  theme TEXT CHECK (length(theme) BETWEEN 1 AND 60),
  slots TEXT CHECK (json_valid(slots)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((theme IS NULL) = (slots IS NULL))
) STRICT;
CREATE INDEX sets_live ON sets (created_at DESC, id) WHERE status = 'live';
CREATE INDEX sets_creator ON sets (creator_id);

-- 大分類（parent_id が空）と、その下の小分類の2階層。機械に付けるのは小分類だけ
CREATE TABLE labels (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES labels,
  name TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 20),
  -- 同じ親の中の順
  position INTEGER NOT NULL
) STRICT;

CREATE TABLE set_labels (
  set_id TEXT NOT NULL REFERENCES sets ON DELETE CASCADE,
  label_id INTEGER NOT NULL REFERENCES labels,
  PRIMARY KEY (set_id, label_id)
) STRICT;
CREATE INDEX set_labels_label ON set_labels (label_id);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  set_id TEXT NOT NULL REFERENCES sets ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 20),
  -- 立体の設計図。品の見た目はこれだけが決める
  recipe TEXT NOT NULL CHECK (json_valid(recipe)),
  -- 元になった言葉。運営の品は空
  words TEXT CHECK (length(words) BETWEEN 1 AND 60),
  secret INTEGER NOT NULL DEFAULT 0 CHECK (secret IN (0, 1)),
  label_id INTEGER REFERENCES labels,
  -- 一意の確かめは1行ごとに行うので、番号を入れ替える時は、途中で重ならないように書く
  UNIQUE (set_id, position)
) STRICT;

-- 言葉からの作成1回。番号はアプリが決める。done_at が入った回は、作れる回数を使い切っている
CREATE TABLE makes (
  id TEXT PRIMARY KEY,
  set_id TEXT NOT NULL REFERENCES sets ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  done_at TEXT,
  -- 済んだ回の結果。保存した品か、保存しなかった理由のエラー名
  item_id TEXT REFERENCES items ON DELETE SET NULL,
  error TEXT CHECK (error IN ('words_refused', 'make_unusable'))
) STRICT;
CREATE INDEX makes_set ON makes (set_id);
CREATE INDEX makes_item ON makes (item_id);

CREATE TABLE capsules (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items,
  owner_id TEXT REFERENCES users ON DELETE SET NULL,
  -- 回した人と買った人の番号は、返金の悪用を振り込み前に調べるので、退会しても残す（利用者への参照にしない）
  pulled_by TEXT,
  -- 無料で回した日本の日付と、その日の何回目か
  free_on TEXT,
  free_no INTEGER CHECK (free_no > 0),
  creator_yen INTEGER NOT NULL DEFAULT 0 CHECK (creator_yen IN (0, 40)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  opened_at TEXT,
  CHECK ((free_on IS NULL) = (free_no IS NULL))
) STRICT;
-- 同じ日の同じ番号の無料は、1人1つ
CREATE UNIQUE INDEX capsules_free ON capsules (pulled_by, free_on, free_no) WHERE free_on IS NOT NULL;
CREATE INDEX capsules_puller ON capsules (pulled_by);
CREATE INDEX capsules_owner ON capsules (owner_id, item_id);
CREATE INDEX capsules_item ON capsules (item_id);

CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  coins INTEGER NOT NULL CHECK (coins IN (1, 10)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  transaction_id TEXT UNIQUE,
  paid_at TEXT,
  refunded_at TEXT,
  -- 反映した返金通知のうち、いちばん新しい物の署名の日時
  refund_notified_at TEXT,
  sandbox INTEGER NOT NULL DEFAULT 0 CHECK (sandbox IN (0, 1))
) STRICT;
CREATE INDEX purchases_user ON purchases (user_id);

-- 運営が渡したコイン。残高に足す。受けた利用者は、作り手の収益を生まず、日ごとの数字に入らない
CREATE TABLE grants (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  coins INTEGER NOT NULL CHECK (coins > 0),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX grants_user ON grants (user_id);

CREATE TABLE reports (
  set_id TEXT NOT NULL REFERENCES sets ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (set_id, user_id)
) STRICT;

CREATE TABLE blocks (
  user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  creator_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (user_id, creator_id)
) STRICT;
CREATE INDEX blocks_creator ON blocks (creator_id);

CREATE TABLE wants (
  user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items ON DELETE CASCADE,
  PRIMARY KEY (user_id, item_id)
) STRICT;
CREATE INDEX wants_item ON wants (item_id);

-- 交換の募集。出す1個と欲しい品を持つ。番号はアプリが決め、送り直しを同じ募集として扱う。
-- カプセルは成立後に持ち主が変わるので、出した人と応じた人はここに残す
CREATE TABLE trades (
  id TEXT PRIMARY KEY,
  capsule_id TEXT NOT NULL REFERENCES capsules,
  want_item_id TEXT NOT NULL REFERENCES items ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at TEXT,
  offered_by TEXT REFERENCES users ON DELETE SET NULL,
  accepted_by TEXT REFERENCES users ON DELETE SET NULL,
  -- 出した人が、成立を見た日時
  seen_at TEXT
) STRICT;
CREATE INDEX trades_offerer ON trades (offered_by);
CREATE INDEX trades_accepter ON trades (accepted_by);
-- 同じ1個は、同時に1件にしか出せない
CREATE UNIQUE INDEX trades_open ON trades (capsule_id) WHERE completed_at IS NULL;
CREATE INDEX trades_capsule ON trades (capsule_id);
CREATE INDEX trades_want ON trades (want_item_id);

-- 収益の支払いの申請
CREATE TABLE payouts (
  id TEXT PRIMARY KEY,
  -- 申請した人。振り込みを終えるので、退会しても番号を残す（利用者への参照にしない）
  user_id TEXT,
  yen INTEGER NOT NULL CHECK (yen > 0),
  -- 運営からの連絡先。申請には必須で、保存期間が過ぎたら消す。行は残す（消すと、その額をもう一度申請できる）
  email TEXT CHECK (email LIKE '_%@_%'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- 振り込んだ日時。運営が書く
  paid_at TEXT
) STRICT;
CREATE INDEX payouts_user ON payouts (user_id);

-- 呼び名と合言葉。呼び名は言葉2つと2けたの数で、言葉の一覧はアプリ（src/lib/model.ts）が持つ。
-- public_id は、ほかの利用者を指す公開用の番号
CREATE TABLE profiles (
  user_id TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  word1 INTEGER NOT NULL CHECK (word1 BETWEEN 0 AND 23),
  word2 INTEGER NOT NULL CHECK (word2 BETWEEN 0 AND 23),
  number INTEGER NOT NULL CHECK (number BETWEEN 10 AND 99),
  public_id TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  UNIQUE (word1, word2, number)
) STRICT;

-- 誰が誰の合言葉を入れたか。両向きの行がそろうと友だち
CREATE TABLE friendships (
  user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  friend_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, friend_id),
  CHECK (user_id <> friend_id)
) STRICT;
CREATE INDEX friendships_friend ON friendships (friend_id);

-- ブロックと同じ取引で、自分の募集のうち相手の機械の品を含む物を取り消し、両向きの友だちを解く
CREATE TRIGGER blocks_cleanup AFTER INSERT ON blocks BEGIN
  DELETE FROM trades WHERE offered_by = new.user_id AND completed_at IS NULL AND EXISTS (
    SELECT 1 FROM capsules c, items i, sets s
    WHERE c.id = trades.capsule_id AND i.id IN (c.item_id, trades.want_item_id) AND s.id = i.set_id
      AND s.creator_id = new.creator_id
  );
  DELETE FROM friendships
  WHERE (user_id = new.user_id AND friend_id = new.creator_id)
    OR (user_id = new.creator_id AND friend_id = new.user_id);
END;

INSERT INTO labels (id, parent_id, position, name) VALUES
  (1, null, 1, 'いきもの'),
  (2, null, 2, 'たべもの'),
  (3, null, 3, 'どうぐ'),
  (4, null, 4, 'のりもの'),
  (5, null, 5, 'まち'),
  (6, null, 6, 'あそび'),
  (7, null, 7, 'しぜん'),
  (8, 1, 1, '水の生き物'),
  (9, 1, 2, '陸の動物'),
  (10, 1, 3, '鳥'),
  (11, 1, 4, '虫と小さな生き物'),
  (12, 2, 1, 'ごはんと麺'),
  (13, 2, 2, 'おやつ'),
  (14, 2, 3, '飲み物'),
  (15, 2, 4, '食材'),
  (16, 3, 1, '台所と食卓'),
  (17, 3, 2, '文具と仕事'),
  (18, 3, 3, '家電'),
  (19, 3, 4, '身の回り'),
  (20, 4, 1, '車'),
  (21, 4, 2, '電車'),
  (22, 4, 3, '船と空'),
  (23, 5, 1, '看板と標識'),
  (24, 5, 2, '建物と設備'),
  (25, 6, 1, 'おもちゃ'),
  (26, 6, 2, 'スポーツ'),
  (27, 6, 3, '楽器'),
  (28, 6, 4, '季節と行事'),
  (29, 7, 1, '植物'),
  (30, 7, 2, '天気と空');
