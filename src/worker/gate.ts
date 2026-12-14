import { DurableObject } from "cloudflare:workers";

// WHY: one object per network counts what that network made lately, so a flood of new boards from one place stops without any global table
export class Gate extends DurableObject<Env> {
  async allow(most: number, windowMs: number): Promise<{ ok: boolean; retry: number }> {
    const now = Date.now();
    const sql = this.ctx.storage.sql;
    // WHY: made on each call, since the object clears itself once its count no longer matters
    sql.exec("CREATE TABLE IF NOT EXISTS hits (at INTEGER NOT NULL)");
    sql.exec("DELETE FROM hits WHERE at <= ?", now - windowMs);
    const hits = sql.exec<{ at: number }>("SELECT at FROM hits ORDER BY at").toArray();
    if (hits.length >= most) return { ok: false, retry: Math.max(1, Math.ceil((hits[0]!.at + windowMs - now) / 1000)) };
    sql.exec("INSERT INTO hits (at) VALUES (?)", now);
    await this.ctx.storage.setAlarm(now + windowMs);
    return { ok: true, retry: 0 };
  }

  // WHY: once the last count is past its window there is nothing to keep, so a network that stopped making boards leaves nothing behind
  override async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
