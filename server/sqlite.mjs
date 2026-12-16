// A D1-shaped database over SQLite (node:sqlite, built into Node 22.5+), so the Worker's code runs unchanged on a
// plain server. Only what the app uses: prepare().bind().first() / all() / run(), and batch() in one transaction.
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const plain = (row) => (row ? { ...row } : null);

class Statement {
  constructor(db, sql, params = []) { this.db = db; this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.db, this.sql, params.map((p) => (typeof p === "boolean" ? Number(p) : p === undefined ? null : p))); }
  runSync() { const r = this.db.prepare(this.sql).run(...this.params); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
  async first(col) { const r = plain(this.db.prepare(this.sql).get(...this.params)); return col ? (r ? r[col] : null) : r; }
  async all() { return { success: true, results: this.db.prepare(this.sql).all(...this.params).map(plain) }; }
  async run() { return this.runSync(); }
}

export class SqliteD1 {
  constructor(file) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  }
  prepare(sql) { return new Statement(this.db, sql); }
  async batch(statements) {
    this.db.exec("BEGIN");
    try {
      const out = statements.map((s) => (/^\s*(select|with)\b|\breturning\b/i.test(s.sql) ? { success: true, results: s.db.prepare(s.sql).all(...s.params).map(plain) } : s.runSync()));
      this.db.exec("COMMIT");
      return out;
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  async exec(sql) { this.db.exec(sql); }
  // Applies migrations/*.sql in order, once each, as `wrangler d1 migrations apply` does on Cloudflare.
  migrate(dir) {
    this.db.exec("CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TEXT DEFAULT CURRENT_TIMESTAMP)");
    const done = new Set(this.db.prepare("SELECT name FROM d1_migrations").all().map((r) => r.name));
    const applied = [];
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(name)) continue;
      this.db.exec("BEGIN");
      try {
        this.db.exec(readFileSync(join(dir, name), "utf8"));
        this.db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(name);
        this.db.exec("COMMIT");
        applied.push(name);
      } catch (e) { this.db.exec("ROLLBACK"); throw new Error(`Migration ${name} failed: ${e.message}`); }
    }
    return applied;
  }
}
