// The sign-in log, summed up for admins at /admin/sign-ins: how many sign-ins, from how many networks and countries,
// and anything that looks odd. Networks are keyed hashes (sign_ins.net), so this counts them but never shows one.

const DAY = 864e5;
// One code used from this many countries, or this many networks, in 30 days is worth a look (a shared code, or a
// code that has got out).
export const FLAG_COUNTRIES = 3;
export const FLAG_NETWORKS = 6;
export const FLAG_WRONG_PER_HOUR = 20;

function sum(events) {
  const ok = events.filter((e) => e.outcome === "ok");
  return {
    ok: ok.length,
    wrong: events.filter((e) => e.outcome === "wrong").length,
    limited: events.filter((e) => e.outcome === "limited").length,
    networks: new Set(ok.map((e) => e.net).filter(Boolean)).size,
    countries: new Set(ok.map((e) => e.country).filter(Boolean)).size,
  };
}

export function summariseSignIns(events, codes, now = Date.now()) {
  const within = (ms) => events.filter((e) => e.at >= now - ms);
  const windows = [["Last 24 hours", DAY], ["Last 7 days", 7 * DAY], ["Last 30 days", 30 * DAY]].map(([label, ms]) => ({ label, ...sum(within(ms)) }));

  const byCountry = new Map();
  for (const e of events) {
    const k = e.country || "";
    const c = byCountry.get(k) || { country: k, ok: 0, failed: 0 };
    if (e.outcome === "ok") c.ok++; else c.failed++;
    byCountry.set(k, c);
  }
  const countries = [...byCountry.values()].sort((a, b) => (b.ok + b.failed) - (a.ok + a.failed));

  const names = new Map(codes.map((c) => [c.id, c]));
  const byCode = new Map();
  for (const e of events) {
    if (e.outcome !== "ok" || !e.code_id) continue;
    const p = byCode.get(e.code_id) || { id: e.code_id, signIns: 0, nets: new Set(), countries: new Set(), last: 0 };
    p.signIns++;
    if (e.net) p.nets.add(e.net);
    if (e.country) p.countries.add(e.country);
    p.last = Math.max(p.last, e.at);
    byCode.set(e.code_id, p);
  }
  const people = [...byCode.values()].map((p) => {
    const c = names.get(p.id);
    const flags = [];
    if (p.countries.size >= FLAG_COUNTRIES) flags.push(`${p.countries.size} countries`);
    if (p.nets.size >= FLAG_NETWORKS) flags.push(`${p.nets.size} networks`);
    return {
      id: p.id, name: p.id === "admin" ? "Admin code" : c ? (c.name || c.email || "New person") : "Deleted",
      shared: Boolean(c?.shared), signIns: p.signIns, networks: p.nets.size, countries: [...p.countries].sort(), last: p.last, flags,
    };
  }).sort((a, b) => (b.flags.length - a.flags.length) || (b.signIns - a.signIns));

  const alerts = [];
  const wrongHour = within(3600e3).filter((e) => e.outcome === "wrong").length;
  if (wrongHour >= FLAG_WRONG_PER_HOUR) alerts.push(`${wrongHour} wrong codes in the last hour.`);
  const limited = windows[0].limited;
  if (limited) alerts.push(`${limited} tr${limited === 1 ? "y was" : "ies were"} blocked for going too fast in the last 24 hours.`);
  const flagged = people.filter((p) => p.flags.length).length;
  if (flagged) alerts.push(`${flagged} code${flagged === 1 ? " was" : "s were"} used from an unusual number of places.`);
  return { windows, countries, people, alerts };
}

// "GB" as "United Kingdom", in British English.
let regions;
export function countryName(code) {
  if (!code || code === "XX" || code === "T1") return code === "T1" ? "Tor" : "Unknown";
  try { regions ||= new Intl.DisplayNames(["en-GB"], { type: "region" }); return regions.of(code) || code; } catch { return code; }
}
