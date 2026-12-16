// Where OAuth clients and grants are kept: D1 (bound as DB) when hosted, memory in tests. Both have the same methods.
const parse = (r) => r && { ...r, redirect_uris: r.redirect_uris ? JSON.parse(r.redirect_uris) : undefined, data: r.data ? JSON.parse(r.data) : undefined };

export class D1OAuthStore {
  constructor(db) { this.db = db; }
  async addClient(c) {
    await this.db.prepare("INSERT INTO oauth_clients (id, name, redirect_uris, secret_hash, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(c.id, c.name || "", JSON.stringify(c.redirect_uris), c.secret_hash || null, c.created_at).run();
  }
  async getClient(id) { return parse(await this.db.prepare("SELECT * FROM oauth_clients WHERE id = ?").bind(id).first()); }
  async putGrant(g) {
    await this.db.prepare("INSERT INTO oauth_grants (hash, kind, client_id, who, code_hash, data, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(g.hash, g.kind, g.client_id, g.who, g.code_hash, JSON.stringify(g.data || {}), g.expires_at).run();
  }
  async getGrant(hash, kind) { return parse(await this.db.prepare("SELECT * FROM oauth_grants WHERE hash = ? AND kind = ?").bind(hash, kind).first()); }
  // Reads and removes in one step, so a code or refresh token can be used only once even if two requests race.
  async takeGrant(hash, kind) { return parse(await this.db.prepare("DELETE FROM oauth_grants WHERE hash = ? AND kind = ? RETURNING *").bind(hash, kind).first()); }
  async sweep(now) { await this.db.prepare("DELETE FROM oauth_grants WHERE expires_at < ?").bind(now).run(); }
}

export class MemoryOAuthStore {
  constructor() { this.clients = new Map(); this.grants = new Map(); }
  async addClient(c) { this.clients.set(c.id, structuredClone(c)); }
  async getClient(id) { const c = this.clients.get(id); return c ? structuredClone(c) : null; }
  async putGrant(g) { this.grants.set(g.hash, structuredClone({ data: {}, ...g })); }
  async getGrant(hash, kind) { const g = this.grants.get(hash); return g && g.kind === kind ? structuredClone(g) : null; }
  async takeGrant(hash, kind) { const g = await this.getGrant(hash, kind); if (g) this.grants.delete(hash); return g; }
  async sweep(now) { for (const [k, g] of this.grants) if (g.expires_at < now) this.grants.delete(k); }
}
