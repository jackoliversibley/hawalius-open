// Connecting Hawalius to Claude, or any other MCP client, with OAuth 2.1. The client registers itself
// (/oauth/register), sends the person to /oauth/authorize, where they type their email and password (or just press
// Allow if they are signed in with a password), and swaps the code it gets back for tokens at /oauth/token (PKCE, S256 only).
// Who may connect: anyone with an account (email and password; a login code alone isn't enough),
// and the ADMIN_CODE where a host still sets one. Everyone but admins sees only the trips they own or may edit (worker/mcp/tools.js hides View-only trips).
// ADMIN_ONLY = true would let only admins in. Everything below already works
// per login code, with the same View or Edit access as the app, so opening it to everyone is ADMIN_ONLY = false.
// A token stops working as soon as its code is turned off, deleted or replaced (or ADMIN_CODE changes). Codes and
// tokens are stored only as HMACs (oauth_* tables in D1).
//
//   /.well-known/oauth-protected-resource[/mcp]   which server issues tokens for /mcp (RFC 9728)
//   /.well-known/oauth-authorization-server       the endpoints below (RFC 8414)
//   POST /oauth/register                          dynamic client registration (RFC 7591)
//   GET|POST /oauth/authorize                     the "Connect to Hawalius" page
//   POST /oauth/token                             authorization_code and refresh_token grants
import { checkPassword } from "../gate/passwords.js";
import { hmacHex, normalise, sameText } from "../gate/codes.js";
import { codesPaused, logTry, networkKey, PAUSED, LOCKED, passwordLocked, readSignedIn, storeOf } from "../gate/gate.js";
import { doc, esc, HTML_HEADERS } from "../gate/pages.js";
import { D1OAuthStore } from "./store.js";

export const ACCESS_SECONDS = 3600;
export const REFRESH_DAYS = 30;
const CODE_SECONDS = 600;
const MIN_SECRET = 32;
const MIN_ADMIN_CODE = 12;
export const ADMIN_ONLY = false;
// An admin is the ADMIN_CODE, or any login code with the admin role (a column the login codes are getting: either
// role = "admin" or admin = 1). There will be more admins in time, so nothing here assumes there is only one.
export const isAdminCode = (c) => !!c && (c.role === "admin" || c.admin === true || c.admin === 1);

export const oauthStoreOf = (env, deps = {}) => deps.oauth || (env.DB ? new D1OAuthStore(env.DB) : null);

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id" };
export const cors = (res) => { for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v); return res; };
const json = (body, status = 200, extra = {}) => cors(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...extra } }));
const oauthError = (error, description, status = 400) => json({ error, error_description: description }, status);

const random = (bytes = 32) => {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const tokenHash = (env, token) => hmacHex(env.SESSION_SECRET, `oauth:${token}`);
const adminHash = (env) => hmacHex(env.SESSION_SECRET, `admin:${normalise(env.ADMIN_CODE)}`);
const ready = (env) => String(env.SESSION_SECRET || "").length >= MIN_SECRET;

async function s256(verifier) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function metadata(origin) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: ["trips"],
    service_documentation: `${origin}/`,
  };
}

// A redirect back to the client: https anywhere, or http only to this computer (Claude Code and other local tools).
export function goodRedirect(uri) {
  let u;
  try { u = new URL(uri); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
}

async function register(request, env, store) {
  if (env.LOGIN_LIMIT) {
    const { success } = await env.LOGIN_LIMIT.limit({ key: `register:${networkKey(request.headers.get("CF-Connecting-IP") || "unknown")}` });
    if (!success) return oauthError("slow_down", "Too many registrations; wait a minute", 429);
  }
  let body;
  try { body = await request.json(); } catch { return oauthError("invalid_client_metadata", "Send the client's details as JSON"); }
  const uris = body?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every((u) => typeof u === "string" && u.length <= 500 && goodRedirect(u))) {
    return oauthError("invalid_redirect_uri", "redirect_uris must be https addresses (or http on localhost)");
  }
  const method = body.token_endpoint_auth_method || "none";
  if (!["none", "client_secret_post", "client_secret_basic"].includes(method)) return oauthError("invalid_client_metadata", "Unsupported token_endpoint_auth_method");
  const name = String(body.client_name || "").trim().slice(0, 80);
  const id = `hwc_${random(18)}`;
  const secret = method === "none" ? null : `hws_${random(32)}`;
  const now = Date.now();
  await store.addClient({ id, name, redirect_uris: uris, secret_hash: secret ? await tokenHash(env, secret) : null, created_at: now });
  return json({
    client_id: id, client_id_issued_at: Math.floor(now / 1000), client_name: name, redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: method,
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
  }, 201);
}

// The authorisation request, checked. Returns { client, params } or { error } (shown on the page: never redirect to
// an address that isn't the client's own).
async function authRequest(store, p) {
  const client = p.client_id && (await store.getClient(String(p.client_id)));
  if (!client) return { error: "This app isn't registered with Hawalius. Try connecting again from the app." };
  if (!client.redirect_uris.includes(p.redirect_uri)) return { error: "This app asked to come back to an address it didn't register." };
  if (p.response_type !== "code") return { error: "This app asked for something Hawalius doesn't offer (response_type must be code)." };
  if (!p.code_challenge || p.code_challenge_method !== "S256") return { error: "This app must use PKCE (S256)." };
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) return { error: "This app sent a malformed code challenge." };
  return { client, params: { client_id: client.id, redirect_uri: p.redirect_uri, state: p.state || "", code_challenge: p.code_challenge, code_challenge_method: "S256", scope: p.scope || "", resource: p.resource || "" } };
}

function consentPage({ client, params, signedIn, error = "" }, status = 200) {
  const name = client.name || "An app";
  const hidden = Object.entries(params).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
  const host = (() => { try { return new URL(params.redirect_uri).host; } catch { return ""; } })();
  const res = doc("Connect · Hawalius", `<main class="hw-narrow">
<header class="ui-page-head">
<p class="hw-wordmark"><picture><source srcset="/_gate/logo-dark.svg" media="(prefers-color-scheme: dark)"><img src="/_gate/logo.svg" width="28" height="28" alt=""></picture><span>Hawalius</span></p>
<h1 class="ui-large-title">Connect ${esc(name)}</h1>
<p class="ui-secondary">${esc(name)} (${esc(host)}) wants to open your trips: see your photos and stories, and change the trips you may edit. ${ADMIN_ONLY ? "Only admins can connect for now." : "Sign in with your Hawalius account (email and password); a login code alone can't connect. It sees the trips you own or may edit, not ones you can only view."}</p>
</header>
<form class="hw-form" method="POST" action="/oauth/authorize">
${hidden}
${signedIn ? "" : `<label class="ui-section-label hw-flush" for="email">Your email</label>
<input class="ui-input" id="email" name="email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" autofocus>
<label class="ui-section-label hw-flush" for="code">Your password</label>
<input class="ui-input" id="code" name="code" type="password" autocomplete="current-password" autocapitalize="none" spellcheck="false"${error ? ' aria-describedby="code-error"' : ""}>`}
${error ? `<p class="hw-error" id="code-error" role="alert">${esc(error)}</p>` : ""}
<button class="ui-button ui-button--primary" type="submit" name="allow" value="1">Allow</button>
<button class="ui-button ui-button--text" type="submit" name="allow" value="0">Cancel</button>
</form>
</main>`, status);
  // The form's answer redirects to the app, so the page may send forms there too (form-action covers redirects).
  let origin = "";
  try { origin = new URL(params.redirect_uri).origin; } catch {}
  res.headers.set("Content-Security-Policy", HTML_HEADERS["Content-Security-Policy"].replace("form-action 'self'", `form-action 'self' ${origin}`));
  return res;
}

const errorPage = (message, status = 400) => doc("Can't connect · Hawalius", `<main class="hw-narrow"><h1 class="ui-title">Can't connect</h1><p class="ui-secondary hw-mt">${esc(message)}</p></main>`, status);

const back = (params, extra) => {
  const u = new URL(params.redirect_uri);
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
  if (params.state) u.searchParams.set("state", params.state);
  return new Response(null, { status: 302, headers: { Location: u.toString(), "Cache-Control": "no-store" } });
};

// Who this login code is, as the grant records it: { who, code_hash } or null.
async function identify(env, codes, typed, paused = false) {
  if (!typed) return null;
  if (String(env.ADMIN_CODE || "").length >= MIN_ADMIN_CODE && sameText(typed, normalise(env.ADMIN_CODE))) return { who: "admin", code_hash: await adminHash(env) };
  // A login code alone no longer connects:
  // people connect with their email and password.
  return null;
}

// Email and password (worker/gate/passwords.js), for people who have one.
// { locked: true } once the account has seen too many wrong passwords (passwordLocked in gate.js); { wrong: id } for
// a wrong password on a real account, so the try is counted against it.
async function identifyByPassword(codes, email, password) {
  const c = codes && (await codes.byEmail(String(email || "").trim().toLowerCase()));
  if (!c || !c.active || c.shared || !c.password_hash || (ADMIN_ONLY && !isAdminCode(c))) return null;
  if (await passwordLocked(codes, c.id)) return { locked: true, account: c.id };
  return (await checkPassword(String(password || ""), c.password_hash)) ? { who: c.id, code_hash: c.code_hash } : { wrong: c.id };
}

async function sessionIdentity(request, env, codes) {
  const s = await readSignedIn(request, env, codes);
  if (!s) return null;
  if (s.who === "admin") return { who: "admin", code_hash: await adminHash(env) };
  const c = s.row;
  // Signed in with a code but no password yet (a Viewer): they need an account to connect.
  if (!c || !c.active || c.shared || !c.password_hash || (ADMIN_ONLY && !isAdminCode(c))) return null;
  return { who: c.id, code_hash: c.code_hash };
}

async function authorize(request, env, store, codes, url) {
  const get = request.method === "GET" || request.method === "HEAD";
  const form = get ? null : await request.formData().catch(() => new FormData());
  const raw = get ? Object.fromEntries(url.searchParams) : Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
  const req = await authRequest(store, raw);
  if (req.error) return errorPage(req.error);
  const { client, params } = req;
  const signed = await sessionIdentity(request, env, codes);
  if (get) return consentPage({ client, params, signedIn: !!signed });

  if (request.headers.get("Origin") !== url.origin) return consentPage({ client, params, signedIn: !!signed, error: "Something went wrong. Please try again." }, 400);
  if (raw.allow !== "1") return back(params, { error: "access_denied" });
  let id = signed;
  if (!id) {
    if (env.LOGIN_LIMIT) {
      const { success } = await env.LOGIN_LIMIT.limit({ key: networkKey(request.headers.get("CF-Connecting-IP") || "unknown") });
      if (!success) return consentPage({ client, params, signedIn: false, error: "Too many tries. Wait a minute, then try again." }, 429);
    }
    // Login codes pause for everyone while the site is seeing a flood of wrong ones (the brake in gate.js).
    const paused = !raw.email && (await codesPaused(codes));
    id = raw.email ? await identifyByPassword(codes, raw.email, raw.code) : await identify(env, codes, normalise(raw.code), paused);
    if (!id && paused) { await logTry(env, codes, request, "limited"); return consentPage({ client, params, signedIn: false, error: PAUSED }, 429); }
    if (id?.locked) { await logTry(env, codes, request, "limited", id.account); return consentPage({ client, params, signedIn: false, error: LOCKED }, 429); }
    if (id?.wrong) { await logTry(env, codes, request, "wrong", id.wrong); id = null; }
    else if (!id) await logTry(env, codes, request, "wrong");
    if (!id) return consentPage({ client, params, signedIn: false, error: ADMIN_ONLY ? "That isn't an admin's code. Only admins can connect for now." : "That email and password don't match. A login code alone can't connect: sign in to Hawalius with it first and set a password." }, 401);
    if (id.who !== "admin") await codes.touch(id.who, Date.now());
  }
  const code = `hwa_${random(32)}`;
  await store.putGrant({ hash: await tokenHash(env, code), kind: "code", client_id: client.id, who: id.who, code_hash: id.code_hash,
    data: { redirect_uri: params.redirect_uri, code_challenge: params.code_challenge, resource: params.resource }, expires_at: Date.now() + CODE_SECONDS * 1000 });
  return back(params, { code });
}

async function clientAuth(request, env, store, form) {
  let id = form.get("client_id"), secret = form.get("client_secret");
  const basic = (request.headers.get("Authorization") || "").match(/^Basic\s+(.+)$/i);
  if (basic) {
    try { [id, secret] = atob(basic[1]).split(":").map(decodeURIComponent); } catch { return null; }
  }
  const client = id && (await store.getClient(String(id)));
  if (!client) return null;
  if (client.secret_hash) {
    if (!secret || !sameText(await tokenHash(env, String(secret)), client.secret_hash)) return null;
  }
  return client;
}

async function issue(env, store, client, who, code_hash) {
  const now = Date.now();
  const access = `hwt_${random(32)}`, refresh = `hwr_${random(32)}`;
  await store.putGrant({ hash: await tokenHash(env, access), kind: "access", client_id: client.id, who, code_hash, expires_at: now + ACCESS_SECONDS * 1000 });
  await store.putGrant({ hash: await tokenHash(env, refresh), kind: "refresh", client_id: client.id, who, code_hash, expires_at: now + REFRESH_DAYS * 86400000 });
  if (Math.random() < 0.1) await store.sweep(now);
  return json({ access_token: access, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: "trips" });
}

// A grant still stands only while its login code does: same code (not replaced), still on, and for the admin, the
// same ADMIN_CODE.
async function stillGood(env, codes, g) {
  if (!g || g.expires_at <= Date.now()) return false;
  if (g.who === "admin") return sameText(g.code_hash, await adminHash(env));
  const c = codes && (await codes.get(g.who));
  return !!(c && c.active && !c.shared && (!ADMIN_ONLY || isAdminCode(c)) && sameText(c.code_hash, g.code_hash));
}

async function token(request, env, store, codes) {
  const form = await request.formData().catch(() => new FormData());
  const client = await clientAuth(request, env, store, form);
  if (!client) return oauthError("invalid_client", "Unknown client or wrong secret", 401);
  const type = form.get("grant_type");
  if (type === "authorization_code") {
    const g = await store.takeGrant(await tokenHash(env, String(form.get("code") || "")), "code");
    if (!g || g.client_id !== client.id || g.expires_at <= Date.now()) return oauthError("invalid_grant", "The code is wrong, used or out of date");
    if (form.get("redirect_uri") && form.get("redirect_uri") !== g.data.redirect_uri) return oauthError("invalid_grant", "redirect_uri doesn't match");
    if ((await s256(String(form.get("code_verifier") || ""))) !== g.data.code_challenge) return oauthError("invalid_grant", "PKCE check failed");
    if (!(await stillGood(env, codes, g))) return oauthError("invalid_grant", "That login code no longer works");
    return issue(env, store, client, g.who, g.code_hash);
  }
  if (type === "refresh_token") {
    const g = await store.takeGrant(await tokenHash(env, String(form.get("refresh_token") || "")), "refresh");
    if (!g || g.client_id !== client.id || !(await stillGood(env, codes, g))) return oauthError("invalid_grant", "Sign in again: the connection has ended");
    return issue(env, store, client, g.who, g.code_hash);
  }
  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token");
}

// Who a request to /mcp comes from, by its Bearer token: { id, name, admin } or null.
export async function bearerUser(request, env, deps = {}) {
  if (!ready(env)) return null;
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+(hwt_[A-Za-z0-9_-]{20,80})$/);
  const store = oauthStoreOf(env, deps);
  if (!m || !store) return null;
  const g = await store.getGrant(await tokenHash(env, m[1]), "access");
  const codes = storeOf(env, deps);
  if (!(await stillGood(env, codes, g))) return null;
  if (g.who === "admin") return { id: "admin", name: "Admin", admin: true };
  const c = await codes.get(g.who);
  return { id: c.person || c.id, code: c.id, name: c.name || c.email || "", admin: isAdminCode(c) };
}

export const resourceMetadata = (origin) => ({
  resource: `${origin}/mcp`,
  authorization_servers: [origin],
  scopes_supported: ["trips"],
  bearer_methods_supported: ["header"],
  resource_name: "Hawalius",
  resource_documentation: `${origin}/`,
});

// The 401 that tells an MCP client where to sign in.
export const challenge = (origin, message = "Connect with your Hawalius login code") => json(
  { jsonrpc: "2.0", id: null, error: { code: -32001, message } }, 401,
  { "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` },
);

// Answers the OAuth and discovery addresses; null for anything else.
export async function oauth(request, env, deps = {}) {
  const url = new URL(request.url);
  const path = url.pathname;
  const isOAuth = path.startsWith("/oauth/") || path.startsWith("/.well-known/oauth-");
  if (!isOAuth) return null;
  if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));
  if (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp") return json(resourceMetadata(url.origin));
  if (path === "/.well-known/oauth-authorization-server" || path === "/.well-known/oauth-authorization-server/mcp") return json(metadata(url.origin));
  if (!ready(env)) return oauthError("temporarily_unavailable", "The site isn't set up yet", 503);
  const store = oauthStoreOf(env, deps);
  const codes = storeOf(env, deps);
  if (!store) return oauthError("temporarily_unavailable", "The database isn't set up", 503);
  if (path === "/oauth/register" && request.method === "POST") return register(request, env, store);
  if (path === "/oauth/authorize" && ["GET", "HEAD", "POST"].includes(request.method)) return authorize(request, env, store, codes, url);
  if (path === "/oauth/token" && request.method === "POST") return token(request, env, store, codes);
  return json({ error: "not_found" }, 404);
}

