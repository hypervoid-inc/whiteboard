export type MigrationStep = (sql: SqlStorage) => void;

// WHY: Durable Object schemas only ever grow, so a wake runs just the steps this object hasn't seen
export function migrate(storage: DurableObjectStorage, steps: readonly MigrationStep[]) {
  const current = storage.sql.exec<{ version: number }>("CREATE TABLE IF NOT EXISTS _schema (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL); SELECT version FROM _schema").toArray()[0]?.version ?? 0;
  if (steps.length <= current) return;
  storage.transactionSync(() => {
    for (let version = current; version < steps.length; version++) steps[version]!(storage.sql);
    storage.sql.exec("INSERT INTO _schema (id, version) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET version = excluded.version", steps.length);
  });
}
