import official from './official.json'
import operations from './operations.sql'
import schema from './schema.sql'

/** 表の変更の順番。公開した後は書き換えず、後ろに足す。適用した番号は migrations の表が持つ */
const migrations: ((sql: SqlStorage) => void)[] = [
  (sql) => {
    sql.exec(schema)
    seedOfficial(sql)
  },
  (sql) => void sql.exec(operations),
]

/** 運営の5台。品は1行ずつ入れる（SQL の1文は 100KB まで） */
function seedOfficial(sql: SqlStorage) {
  for (const { id, name, color, createdAt, labels, items } of official) {
    sql.exec(
      "INSERT INTO sets (id, name, color, capsule_color, shape, status, created_at) VALUES (?, ?, ?, ?, 'box', 'live', ?)",
      id,
      name,
      color,
      color,
      createdAt,
    )
    for (const label of labels) sql.exec('INSERT INTO set_labels (set_id, label_id) VALUES (?, ?)', id, label)
    for (const item of items)
      sql.exec(
        'INSERT INTO items (id, set_id, position, name, secret, recipe) VALUES (?, ?, ?, ?, ?, ?)',
        item.id,
        id,
        item.position,
        item.name,
        Number(item.secret),
        JSON.stringify(item.recipe),
      )
  }
}

export function migrate(storage: DurableObjectStorage) {
  const { sql } = storage
  storage.transactionSync(() => {
    sql.exec('CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY) STRICT')
    const { done } = sql.exec<{ done: number }>('SELECT coalesce(max(version), 0) AS done FROM migrations').one()
    for (let version = done; version < migrations.length; version++) {
      migrations[version](sql)
      sql.exec('INSERT INTO migrations (version) VALUES (?)', version + 1)
    }
  })
}
