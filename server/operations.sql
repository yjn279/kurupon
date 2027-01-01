-- 運営が渡すコインと、運営が読む数字

-- 付与は本登録の利用者だけ。匿名に渡した分は、サインインの引き継ぎで移らない。無い番号への付与もここで止まる
CREATE TRIGGER grants_registered BEFORE INSERT ON grants
WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = new.user_id AND apple_sub IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, '付与できるのは、本登録の利用者だけです');
END;

-- 最初に回された日から今日まで、日本の日付で1日1行。
-- Sandbox の購入者と運営の付与を受けた利用者は、回転と未使用コインに数えない
CREATE VIEW daily_numbers AS
WITH RECURSIVE
  outsiders AS MATERIALIZED (
    SELECT user_id FROM purchases WHERE sandbox = 1 AND paid_at IS NOT NULL AND user_id IS NOT NULL
    UNION
    SELECT user_id FROM grants
  ),
  rolls AS MATERIALIZED (
    SELECT pulled_by AS user_id, date(created_at, '+9 hours') AS day, free_on IS NULL AS paid
    FROM capsules
    WHERE pulled_by IS NOT NULL AND pulled_by NOT IN (SELECT user_id FROM outsiders)
  ),
  -- 退会した人のコインは失われるので、未使用に数えない
  buyers AS MATERIALIZED (
    SELECT DISTINCT p.user_id FROM purchases p JOIN users u ON u.id = p.user_id
    WHERE p.paid_at IS NOT NULL AND p.user_id NOT IN (SELECT user_id FROM outsiders)
  ),
  days (day) AS (
    SELECT date(min(created_at), '+9 hours') FROM capsules HAVING count(*) > 0
    UNION ALL
    SELECT date(day, '+1 day') FROM days WHERE day < date('now', '+9 hours')
  ),
  -- ends は、その日の終わりの日時（UTC）
  bounds AS (SELECT day, strftime('%Y-%m-%dT%H:%M:%fZ', day, '+1 day', '-9 hours') AS ends FROM days)
SELECT
  d.day,
  (SELECT count(DISTINCT r.user_id) FROM rolls r WHERE r.day = d.day) AS rollers,
  (SELECT count(DISTINCT r.user_id) FROM rolls r WHERE r.day = d.day AND EXISTS (
    SELECT 1 FROM rolls n WHERE n.user_id = r.user_id AND n.day = date(d.day, '+1 day')
  )) AS returned,
  (SELECT count(DISTINCT r.user_id) FROM rolls r WHERE r.day = d.day AND r.paid) AS payers,
  (SELECT count(*) FROM rolls r WHERE r.day = d.day AND r.paid) AS paid_rolls,
  (SELECT count(*) FROM sets s
   WHERE date(s.created_at, '+9 hours') = d.day AND s.status <> 'draft' AND s.creator_id IS NOT NULL
  ) AS sets_created,
  (SELECT count(*) FROM trades t WHERE date(t.completed_at, '+9 hours') = d.day) AS trades_completed,
  -- その日の終わりの残高（支払い済みで返金前のコインから、有料の回転と機械の費用を引く）。負は0
  (SELECT coalesce(sum(max(
     (SELECT coalesce(sum(coins), 0) FROM purchases p
      WHERE p.user_id = b.user_id AND p.paid_at < d.ends AND (p.refunded_at IS NULL OR p.refunded_at >= d.ends))
     - (SELECT count(*) FROM capsules c
        WHERE c.pulled_by = b.user_id AND c.free_on IS NULL AND c.created_at < d.ends)
     - (SELECT coalesce(sum(paid_coins), 0) FROM sets s WHERE s.creator_id = b.user_id AND s.created_at < d.ends),
     0)), 0)
   FROM buyers b) AS unused_coins
FROM bounds d;
