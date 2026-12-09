'use strict';

/**
 * 登录封禁名单：落 SQLite，重启后依然有效。
 * expires_at 为 NULL 表示永久封禁。
 */
class Bans {
  constructor(db) {
    this.db = db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS login_bans (
        ip TEXT PRIMARY KEY,
        failures INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        banned_at INTEGER NOT NULL,
        expires_at INTEGER,
        hits INTEGER NOT NULL DEFAULT 0,
        last_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_login_bans_time ON login_bans(banned_at DESC);
    `);
  }

  /** 新建或刷新一条封禁 */
  upsert(ip, { failures = 0, until = null, reason = '' } = {}) {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO login_bans (ip, failures, reason, banned_at, expires_at, hits, last_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(ip) DO UPDATE SET
           failures = excluded.failures,
           reason = excluded.reason,
           banned_at = excluded.banned_at,
           expires_at = excluded.expires_at,
           hits = 0,
           last_at = excluded.last_at`
      )
      .run(ip, failures, reason, now, until, now);
    return this.get(ip);
  }

  get(ip) {
    return this.db.prepare('SELECT * FROM login_bans WHERE ip = ?').get(ip) || null;
  }

  list() {
    return this.db.prepare('SELECT * FROM login_bans ORDER BY banned_at DESC').all();
  }

  remove(ip) {
    return this.db.prepare('DELETE FROM login_bans WHERE ip = ?').run(ip).changes > 0;
  }

  clear() {
    return this.db.prepare('DELETE FROM login_bans').run().changes;
  }

  /** 已过期的不再算封禁 */
  sweepExpired(now = Date.now()) {
    return this.db
      .prepare('DELETE FROM login_bans WHERE expires_at IS NOT NULL AND expires_at <= ?')
      .run(now).changes;
  }

  /** 封禁期间仍来尝试的次数，后台能看到"这个 IP 还在撞" */
  bumpHits(ip) {
    this.db
      .prepare('UPDATE login_bans SET hits = hits + 1, last_at = ? WHERE ip = ?')
      .run(Date.now(), ip);
  }
}

module.exports = (db) => new Bans(db);
module.exports.Bans = Bans;
