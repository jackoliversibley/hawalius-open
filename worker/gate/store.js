// Where login codes are kept: D1 (bound as DB) when hosted, memory in tests. Both have the same methods.
const row = (r) => r && { email: "", role: "user", terms_version: "", password_hash: "", ...r, active: Boolean(r.active), shared: Boolean(r.shared), password_due: Boolean(r.password_due) };
// Anyone who can change trips or run the site needs a password; Viewers and shared codes don't.
const CHANGES = new Set(["edit", "admin"]);

const LEVEL_OK = new Set(["view", "edit", "admin"]);

export const KEEP_SIGN_INS = 90 * 864e5;

// A shared code is only ever a Viewer (collaborators always need their own login).
async function capped(id, level) { return LEVEL_OK.has(level) && (await this.get(id))?.shared ? "view" : level; }
// Made a Collaborator or Trip admin without a password yet: they set one at their next visit.
async function needsPasswordFor(id, level) {
  if (!CHANGES.has(level)) return;
  const c = await this.get(id);
  if (c && !c.shared && !c.password_hash && !c.password_due) await this.passwordDue(id);
}

export class D1Store {
  constructor(db) { this.db = db; }
  capped = capped;
  needsPasswordFor = needsPasswordFor;
  // Site admin support access to a trip: allowed for 24 hours by one of its Trip admins.
  async allowSupport(tripId, by, now, until, reason) {
    await this.db.prepare("INSERT INTO support_access (trip_id, granted_by, granted_at, expires_at, reason) VALUES (?, ?, ?, ?, ?)").bind(tripId, by, now, until, reason).run();
  }
  async endSupport(tripId, now) {
    await this.db.prepare("UPDATE support_access SET expires_at = ? WHERE trip_id = ? AND expires_at > ?").bind(now, tripId, now).run();
  }
  async supportOpen(now) {
    const { results } = await this.db.prepare("SELECT trip_id, MAX(expires_at) AS until FROM support_access WHERE expires_at > ? GROUP BY trip_id").bind(now).all();
    return Object.fromEntries(results.map((r) => [r.trip_id, r.until]));
  }
  async supportHistory(tripId) {
    const { results } = await this.db.prepare("SELECT granted_by, granted_at, expires_at, reason FROM support_access WHERE trip_id = ? ORDER BY granted_at DESC LIMIT 10").bind(tripId).all();
    return results;
  }
  async logSignIn(e) {
    await this.db.prepare("INSERT INTO sign_ins (at, code_id, outcome, net, country) VALUES (?, ?, ?, ?, ?)")
      .bind(e.at, e.code_id || "", e.outcome, e.net || "", e.country || "").run();
  }
  // How many wrong tries the whole site has seen since a time: the brake on guessing login codes (gate.js).
  async wrongSince(since) { return (await this.db.prepare("SELECT COUNT(*) AS n FROM sign_ins WHERE at >= ? AND outcome = 'wrong'").bind(since).first("n")) || 0; }
  // How many wrong passwords one account has seen since a time: the limit on guessing a password (gate.js).
  async wrongFor(id, since) { return (await this.db.prepare("SELECT COUNT(*) AS n FROM sign_ins WHERE at >= ? AND outcome = 'wrong' AND code_id = ?").bind(since, id).first("n")) || 0; }
  async signIns(since) {
    await this.db.prepare("DELETE FROM sign_ins WHERE at < ?").bind(Date.now() - KEEP_SIGN_INS).run();
    const { results } = await this.db.prepare("SELECT at, code_id, outcome, net, country FROM sign_ins WHERE at >= ? ORDER BY at DESC LIMIT 50000").bind(since).all();
    return results;
  }
  async list() {
    const { results } = await this.db.prepare("SELECT * FROM login_codes ORDER BY active DESC, name COLLATE NOCASE").all();
    return results.map(row);
  }
  async get(id) { return row(await this.db.prepare("SELECT * FROM login_codes WHERE id = ?").bind(id).first()); }
  async byHash(hash) { return row(await this.db.prepare("SELECT * FROM login_codes WHERE code_hash = ?").bind(hash).first()); }
  async byEmail(email) { return email ? row(await this.db.prepare("SELECT * FROM login_codes WHERE lower(email) = lower(?)").bind(email).first()) : null; }
  async insert(c) {
    await this.db.prepare("INSERT INTO login_codes (id, name, email, role, code_hash, active, note, created_at, shared) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)")
      .bind(c.id, c.name, c.email || "", c.role === "admin" ? "admin" : "user", c.code_hash, c.note || "", c.created_at, c.shared ? 1 : 0).run();
  }
  async update(id, f) {
    await this.db.prepare("UPDATE login_codes SET name = ?, email = ?, role = ?, active = ?, note = ? WHERE id = ?")
      .bind(f.name, f.email || "", f.role === "admin" ? "admin" : "user", f.active ? 1 : 0, f.note || "", id).run();
    if (f.role === "admin") await this.needsPasswordFor(id, "admin");
  }
  async acceptTerms(id, version, now) { await this.db.prepare("UPDATE login_codes SET terms_version = ?, terms_accepted_at = ? WHERE id = ?").bind(version, now, id).run(); }
  async setName(id, name) { await this.db.prepare("UPDATE login_codes SET name = ? WHERE id = ?").bind(name, id).run(); }
  async setHash(id, hash) { await this.db.prepare("UPDATE login_codes SET code_hash = ? WHERE id = ?").bind(hash, id).run(); }
  async setPassword(id, hash) { await this.db.prepare("UPDATE login_codes SET password_hash = ?, password_due = 0 WHERE id = ?").bind(hash, id).run(); }
  // Ask them to set a password (or a new one) next time; never for a shared code.
  async passwordDue(id, due = true) { await this.db.prepare("UPDATE login_codes SET password_due = ? WHERE id = ? AND shared = 0").bind(due ? 1 : 0, id).run(); }
  async touch(id, now) { await this.db.prepare("UPDATE login_codes SET last_used_at = ?, uses = uses + 1 WHERE id = ?").bind(now, id).run(); }
  async remove(id) {
    await this.db.batch([
      this.db.prepare("DELETE FROM trip_access WHERE code_id = ?").bind(id),
      this.db.prepare("DELETE FROM login_codes WHERE id = ?").bind(id),
    ]);
  }
  // Everyone's access to a trip that is gone for good, so a new trip that takes its id later starts with nobody on it.
  async forgetTrip(tripId) { await this.db.prepare("DELETE FROM trip_access WHERE trip_id = ?").bind(tripId).run(); }
  async grantsFor(id) {
    const { results } = await this.db.prepare("SELECT trip_id, level FROM trip_access WHERE code_id = ?").bind(id).all();
    return Object.fromEntries(results.map((r) => [r.trip_id, r.level]));
  }
  // Everyone with a grant on one trip: [{ id, level }].
  async peopleOn(tripId) {
    const { results } = await this.db.prepare("SELECT code_id AS id, level FROM trip_access WHERE trip_id = ?").bind(tripId).all();
    return results;
  }
  // One person's level on one trip; anything but view, edit or admin removes it.
  async setGrant(id, tripId, level) {
    level = await this.capped(id, level);
    await this.needsPasswordFor(id, level);
    if (LEVEL_OK.has(level)) await this.db.prepare("INSERT INTO trip_access (code_id, trip_id, level) VALUES (?, ?, ?) ON CONFLICT (code_id, trip_id) DO UPDATE SET level = excluded.level").bind(id, tripId, level).run();
    else await this.db.prepare("DELETE FROM trip_access WHERE code_id = ? AND trip_id = ?").bind(id, tripId).run();
  }
  // Replaces every grant of one code: { tripId: "view" | "edit" }, anything else removes it.
  async setGrants(id, grants) {
    const shared = (await this.get(id))?.shared;
    for (const l of Object.values(grants)) await this.needsPasswordFor(id, l);
    const rows = Object.entries(grants).filter(([, l]) => LEVEL_OK.has(l)).map(([t, l]) => [t, shared ? "view" : l]);
    await this.db.batch([
      this.db.prepare("DELETE FROM trip_access WHERE code_id = ?").bind(id),
      ...rows.map(([t, l]) => this.db.prepare("INSERT INTO trip_access (code_id, trip_id, level) VALUES (?, ?, ?)").bind(id, t, l)),
    ]);
  }
}

export class MemoryStore {
  capped = capped;
  needsPasswordFor = needsPasswordFor;
  constructor() { this.rows = new Map(); this.events = []; }
  async allowSupport(tripId, by, now, until, reason) { (this.support ||= []).unshift({ trip_id: tripId, granted_by: by, granted_at: now, expires_at: until, reason }); }
  async endSupport(tripId, now) { for (const g of this.support || []) if (g.trip_id === tripId && g.expires_at > now) g.expires_at = now; }
  async supportOpen(now) {
    const open = {};
    for (const g of this.support || []) if (g.expires_at > now) open[g.trip_id] = Math.max(open[g.trip_id] || 0, g.expires_at);
    return open;
  }
  async supportHistory(tripId) { return (this.support || []).filter((g) => g.trip_id === tripId).slice(0, 10).map((g) => ({ ...g })); }
  async logSignIn(e) { this.events.unshift({ code_id: "", net: "", country: "", ...e }); }
  async wrongSince(since) { return this.events.filter((e) => e.at >= since && e.outcome === "wrong").length; }
  async wrongFor(id, since) { return this.events.filter((e) => e.at >= since && e.outcome === "wrong" && e.code_id === id).length; }
  async signIns(since) { return this.events.filter((e) => e.at >= since).map((e) => ({ ...e })); }
  async list() {
    return [...this.rows.values()].map((r) => ({ ...r }))
      .sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }
  async get(id) { const r = this.rows.get(id); return r ? { ...r } : null; }
  async byHash(hash) { return [...this.rows.values()].find((r) => r.code_hash === hash) || null; }
  async insert(c) {
    if (await this.byHash(c.code_hash)) throw new Error("UNIQUE constraint failed: login_codes.code_hash");
    if (c.email && (await this.byEmail(c.email))) throw new Error("UNIQUE constraint failed: login_codes.email");
    this.rows.set(c.id, { note: "", email: "", role: "user", ...c, shared: Boolean(c.shared), active: true, last_used_at: null, uses: 0 });
  }
  async byEmail(email) {
    const e = String(email || "").toLowerCase();
    return (e && [...this.rows.values()].find((r) => r.email && r.email.toLowerCase() === e)) || null;
  }
  async update(id, f) {
    const other = f.email && (await this.byEmail(f.email));
    if (other && other.id !== id) throw new Error("UNIQUE constraint failed: login_codes.email");
    Object.assign(this.rows.get(id), { name: f.name, email: f.email || "", role: f.role === "admin" ? "admin" : "user", active: Boolean(f.active), note: f.note || "" });
    if (f.role === "admin") await this.needsPasswordFor(id, "admin");
  }
  async setName(id, name) { this.rows.get(id).name = name; }
  async acceptTerms(id, version, now) { Object.assign(this.rows.get(id), { terms_version: version, terms_accepted_at: now }); }
  async setHash(id, hash) { this.rows.get(id).code_hash = hash; }
  async setPassword(id, hash) { Object.assign(this.rows.get(id), { password_hash: hash, password_due: false }); }
  async passwordDue(id, due = true) { const r = this.rows.get(id); if (r && !r.shared) r.password_due = Boolean(due); }
  async touch(id, now) { const r = this.rows.get(id); r.last_used_at = now; r.uses += 1; }
  async remove(id) { this.rows.delete(id); this.grants?.delete(id); }
  async grantsFor(id) { return { ...(this.grants?.get(id) || {}) }; }
  async forgetTrip(tripId) { for (const g of this.grants?.values() || []) delete g[tripId]; }
  async peopleOn(tripId) {
    return [...(this.grants || new Map())].filter(([, g]) => g[tripId]).map(([id, g]) => ({ id, level: g[tripId] }));
  }
  async setGrant(id, tripId, level) {
    level = await this.capped(id, level);
    await this.needsPasswordFor(id, level);
    const g = { ...(this.grants?.get(id) || {}) };
    if (LEVEL_OK.has(level)) g[tripId] = level; else delete g[tripId];
    (this.grants ||= new Map()).set(id, g);
  }
  async setGrants(id, grants) {
    const shared = (await this.get(id))?.shared;
    for (const l of Object.values(grants)) await this.needsPasswordFor(id, l);
    (this.grants ||= new Map()).set(id, Object.fromEntries(Object.entries(grants).filter(([, l]) => LEVEL_OK.has(l)).map(([t, l]) => [t, shared ? "view" : l])));
  }
}
