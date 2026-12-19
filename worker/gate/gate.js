// The login code gate. The site is this app: signed out, "/" is the Login code page; signed in, it is the app.
// A code is one person (its id owns the trips they save); the admin code (ADMIN_CODE secret) opens
// /admin (but sees people's trips only with their permission, access.js), where login codes are made and managed. Codes are kept in D1, as HMACs only (codes.js).
//
//   /_gate/...               the pages' styles and logo, open to anyone
//   POST /, POST /logout     signing in and out
//   /admin...                login codes (admin only)
//   /account, POST /account/delete   a person's own account, where only they can delete it
//   anything else            the app, for anyone signed in (or the login page, a redirect to it, or a 401)
import { generateCode, hashCode, MAX_LENGTH, MIN_LENGTH, newId, normalise, sameText } from "./codes.js";
import { clearCookie, makeSession, readSession, sessionCookie } from "./session.js";
import { D1Store } from "./store.js";
import { allTrips, setTripLevel, SUPPORT_HOURS, tripAccess, tripAdmins, tripRoles } from "./access.js";
import { privacyPage, termsPage, TERMS_VERSION } from "./legal.js";
import { checkPassword, hashPassword, passwordProblem } from "./passwords.js";
import { SOURCE, accountDeletedPage, accountPage, tripPeoplePage, welcomePage, adminPage, adminTripsPage, codePage, loginPage, newCodePage, notFound, doc, signInsPage } from "./pages.js";
import { summariseSignIns } from "./signins.js";
import { deleteAuthor, deleteJournal } from "../journal.js";
import { isLocal } from "../auth.js";

const MIN_SECRET = 32;
// A password hash nobody's password matches, checked when an email is unknown (see login()).
const DUMMY_HASH = "pbkdf2-sha256$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const MIN_ADMIN_CODE = 12;

const redirect = (location, cookies = []) => {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 303, headers });
};

const notSetUp = () => doc("Not set up · Hawalius", '<main class="hw-narrow"><h1 class="ui-title">Not set up yet</h1><p class="ui-secondary hw-mt">The site owner needs to set SESSION_SECRET (32 or more characters) and ADMIN_CODE (12 or more): in .env on their own server, or as secrets on Cloudflare.</p></main>', 503);

export const storeOf = (env, deps = {}) => deps.store || (env.DB ? new D1Store(env.DB) : null);

// An IPv4 address, or the /64 an IPv6 address belongs to (one connection can rotate through its whole /64).
export function networkKey(ip) {
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

// The site-wide brake on guessing login codes. A typed code is checked against every code at once, and the limit of
// ten tries a minute is per network, so someone with thousands of addresses could otherwise try millions a day.
// Once the whole site has seen this many wrong tries in a few minutes, login codes pause until it calms down.
// Email and password, the admin code and people already signed in carry on as usual.
export const BRAKE = { wrong: 300, minutes: 10 };
export async function codesPaused(store, now = Date.now()) {
  if (!store?.wrongSince) return false;
  try { return (await store.wrongSince(now - BRAKE.minutes * 60000)) >= BRAKE.wrong; } catch { return false; }
}
// Guessing one person's password. The ten tries a minute are per network, so someone with many addresses could
// otherwise keep guessing at one account. After this many wrong passwords for an account in a few minutes, its
// password stops being checked until they are over (a login code from an admin still gets its owner in). A wrong
// try is logged against the account, never the password.
export const PASSWORD_LOCK = { wrong: 10, minutes: 15 };
export async function passwordLocked(store, id, now = Date.now()) {
  if (!id || !store?.wrongFor) return false;
  try { return (await store.wrongFor(id, now - PASSWORD_LOCK.minutes * 60000)) >= PASSWORD_LOCK.wrong; } catch { return false; }
}
export const LOCKED = `Too many wrong passwords for this account. Wait ${PASSWORD_LOCK.minutes} minutes and try again, or ask an admin for a new login code.`;
export const PAUSED = `Too many wrong codes have been tried on this site, so login codes are paused for up to ${BRAKE.minutes} minutes. Try again then, or sign in with your email and password.`;

// Every try goes in the sign-in log, with a keyed hash of the network (never the address) and the country.
export async function logTry(env, store, request, outcome, codeId = "") {
  if (!store?.logSignIn) return;
  try {
    const net = networkKey(request.headers.get("CF-Connecting-IP") || "unknown");
    await store.logSignIn({ at: Date.now(), code_id: codeId, outcome, net: (await hashCode(env.SESSION_SECRET, `net:${net}`)).slice(0, 16), country: String(request.cf?.country || request.headers.get("CF-IPCountry") || "").slice(0, 2).toUpperCase() });
  } catch {} // the log must never stop anyone signing in
}

// Where to go after signing in: a page on this site, never another site.
export function safeNext(value) {
  const v = String(value || "");
  if (!/^\/[A-Za-z0-9/_.~-]*$/.test(v) || v.startsWith("//") || v.includes("..") || v.startsWith("/api/")) return "";
  return v;
}

// Who is signed in, from the hw_session cookie: { id, name, admin } or null. A turned-off or deleted code is null
// at once, because the cookie only says who and the code is looked up on every request.
// The stamp a person's session carries (session.js): it changes with their login code, their password, or for the
// admin, the ADMIN_CODE, which ends their older sessions.
export async function stampFor(env, row) {
  if (row === "admin") return (await hashCode(env.SESSION_SECRET, `stamp:admin:${normalise(env.ADMIN_CODE)}`)).slice(0, 16);
  return (await hashCode(env.SESSION_SECRET, `stamp:${row.code_hash || ""}:${row.password_hash || ""}`)).slice(0, 16);
}

// Reads the session cookie and the person it names: { who, row } (row is null for the admin) or null.
export async function readSignedIn(request, env, store) {
  let row = null;
  const s = await readSession(env.SESSION_SECRET, request.headers.get("Cookie"), Date.now(), async (who) => {
    if (who === "admin") return stampFor(env, "admin");
    row = store && (await store.get(who));
    return row ? stampFor(env, row) : null;
  });
  return s ? { who: s.who, row } : null;
}

// A fresh session cookie for a person, stamped with their credentials as they are now.
export async function cookieFor(env, row, admin = row === "admin") {
  const who = row === "admin" ? "admin" : row.id;
  return sessionCookie(await makeSession(env.SESSION_SECRET, who, Date.now(), admin, await stampFor(env, row)), who, admin);
}

export async function sessionUser(request, env, deps = {}) {
  if (String(env.SESSION_SECRET || "").length < MIN_SECRET) return null;
  const store = storeOf(env, deps);
  const s = await readSignedIn(request, env, store);
  if (!s) return null;
  if (s.who === "admin") return { id: "admin", name: "Admin", admin: true };
  const c = s.row;
  if (!c || !c.active) return null;
  // A shared code is one account for everyone who has it, with no account to create: signing in is
  // agreeing to the Terms, as the login page says.
  if (c.shared) return { id: c.id, name: c.name || "Shared code", email: "", admin: false, shared: true, named: true, setUp: true };
  // A twin code (login_codes.person, migrations/0011) is the same account as its twin: id is the account, code the row.
  return { id: c.person || c.id, code: c.id, name: c.name || c.email || "New person", email: c.email || "", admin: c.role === "admin", named: Boolean(c.name), passwordDue: c.password_due, hasPassword: Boolean(c.password_hash), agreed: c.terms_version === TERMS_VERSION,
    setUp: Boolean(c.name) && c.terms_version === TERMS_VERSION && !c.password_due };
}


const sameOrigin = (request, url) => request.headers.get("Origin") === url.origin;
async function readForm(request) {
  try { return await request.formData(); } catch { return new FormData(); }
}

// Admins, and anyone who made a trip or is its Collaborator or Trip admin.
async function changesTrips(env, request, store, c) {
  if (c.role === "admin") return true;
  if (Object.values(await store.grantsFor(c.id)).some((l) => l === "edit" || l === "admin")) return true;
  return (await allTrips(env, request)).some((t) => t.owner === c.id);
}

// Two set-up mistakes that stop sign-in on your own server, said plainly instead of failing quietly.
// Plain http anywhere but this computer: browsers won't keep the session cookie, which is marked Secure.
const plainHttp = (request, url) => (url.protocol === "http:" && !isLocal(request)
  ? "This address is plain http, so your browser won't keep you signed in. Open the site over https, or on the server itself as http://localhost. If you run this site, see \"Host it\" in the README."
  : "");
// The page was opened at one address but the site thinks it lives at another: a proxy in front without PUBLIC_URL.
function wrongAddress(request, url) {
  let from;
  try { from = new URL(request.headers.get("Origin") || ""); } catch { return ""; }
  if (!/^https?:$/.test(from.protocol) || from.origin === url.origin) return "";
  return `You opened this site at ${from.origin}, but it thinks its address is ${url.origin}, so it can't sign you in. If you run this site, set PUBLIC_URL to the address people use (and TRUST_PROXY if it is behind a proxy): see "Host it" in the README.`;
}

async function login(request, env, store, url) {
  if (!sameOrigin(request, url)) return loginPage(wrongAddress(request, url) ? { notice: wrongAddress(request, url) } : { error: "Something went wrong. Please try again." }, 400);
  const form = await readForm(request);
  const next = safeNext(form.get("next"));
  const net = networkKey(request.headers.get("CF-Connecting-IP") || "unknown");
  const log = (outcome, codeId = "") => logTry(env, store, request, outcome, codeId);
  if (env.LOGIN_LIMIT) {
    const { success } = await env.LOGIN_LIMIT.limit({ key: net });
    if (!success) { await log("limited"); return loginPage({ error: "Too many tries. Wait a minute, then try again.", next }, 429); }
  }
  // Email and password: admins, Trip admins and Collaborators (passwords.js).
  if (form.has("email")) {
    const email = String(form.get("email") || "").trim().toLowerCase().slice(0, 254);
    const p = email && store && (await store.byEmail(email));
    // The same slow check runs whether or not the email is known, so timing doesn't say who has an account.
    const usable = p && p.active && !p.shared && p.password_hash;
    const locked = usable && (await passwordLocked(store, p.id));
    const checked = await checkPassword(String(form.get("password") || ""), usable && !locked ? p.password_hash : DUMMY_HASH);
    if (locked) { await log("limited", p.id); return loginPage({ error: LOCKED, next, email }, 429); }
    const good = usable && checked;
    if (!good) { await log("wrong", usable ? p.id : ""); return loginPage({ error: "That email and password don't match. Forgotten it? Ask an admin for a new code.", next, email }, 401); }
    await store.touch(p.id, Date.now());
    await log("ok", p.id);
    const isAdmin = p.role === "admin";
    return redirect(next && (isAdmin || !next.startsWith("/admin")) ? next : "/",
      [await cookieFor(env, p, isAdmin)]);
  }
  // Ticking Admin swaps in a password field (pages.js): the admin code is typed there, never shown on screen.
  const typed = normalise(form.get("admin") === "1" ? form.get("admin_code") : form.get("code"));
  const wrong = async () => { await log("wrong"); return loginPage({ error: "That code didn't work. Check it and try again.", next }, 401); };
  if (!typed) return wrong();
  if (String(env.ADMIN_CODE || "").length >= MIN_ADMIN_CODE && sameText(typed, normalise(env.ADMIN_CODE))) {
    await log("ok", "admin");
    return redirect(next || "/", [await cookieFor(env, "admin")]);
  }
  if (await codesPaused(store)) { await log("limited"); return loginPage({ error: PAUSED, next }, 429); }
  const c = store && (await store.byHash(await hashCode(env.SESSION_SECRET, typed)));
  if (!c || !c.active) return wrong();
  // A code for someone who can change trips is a one-time invite: they set a password next (/welcome).
  if (!c.shared && !c.password_due && (c.password_hash || (await changesTrips(env, request, store, c)))) await store.passwordDue(c.id);
  await store.touch(c.id, Date.now());
  await log("ok", c.id);
  const isAdmin = c.role === "admin";
  return redirect(next && (isAdmin || !next.startsWith("/admin")) ? next : "/",
    [await cookieFor(env, await store.get(c.id), isAdmin)]);
}

export function codeProblem(env, raw) {
  const typed = normalise(raw);
  if (!/^[a-z0-9]+$/.test(typed)) return "Use letters and numbers only (spaces and hyphens are fine).";
  if (typed.length < MIN_LENGTH) return `Make the code at least ${MIN_LENGTH} letters or numbers long.`;
  if (typed.length > MAX_LENGTH) return `Keep the code under ${MAX_LENGTH} characters.`;
  if (env.ADMIN_CODE && sameText(typed, normalise(env.ADMIN_CODE))) return "That's the admin code. Pick another.";
  return "";
}

export const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[a-z]{2,}$/i;
const fieldsOf = (form) => ({
  name: String(form.get("name") || "").trim().slice(0, 80),
  email: String(form.get("email") || "").trim().toLowerCase().slice(0, 254),
  role: form.get("role") === "admin" ? "admin" : "user",
  note: String(form.get("note") || "").trim().slice(0, 200),
  active: form.get("active") === "1",
});

// The trips on a code's page: only those the signed-in admin can see themselves (site admins don't see people's
// trips), each with this code's level; the rest are only counted.
async function tripsFor(env, request, store, id, viewer) {
  const [trips, grants, can] = await Promise.all([allTrips(env, request), store.grantsFor(id), tripAccess(env, viewer, { store })]);
  const shown = trips.filter((t) => can(t.id, t.owner)).map((t) => ({ ...t, level: grants[t.id] || "" }));
  const hidden = trips.filter((t) => !can(t.id, t.owner) && (grants[t.id] || t.owner === id)).length;
  return Object.assign(shown, { hidden });
}

async function admin(request, env, store, url, path, user) {
  const get = request.method === "GET" || request.method === "HEAD";
  if (!get && !sameOrigin(request, url)) return redirect("/admin");
  if (path === "/admin" && get) {
    const now = Date.now();
    const open = await store.supportOpen(now);
    const support = (await allTrips(env, request)).filter((t) => open[t.id]).map((t) => ({ id: t.id, title: t.title, until: open[t.id] }));
    return adminPage(await store.list(), { notice: url.searchParams.has("deleted") ? "Code deleted." : "", support }, now);
  }
  if (path === "/admin/trips" && get) {
    // Only trips the admin can see themselves (built-in, ones they're on, ones open for support); the rest are counted.
    const now = Date.now();
    const [trips, can, role, open, codes] = await Promise.all([allTrips(env, request), tripAccess(env, user, { store }), tripRoles(env, user, { store }), store.supportOpen(now), store.list()]);
    const names = Object.fromEntries(codes.map((c) => [c.id, c.name || c.email || "Someone"]));
    const shown = await Promise.all(trips.filter((t) => can(t.id, t.owner)).map(async (t) => ({
      ...t, maker: t.owner === "admin" ? "" : names[t.owner] || "Someone", people: (await store.peopleOn(t.id)).length,
      support: open[t.id] || 0, manage: role(t.id, t.owner) === "admin",
    })));
    const q = String(url.searchParams.get("q") || "").trim().slice(0, 80);
    const show = url.searchParams.get("show") === "support" ? "support" : "all";
    const sort = url.searchParams.get("sort") === "name" ? "name" : "recent";
    return adminTripsPage(shown, { q, show, sort, hidden: trips.length - shown.length }, now);
  }
  if (path === "/admin/sign-ins" && get) {
    const now = Date.now();
    return signInsPage(summariseSignIns(await store.signIns(now - 30 * 864e5), await store.list(), now), now);
  }

  if (path === "/admin/new") {
    if (get) return newCodePage({ code: generateCode() });
    const form = await readForm(request);
    const f = fieldsOf(form);
    const code = String(form.get("code") || "").trim();
    const shared = form.get("shared") === "1";
    const again = (error) => newCodePage({ ...f, code, shared, risks: form.get("risks") === "1", error }, 400);
    if (shared) {
      // A shared code: no email, the admin names it, and anyone they send it to signs in as it.
      if (!f.name) return again("Give the shared code a name, like \"Family\".");
      if (form.get("risks") !== "1") return again("Tick \"I understand the risks\" to make a shared code, or add them by email instead.");
      const problem = codeProblem(env, code);
      if (problem) return again(problem);
      const row = { id: newId(), name: f.name, email: "", role: "user", note: f.note, shared: true, code_hash: await hashCode(env.SESSION_SECRET, code), created_at: Date.now() };
      try { await store.insert(row); } catch { return again("That code is already in use. Pick another."); }
      return codePage(await store.get(row.id), { revealed: code, trips: await tripsFor(env, request, store, row.id, user) }, Date.now(), 201);
    }
    // Admins add people by email only; each person sets their own name when they first sign in.
    if (!f.email) return again("Add their email.");
    if (!EMAIL.test(f.email)) return again("That email doesn't look right.");
    const problem = codeProblem(env, code);
    if (problem) return again(problem);
    const row = { id: newId(), name: "", email: f.email, role: f.role, note: f.note, code_hash: await hashCode(env.SESSION_SECRET, code), created_at: Date.now() };
    if (f.email && (await store.byEmail(f.email))) return again("Someone already has that email.");
    try { await store.insert(row); } catch { return again("That code is already in use. Pick another."); }
    return codePage(await store.get(row.id), { revealed: code, trips: await tripsFor(env, request, store, row.id, user) }, Date.now(), 201);
  }

  const m = path.match(/^\/admin\/c\/([A-Za-z0-9_-]{1,40})(\/new-code|\/delete)?$/);
  const c = m && (await store.get(m[1]));
  if (!c) return notFound();
  const action = m[2] || "";
  if (action === "" && get) {
    const now = Date.now();
    const mine = (await store.signIns(now - 30 * 864e5)).filter((e) => e.code_id === c.id);
    const activity = summariseSignIns(mine, [c], now).people[0] || null;
    return codePage(c, { notice: url.searchParams.has("saved") ? "Saved." : "", trips: await tripsFor(env, request, store, c.id, user), activity }, now);
  }
  if (action === "" && request.method === "POST") {
    const form = await readForm(request);
    const given = fieldsOf(form);
    // Only a person sets their own name. A shared code's name is the admin's, and it never has an email.
    const f = c.shared ? { ...given, name: given.name || c.name, email: "", role: "user" } : { ...given, name: c.name };
    const bad = async (error) => codePage({ ...c, ...f }, { error, trips: await tripsFor(env, request, store, c.id, user) }, Date.now(), 400);
    if (!f.email && c.email) return bad("Keep an email for them.");
    if (f.email && !EMAIL.test(f.email)) return bad("That email doesn't look right.");
    const other = f.email && (await store.byEmail(f.email));
    if (other && other.id !== c.id) return bad("Someone else already has that email.");
    await store.update(c.id, f);
    // Only trips this admin can see can be changed here; their grants on other trips are kept as they are.
    const can = await tripAccess(env, user, { store });
    const trips = (await allTrips(env, request)).filter((t) => can(t.id, t.owner));
    const made = new Map(trips.filter((t) => t.owner === c.id).map((t) => [t.id, t]));
    const known = new Set(trips.map((t) => t.id));
    const before = await store.grantsFor(c.id);
    const grants = Object.fromEntries(Object.entries(before).filter(([t]) => !known.has(t) || made.has(t)));
    for (const [k, v] of form.entries()) if (k.startsWith("trip:") && known.has(k.slice(5)) && !made.has(k.slice(5))) grants[k.slice(5)] = String(v);
    const kept = Object.fromEntries(Object.entries(before).filter(([t]) => made.has(t)));
    await store.setGrants(c.id, grants);
    // Trips they made: the same as anyone's, except that taking them off passes the trip to another Trip admin.
    for (const [id, t] of made) {
      if (!form.has(`trip:${id}`)) continue;
      const want = String(form.get(`trip:${id}`));
      if ((kept[id] || "admin") === want) continue;
      const problem = await setTripLevel(env, store, t, c.id, want);
      if (problem) return bad(`${t.title}: ${problem}`);
    }
    return redirect(`/admin/c/${c.id}?saved=1`);
  }
  if (action === "/new-code" && request.method === "POST") {
    const code = generateCode();
    await store.setHash(c.id, await hashCode(env.SESSION_SECRET, code));
    return codePage(c, { revealed: code, notice: "The old code no longer works.", trips: await tripsFor(env, request, store, c.id, user) });
  }
  // Admins never delete people: they take them off trips or turn their code off. People delete their own account.
  return notFound();
}

// A trip's admins let site admins in for support, for SUPPORT_HOURS, or end that early (POST /trip/<id>/support).
async function tripSupport(request, env, store, user, url, tripId) {
  const trip = (await allTrips(env, request)).find((t) => t.id === tripId);
  const role = trip && (await tripRoles(env, user, { store }))(trip.id, trip.owner);
  if (role !== "admin" || request.method !== "POST" || !sameOrigin(request, url)) return notFound();
  const form = await readForm(request);
  const now = Date.now();
  if (form.get("support") !== "allow") { await store.endSupport(trip.id, now); return redirect(`/trip/${trip.id}/people?support=1`); }
  // Letting them in takes a written reason and the person's own login code typed again.
  const reason = String(form.get("reason") || "").trim().replace(/\s+/g, " ").slice(0, 500);
  const again = async (error) => (await tripPeople(new Request(url.origin + `/trip/${trip.id}/people`, { headers: request.headers }), env, store, user, url, trip.id, false, { error, reason }));
  if (reason.length < 5) return again("Say why site admins need to see this trip.");
  if (env.LOGIN_LIMIT) {
    const { success } = await env.LOGIN_LIMIT.limit({ key: networkKey(request.headers.get("CF-Connecting-IP") || "unknown") });
    if (!success) return again("Too many tries. Wait a minute, then try again.");
  }
  const typed = normalise(form.get("code"));
  const me = user.id === "admin" ? null : await store.get(user.code || user.id);
  // Their password if they have one (passwords.js), otherwise their login code.
  const ok = user.id === "admin"
    ? typed && sameText(typed, normalise(env.ADMIN_CODE))
    : me && (me.password_hash ? await checkPassword(String(form.get("code") || ""), me.password_hash) : typed && sameText(await hashCode(env.SESSION_SECRET, typed), me.code_hash));
  if (!ok) return again(me?.password_hash ? "That isn't your password. Type it again to confirm." : "That isn't your login code. Type it again to confirm.");
  await store.allowSupport(trip.id, user.id, now, now + SUPPORT_HOURS * 3600e3, reason);
  return redirect(`/trip/${trip.id}/people?support=1`);
}

// A trip's people, for anyone who is an admin of that trip: the site's admins, its owner and its trip admins.
async function tripPeople(request, env, store, user, url, tripId, adding, supportProblem = null) {
  const trip = (await allTrips(env, request)).find((t) => t.id === tripId);
  const role = trip && (await tripRoles(env, user, { store }))(trip.id, trip.owner);
  if (role !== "admin") return notFound();
  const get = request.method === "GET" || request.method === "HEAD";
  if (!get && !sameOrigin(request, url)) return redirect(url.pathname);
  const base = `/trip/${trip.id}/people`;
  const show = async (extra = {}, status = 200) => {
    const list = [];
    const on = await store.peopleOn(trip.id);
    // Whoever made the trip is listed like anyone else: a Trip admin unless someone changed that.
    if (trip.owner && trip.owner !== "admin" && !on.some((p) => p.id === trip.owner)) on.push({ id: trip.owner, level: "admin", maker: true });
    for (const { id, level } of on) {
      const c = await store.get(id);
      if (c) list.push({ id, level, shared: Boolean(c.shared), label: c.name || c.email || "New person", sub: [id === trip.owner ? "Made this trip" : "", c.shared ? "Shared code, Viewer only" : c.name ? c.email : "Not signed in yet", c.active ? "" : "Off"].filter(Boolean).join(" · ") });
    }
    list.sort((a, b) => a.label.localeCompare(b.label));
    const now = Date.now();
    const history = await Promise.all((await store.supportHistory(trip.id)).map(async (h) => ({ ...h, by: h.granted_by === "admin" ? "Admin" : (await store.get(h.granted_by))?.name || "Someone" })));
    return tripPeoplePage(trip, list, { builtIn: trip.owner === "admin", support: { until: (await store.supportOpen(now))[trip.id] || 0, history, now }, ...extra }, status);
  };
  if (supportProblem) return show({ supportError: supportProblem.error, supportReason: supportProblem.reason }, 400);
  if (get && !adding) return show({ notice: url.searchParams.has("saved") ? "Saved." : url.searchParams.has("support") ? "Done." : "" });
  if (request.method !== "POST") return redirect(base);
  const form = await readForm(request);
  if (!adding) {
    const ids = (await store.peopleOn(trip.id)).map((p) => p.id);
    if (trip.owner && trip.owner !== "admin" && !ids.includes(trip.owner)) ids.push(trip.owner);
    // Trip admins last, so taking several people off at once never leaves the trip without one along the way.
    const changes = ids.filter((id) => form.has(`p:${id}`)).map((id) => [id, String(form.get(`p:${id}`))]).sort((a, b) => (a[1] === "admin") - (b[1] === "admin")).reverse();
    for (const [id, level] of changes) {
      const problem = await setTripLevel(env, store, (await allTrips(env, request)).find((t) => t.id === trip.id), id, level);
      if (problem) return show({ error: problem }, 400);
    }
    return redirect(`${base}?saved=1`);
  }
  // Adding by email: someone already on Hawalius is given the trip; someone new gets a login code, shown once.
  const email = String(form.get("email") || "").trim().toLowerCase().slice(0, 254);
  const level = ["view", "edit", "admin"].includes(form.get("level")) ? String(form.get("level")) : "view";
  if (!EMAIL.test(email)) return show({ error: "That email doesn't look right.", email }, 400);
  let c = await store.byEmail(email);
  let revealed = null;
  if (!c) {
    const code = generateCode();
    c = { id: newId(), name: "", email, role: "user", note: `Added to ${trip.title} by ${user.name}`, code_hash: await hashCode(env.SESSION_SECRET, code), created_at: Date.now() };
    await store.insert(c);
    revealed = { email, code };
  }
  const problem = await setTripLevel(env, store, trip, c.id, level);
  if (problem) return show({ error: problem, email }, 400);
  return revealed ? show({ revealed }, 201) : redirect(`${base}?saved=1`);
}

// Every key under a prefix in R2, page by page.
async function keysUnder(bucket, prefix) {
  const keys = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix, cursor });
    keys.push(...(page.objects || []).map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

// What deleting an account would do to the trips the person made: passed to another Trip admin, or deleted.
async function accountPlan(env, store, user) {
  const plan = { passed: [], deleted: [] };
  if (!env.MEDIA) return plan;
  for (const key of await keysUnder(env.MEDIA, "trips/")) {
    const rec = await (await env.MEDIA.get(key))?.json().catch(() => null);
    if (!rec || rec.owner !== user.id || !rec.trip?.id) continue;
    const heir = (await tripAdmins(store, { id: rec.trip.id, owner: user.id })).find((id) => id !== user.id);
    const h = heir && (await store.get(heir));
    if (h) plan.passed.push({ title: rec.trip.title || rec.trip.id, to: h.name || h.email });
    else plan.deleted.push(rec.trip.title || rec.trip.id);
  }
  return plan;
}

// A person deleting their own account: their row and grants, the trips they made and those trips' photos and
// journals, and every journal entry they wrote.
async function deleteAccount(request, env, store, user) {
  const typed = String((await readForm(request)).get("confirm") || "").trim().toLowerCase();
  if (typed !== user.name.trim().toLowerCase()) return accountPage(user, { error: `Type ${user.name} exactly to delete your account.`, plan: await accountPlan(env, store, user) }, 400);
  // A twin code (migrations/0011) shares its account: deleting it takes away only this code, never the shared trips.
  if (user.code && (await store.list()).some((r) => r.id !== user.code && (r.person || r.id) === user.id)) {
    await store.remove(user.code);
    const res = accountDeletedPage();
    res.headers.append("Set-Cookie", clearCookie());
    return res;
  }
  if (env.MEDIA) {
    for (const key of await keysUnder(env.MEDIA, "trips/")) {
      const rec = await (await env.MEDIA.get(key))?.json().catch(() => null);
      if (!rec || rec.owner !== user.id || !rec.trip?.id) continue;
      // A trip with another Trip admin is passed to them; only a trip nobody else manages is deleted.
      const heir = (await tripAdmins(store, { id: rec.trip.id, owner: user.id })).find((id) => id !== user.id);
      if (heir) {
        rec.owner = heir;
        await store.setGrant(heir, rec.trip.id, "admin");
        await env.MEDIA.put(key, JSON.stringify(rec), { httpMetadata: { contentType: "application/json" } });
        continue;
      }
      const photos = await keysUnder(env.MEDIA, `photos/${rec.trip.id}/`);
      for (let i = 0; i < photos.length; i += 1000) await env.MEDIA.delete(photos.slice(i, i + 1000));
      await deleteJournal(env, rec.trip.id);
      await env.MEDIA.delete(key);
      await store.forgetTrip?.(rec.trip.id);
    }
    // Everything they wrote in any trip's private journal goes too, shared with Trip admins or not.
    await deleteAuthor(env, user.id);
    // And their own things: the countries they've been to (api/me/countries).
    const own = await keysUnder(env.MEDIA, `people/${user.id}/`);
    if (own.length) await env.MEDIA.delete(own);
  }
  await store.remove(user.code || user.id);
  const res = accountDeletedPage();
  res.headers.append("Set-Cookie", clearCookie());
  return res;
}

// Runs before the app. Returns a Response when the gate answers the request itself, or null to let the app answer.
export async function gate(request, env, user, deps = {}) {
  if (env.SOURCE_URL && /^https:\/\//.test(env.SOURCE_URL)) SOURCE.url = env.SOURCE_URL;
  const url = new URL(request.url);
  const path = url.pathname;
  const get = request.method === "GET" || request.method === "HEAD";

  if (path.startsWith("/_gate/")) return env.ASSETS.fetch(request);
  // Built-in trip data: read by the Worker (env.ASSETS), filtered by access in /api/trips, never fetched directly.
  if (path.startsWith("/_data/")) return new Response("Not found", { status: 404 });
  if (path === "/terms") return termsPage(env);
  if (path === "/privacy") return privacyPage(env);
  if (env.DEV_USER && user?.id === env.DEV_USER && isLocal(request)) return null; // local development: one pretend user, no codes
  if (String(env.SESSION_SECRET || "").length < MIN_SECRET) return notSetUp();
  const store = storeOf(env, deps);

  if (path === "/" && request.method === "POST") return login(request, env, store, url);
  if (path === "/logout") return request.method === "POST" && sameOrigin(request, url) ? redirect("/", [clearCookie()]) : redirect("/");
  // Signing up: the first time someone signs in they choose the name others will see and agree to the Terms and the
  // Privacy Policy. When TERMS_VERSION changes, everyone is asked to agree again (their name is kept).
  if (path === "/welcome") {
    if (!user || user.setUp !== false) return redirect("/");
    if (get) return welcomePage(user);
    if (request.method !== "POST" || !sameOrigin(request, url)) return redirect("/welcome");
    const form = await readForm(request);
    const name = user.named ? user.name : String(form.get("name") || "").trim().replace(/\s+/g, " ").slice(0, 80);
    if (!name) return welcomePage(user, { error: "Add your name." }, 400);
    const agreed = (await store.get(user.code || user.id))?.terms_version === TERMS_VERSION;
    if (!agreed && form.get("agree") !== "1") return welcomePage(user, { error: "Tick the box to agree to the Terms and the Privacy Policy.", name }, 400);
    if (user.passwordDue) {
      const password = String(form.get("password") || "");
      const problem = passwordProblem(password, { email: user.email, name });
      if (problem) return welcomePage(user, { error: problem, name }, 400);
      if (password !== String(form.get("password2") || "")) return welcomePage(user, { error: "The two passwords don't match.", name }, 400);
      await store.setPassword((user.code || user.id), await hashPassword(password));
      // The code they came in with was a one-time invite: it stops working now.
      await store.setHash((user.code || user.id), await hashCode(env.SESSION_SECRET, `${generateCode()}${newId()}${newId()}`));
    }
    if (!user.named) await store.setName((user.code || user.id), name);
    if (!agreed) await store.acceptTerms((user.code || user.id), TERMS_VERSION, Date.now());
    // A new password ends older sessions (session.js), so this one is made again with it.
    return redirect(safeNext(form.get("next")) || "/", user.passwordDue ? [await cookieFor(env, await store.get(user.code || user.id), user.admin)] : []);
  }
  if (user && user.setUp === false && get && !path.startsWith("/api/") && !path.startsWith("/photos/") && path !== "/account"
    && path !== "/terms" && path !== "/privacy" && (request.headers.get("Accept") || "").includes("text/html")) return redirect(`/welcome`);
  const support = path.match(/^\/trip\/([a-z0-9-]{1,64})\/support$/);
  if (support) {
    if (!user) return redirect(`/?next=${encodeURIComponent(path)}`);
    if (!store) return notFound();
    return tripSupport(request, env, store, user, url, support[1]);
  }
  const people = path.match(/^\/trip\/([a-z0-9-]{1,64})\/people(\/add)?$/);
  if (people) {
    if (!user) return redirect(`/?next=${encodeURIComponent(path)}`);
    if (!store) return notFound();
    return tripPeople(request, env, store, user, url, people[1], people[2] === "/add");
  }
  if (path === "/account" || path === "/account/delete" || path === "/account/password") {
    if (!user) return redirect(`/?next=${encodeURIComponent("/account")}`);
    if (!store || user.id === "admin" || user.shared) return redirect("/"); // the ADMIN_CODE and shared codes are not anyone's own account
    if (get && path === "/account") return accountPage(user, { notice: url.searchParams.has("saved") ? "Saved." : "", plan: await accountPlan(env, store, user) });
    if (request.method === "POST" && path === "/account/password" && sameOrigin(request, url)) {
      const form = await readForm(request);
      const me = await store.get(user.code || user.id);
      const bad = async (pwError) => accountPage(user, { pwError, plan: await accountPlan(env, store, user) }, 400);
      if (!me.password_hash || !(await checkPassword(String(form.get("current") || ""), me.password_hash))) return bad("That isn't your current password.");
      const next = String(form.get("password") || "");
      const problem = passwordProblem(next, { email: me.email, name: me.name });
      if (problem) return bad(problem);
      if (next !== String(form.get("password2") || "")) return bad("The two new passwords don't match.");
      await store.setPassword((user.code || user.id), await hashPassword(next));
      // Connected apps (MCP) signed in with the old password stop working: their grants are tied to this hash.
      await store.setHash((user.code || user.id), await hashCode(env.SESSION_SECRET, `${generateCode()}${newId()}${newId()}`));
      // Every other session ends with the old password (session.js); this one carries on.
      return redirect("/account?saved=1", [await cookieFor(env, await store.get(user.code || user.id), user.admin)]);
    }
    if (request.method === "POST" && path === "/account" && sameOrigin(request, url)) {
      const name = String((await readForm(request)).get("name") || "").trim().replace(/\s+/g, " ").slice(0, 80);
      if (!name) return accountPage(user, { error: "Add your name.", plan: await accountPlan(env, store, user) }, 400);
      await store.setName((user.code || user.id), name);
      return redirect("/account?saved=1");
    }
    if (request.method === "POST" && path === "/account/delete" && sameOrigin(request, url)) return deleteAccount(request, env, store, user);
    return redirect("/account");
  }
  if (path === "/admin" || path.startsWith("/admin/")) {
    if (!user) return redirect(`/?next=${encodeURIComponent(path)}`);
    if (!user.admin) return redirect("/");
    return admin(request, env, store, url, path, user);
  }
  if (user) return null;
  if (path.startsWith("/api/")) return null; // the API answers 401 itself
  if (path === "/" && get) return loginPage({ next: safeNext(url.searchParams.get("next")), notice: plainHttp(request, url) });
  if (get && (request.headers.get("Accept") || "").includes("text/html")) return redirect(`/?next=${encodeURIComponent(path)}`);
  return new Response("Enter your login code at /", { status: 401, headers: { "Cache-Control": "no-store" } });
}
