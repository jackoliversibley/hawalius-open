// The Workers rate-limit binding's shape ({ limit({ key }) } → { success }), kept in memory: one server process.
export class RateLimiter {
  constructor({ limit = 10, period = 60 } = {}) { this.max = limit; this.ms = period * 1000; this.hits = new Map(); }
  async limit({ key }) {
    const now = Date.now();
    const w = this.hits.get(key);
    if (!w || now - w.start >= this.ms) { this.hits.set(key, { start: now, n: 1 }); this.sweep(now); return { success: true }; }
    w.n++;
    return { success: w.n <= this.max };
  }
  sweep(now) { if (this.hits.size > 10000) for (const [k, w] of this.hits) if (now - w.start >= this.ms) this.hits.delete(k); }
}
