import { DurableObject } from "cloudflare:workers";

// WHY: one object per network counts what that network made lately, so a flood of new boards from one place stops without any global table
export class Gate extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS hits (at INTEGER NOT NULL)");
  }

  allow(most: number, windowMs: number): { ok: boolean; retry: number } {
    const now = Date.now();
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM hits WHERE at <= ?", now - windowMs);
    const hits = sql.exec<{ at: number }>("SELECT at FROM hits ORDER BY at").toArray();
    if (hits.length >= most) return { ok: false, retry: Math.max(1, Math.ceil((hits[0]!.at + windowMs - now) / 1000)) };
    sql.exec("INSERT INTO hits (at) VALUES (?)", now);
    return { ok: true, retry: 0 };
  }
}
