// The login code pages, drawn on the server. No scripts: the content-security policy allows none.

import { countryName, FLAG_COUNTRIES, FLAG_NETWORKS } from './signins.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const CSP = "default-src 'none'; style-src 'self'; font-src 'self'; " +
  "img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export const HTML_HEADERS = {
  'Content-Type': 'text/html;charset=UTF-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex',
};

// Where this site's source code is, linked from the sign-in page. The AGPL asks anyone who runs a changed copy for
// other people to offer them its source: set SOURCE_URL to your own copy's address if you change the code.
export const SOURCE = { url: 'https://github.com/jackoliversibley/hawalius-open' };

// front: the sign-in, welcome, Terms and Privacy pages, which also load front.css (their space scene and layout).
export function doc(title, body, status = 200, { front = false } = {}) {
  const html = `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>${esc(title)}</title>
<link rel="icon" href="/_gate/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/_gate/apple-touch-icon.png">
<link rel="stylesheet" href="/_gate/fonts.css">
<link rel="stylesheet" href="/_gate/ui.css">
<link rel="stylesheet" href="/_gate/gate.css">${front ? '\n<link rel="stylesheet" href="/_gate/front.css">' : ''}
</head>
<body>
${body}
</body>
</html>`;
  return new Response(html, { status, headers: HTML_HEADERS });
}

/* ---------- the front page ---------- */

// The scene beside the sign-in and welcome forms (above them on a phone): the planet from the icon at first light,
// with a route drawn across it. A picture of the night sky, so it is the same in light and dark.
export const scene = (words = true) => `<img class="hw-scene-art" src="/_gate/scene.svg" alt="" width="1200" height="1200">${words ? `
<p class="hw-scene-mark"><img src="/_gate/logo-dark.svg" width="32" height="32" alt=""><span>Hawalius</span></p>
<div class="hw-scene-words"><p class="hw-scene-line">Your travels on Earth, so far.</p><p class="hw-scene-sub">Trips, stops, stories and photos, on one globe.</p></div>` : ''}`;
const front = (inner) => `<div class="hw-front">
<aside class="hw-scene">${scene()}</aside>
<main class="hw-front-main"><div class="hw-narrow">
${inner}
</div></main>
</div>`;

// notice: something about the site itself that stops sign-in working (plain http, a proxy not set up), shown first.
export function loginPage({ error = '', next = '', email = '', notice = '' } = {}, status = 200) {
  return doc('Sign in · Hawalius', front(`<header class="ui-page-head">
<h1 class="ui-large-title">Sign in</h1>
${notice ? `<p class="hw-error hw-mt" role="alert">${esc(notice)}</p>` : ''}
</header>
<form class="hw-form" method="POST" action="/">
${next ? `<input type="hidden" name="next" value="${esc(next)}">` : ''}
<label class="ui-section-label hw-flush" for="email">Email</label>
<input class="ui-input" id="email" name="email" type="email" value="${esc(email)}" autocomplete="username" autocapitalize="none" spellcheck="false" autofocus>
<label class="ui-section-label hw-flush" for="password">Password</label>
<input class="ui-input" id="password" name="password" type="password" autocomplete="current-password">
${error && email ? `<p class="hw-error" role="alert">${esc(error)}</p>` : ''}
<button class="ui-button ui-button--primary" type="submit">Sign in</button>
</form>
<p class="hw-or"><span>or</span></p>
<section class="hw-code-card">
<h2 class="ui-headline">Use a login code</h2>
<form class="hw-form" method="POST" action="/">
${next ? `<input type="hidden" name="next" value="${esc(next)}">` : ''}
<div class="hw-user-field">
<label class="ui-section-label hw-flush" for="code">New here? Enter the code you were given</label>
<input class="ui-input" id="code" name="code" type="text" inputmode="text" autocomplete="one-time-code" autocapitalize="none" spellcheck="false"${error && !email ? ' aria-describedby="code-error"' : ''}>
</div>
${error && !email ? `<p class="hw-error" id="code-error" role="alert">${esc(error)}</p>` : ''}
<button class="ui-button" type="submit">Continue with code</button>
</form>
</section>
<p class="hw-aside hw-legal-links">By signing in you agree to the <a href="/terms">Terms</a> and the <a href="/privacy">Privacy Policy</a>. Hawalius is open source: <a href="${esc(SOURCE.url)}">source code</a>.</p>`), status, { front: true });
}

/* ---------- admin ---------- */

const navbar = (left = '') => `<nav class="ui-navbar">
<div>${left}</div>
<div></div>
<div><form method="POST" action="/logout"><button class="ui-button ui-button--text" type="submit">Sign out</button></form></div>
</nav>`;

const chevron = '<span class="ui-row-trail" aria-hidden="true">›</span>';


// "15 Dec, 14:05" in UK time.
export const clock = (ms) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });

export function ago(ms, now = Date.now()) {
  if (!ms) return 'Never used';
  const m = Math.round((now - ms) / 60000);
  if (m < 1) return 'Used just now';
  if (m < 60) return `Used ${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `Used ${h} h ago`;
  const d = Math.round(h / 24);
  return `Used ${d} day${d === 1 ? '' : 's'} ago`;
}

const back = (href, label) => `<a class="ui-button ui-button--text" href="${href}">‹ ${esc(label)}</a>`;

export function adminPage(codes, { notice = '', support = [] } = {}, now = Date.now()) {
  const on = codes.filter((c) => c.active).length;
  const rows = codes.map((c) => `<li><a class="ui-row" href="/admin/c/${esc(c.id)}"><span class="ui-row-main"><span class="ui-row-title">${esc(c.name || c.email || 'New person')}</span><span class="ui-row-meta">${esc([c.shared ? 'Shared code' : c.name ? c.email : 'Not signed in yet', c.note, ago(c.last_used_at, now)].filter(Boolean).join(' · '))}</span></span>${c.active ? (c.role === 'admin' ? '<span class="ui-chip">Admin</span>' : c.shared ? '<span class="ui-chip">Shared</span>' : '') + chevron : '<span class="ui-chip">Off</span>'}</a></li>`).join('');
  const summary = codes.length ? `${codes.length} code${codes.length === 1 ? '' : 's'} · ${on} on` : 'No codes yet';
  return doc('Login codes · Hawalius', `${navbar(back('/', 'Globe'))}
<main class="ui-page hw-page">
<header class="ui-page-head"><h1 class="ui-large-title">Login codes</h1><p class="ui-summary">${summary}</p></header>
${notice ? `<p class="ui-secondary hw-mb" role="status">${esc(notice)}</p>` : ''}
<section class="ui-section"><ul class="ui-group">
<li><a class="ui-row" href="/admin/new"><span class="ui-row-main"><span class="ui-row-title hw-accent">Add a user</span></span></a></li>
<li><a class="ui-row" href="/admin/trips"><span class="ui-row-main"><span class="ui-row-title">Trips</span><span class="ui-row-meta">The trips you're on, and any open for support</span></span>${chevron}</a></li>
<li><a class="ui-row" href="/admin/sign-ins"><span class="ui-row-main"><span class="ui-row-title">Sign-ins</span><span class="ui-row-meta">How many, from how many networks and countries</span></span>${chevron}</a></li>
${rows}
</ul></section>
${support.length ? `<section class="ui-section"><h2 class="ui-section-label">Open for support</h2><ul class="ui-group">${support.map((s) => `<li><a class="ui-row" href="/"><span class="ui-row-main"><span class="ui-row-title">${esc(s.title)}</span><span class="ui-row-meta">View only, until ${esc(clock(s.until))}</span></span>${chevron}</a></li>`).join('')}</ul></section>` : ''}
<p class="ui-footnote ui-tertiary">You can't see people's trips unless you're on them, or a trip's admins let you view one for 24 hours for support. Support access is view only: nothing can be changed, downloaded, exported or shared.</p>
<p class="ui-footnote ui-tertiary">Each code is one person: the trips they save belong to it. Admins manage codes and see sign-ins, not people's trips. The owner's admin code is set where the site runs (ADMIN_CODE) and isn't listed here.</p>
</main>`);
}

// The admin's Trips list: searchable, sortable, with no script (a GET form). Only trips the admin can see are listed.
export function adminTripsPage(trips, { q = '', show = 'all', sort = 'recent', hidden = 0 } = {}, now = Date.now()) {
  const want = q.toLowerCase();
  let list = trips.filter((t) => (!want || `${t.title} ${t.maker}`.toLowerCase().includes(want)) && (show !== 'support' || t.support));
  list = list.sort(sort === 'name' ? (a, b) => a.title.localeCompare(b.title) : (a, b) => (b.saved || 0) - (a.saved || 0) || a.title.localeCompare(b.title));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const rows = list.map((t) => {
    const meta = [t.owner === 'admin' ? 'Comes with the site' : `Made by ${t.maker}`, plural(t.stops, 'stop'), plural(t.photos, 'photo'), t.people ? plural(t.people, 'person') : '', t.saved ? `Saved ${ago(t.saved, now).replace(/^Used /, '')}` : ''].filter(Boolean).join(' · ');
    const chip = t.support ? `<span class="ui-chip">Support until ${esc(clock(t.support))}</span>` : '';
    const href = t.manage ? `/trip/${esc(t.id)}/people` : `/#${esc(t.id)}`;
    return `<li><a class="ui-row" href="${href}"><span class="ui-row-main"><span class="ui-row-title">${esc(t.title)}</span><span class="ui-row-meta">${esc(meta)}</span></span>${chip}${chevron}</a></li>`;
  }).join('');
  const seg = (name, value, label, now) => `<label><input type="radio" name="${name}" value="${value}"${now === value ? ' checked' : ''}><span>${label}</span></label>`;
  const supportCount = trips.filter((t) => t.support).length;
  return doc('Trips · Hawalius', `${navbar(back('/admin', 'Login codes'))}
<main class="ui-page hw-page">
<header class="ui-page-head"><h1 class="ui-large-title">Trips</h1><p class="ui-summary">${plural(trips.length, 'trip')} you can see${supportCount ? ` · ${supportCount} open for support` : ''}</p></header>
<form class="ui-section hw-trip-filter" method="get" action="/admin/trips">
<input class="ui-input" type="search" name="q" value="${esc(q)}" placeholder="Find a trip or who made it" aria-label="Find a trip">
<span class="ui-segmented" role="radiogroup" aria-label="Show">${seg('show', 'all', 'All', show)}${seg('show', 'support', 'Open for support', show)}</span>
<span class="ui-segmented" role="radiogroup" aria-label="Sort">${seg('sort', 'recent', 'Recently saved', sort)}${seg('sort', 'name', 'A to Z', sort)}</span>
<button class="ui-button ui-button--secondary" type="submit">Show</button>
</form>
<section class="ui-section">${rows ? `<ul class="ui-group">${rows}</ul>` : `<p class="ui-secondary">${q || show === 'support' ? 'No trips match.' : 'No trips yet.'}</p>`}</section>
${hidden ? `<p class="ui-footnote ui-tertiary">${plural(hidden, 'other trip')} ${hidden === 1 ? 'is' : 'are'} private. Only each trip's admins choose who is on them, or open one to you for support.</p>` : ''}
<p class="ui-footnote ui-tertiary">Trips you're a Trip admin of open their People page. Others open in the app.</p>
</main>`);
}

export function newCodePage({ email = '', name = '', role = 'user', code = '', note = '', shared = false, risks = false, error = '' } = {}, status = 200) {
  return doc('Add a user · Hawalius', `${navbar(back('/admin', 'Login codes'))}
<main class="ui-page hw-page">
<header class="ui-page-head"><h1 class="ui-large-title">Add a user</h1><p class="ui-summary">Just their email. They choose their own name when they first sign in. Their login code is shown once, after you add them. To send one code to lots of people, make a shared code instead.</p></header>
<form method="POST" action="/admin/new">
${error ? `<p class="hw-error hw-mb" role="alert">${esc(error)}</p>` : ''}
<section class="ui-section"><div class="ui-group">
<div class="hw-field"><label for="email">Their email (not needed for a shared code)</label><input class="ui-input" id="email" name="email" type="email" value="${esc(email)}" maxlength="254" autocomplete="off" autofocus></div>
<div class="hw-field"><label for="name">Name of the shared code (only for a shared code, like "Family")</label><input class="ui-input" id="name" name="name" value="${esc(name)}" maxlength="80" autocomplete="off"></div>
<div class="hw-field"><label for="code">Code (change it if you like, at least 8 letters or numbers)</label><input class="ui-input ui-mono" id="code" name="code" value="${esc(code)}" required maxlength="64" autocomplete="off" spellcheck="false"></div>
<div class="hw-field"><label for="note">Note (only admins see it)</label><input class="ui-input" id="note" name="note" value="${esc(note)}" maxlength="200"></div>
</div></section>
<section class="ui-section"><ul class="ui-group"><li><label class="ui-row"><input type="checkbox" name="role" value="admin"${role === 'admin' ? ' checked' : ''}><span class="ui-row-main"><span class="ui-row-title">Admin</span><span class="ui-row-meta">Manages login codes and sees sign-ins here, but not people's trips. They tick Admin when they sign in, and are signed out after 12 hours.</span></span></label></li></ul></section>
<section class="ui-section"><ul class="ui-group"><li><label class="ui-row"><input type="checkbox" name="shared" value="1"${shared ? ' checked' : ''}><span class="ui-row-main"><span class="ui-row-title">Shared code</span><span class="ui-row-meta">No email and no account to create. Everyone who uses it signs in as the same account, so they can't be told apart. It can't be an admin.</span></span></label></li></ul></section>
<section class="ui-section"><div class="ui-group hw-danger-box" role="note">
<p class="hw-danger"><strong>A shared code can be forwarded.</strong> Anyone who gets hold of it, from whoever you sent it to, can see everything on the trips it can open, including the photos people upload, and you can't tell who they are. It is safer to add people by email, so each person has their own code. If you make a shared code, give it Viewer access only, and turn it off or give it a new code when you're done with it.</p>
<label class="hw-agree"><input type="checkbox" name="risks" value="1"${risks ? ' checked' : ''}><span>I understand the risks (only needed for a shared code)</span></label>
</div></section>
<button class="ui-button ui-button--primary" type="submit">Add</button>
</form>
</main>`, status);
}

const LEVEL_NAMES = [['', 'None'], ['view', 'Viewer'], ['edit', 'Collaborator'], ['admin', 'Trip admin']];
// A shared code is only ever a Viewer: collaborators always need their own login.
const levelsFor = (shared) => (shared ? LEVEL_NAMES.slice(0, 2) : LEVEL_NAMES);

// One row per trip: its title, and None, Viewer or Collaborator (stored as view or edit) as a segmented control (radio buttons, no script).
function tripRows(c, trips) {
  const more = trips.hidden ? `<p class="ui-footnote ui-tertiary hw-mt">Also on ${trips.hidden} trip${trips.hidden === 1 ? '' : 's'} you can't see. Their trips are private: only each trip's admins choose who is on them.</p>` : '';
  if (!trips.length) return more ? `<section class="ui-section"><h2 class="ui-section-label">Trips</h2>${more}</section>` : '';
  const rows = trips.map((t, i) => {
    const own = t.owner === c.id;
    const level = t.level || (own ? 'admin' : '');
    const choice = `<span class="ui-segmented hw-levels" role="radiogroup" aria-label="${esc(t.title)}">${levelsFor(c.shared).map(([v, label]) => `<label><input type="radio" name="trip:${esc(t.id)}" value="${v}"${level === v ? ' checked' : ''}><span>${label}</span></label>`).join('')}</span>`;
    return `<li><div class="ui-row"><span class="ui-row-main"><span class="ui-row-title">${esc(t.title)}</span><span class="ui-row-meta">${t.owner === 'admin' ? 'Comes with the site' : own ? 'Made by ' + esc(c.name) : 'Made by someone else'}</span></span>${choice}</div></li>`;
  }).join('');
  return `<section class="ui-section"><h2 class="ui-section-label">Trips ${esc(c.name)} can see</h2><ul class="ui-group">${rows}</ul><p class="ui-footnote ui-tertiary hw-mt">Viewers can open a trip. Collaborators can also change it. Trip admins can also choose who else is on it and change its settings. ${c.shared ? 'A shared code can only be a Viewer: anyone who changes trips needs their own login.' : 'Whoever makes a trip starts as its Trip admin.'}</p>${more}</section>`;
}

export function codePage(c, { revealed = '', notice = '', error = '', trips = [], activity = null } = {}, now = Date.now(), status = 200) {
  c = { ...c, name: c.name || c.email || 'New person', setUp: Boolean(c.name) || c.shared };
  const reveal = revealed ? `<section class="ui-section"><h2 class="ui-section-label">${esc(c.name)}'s login code</h2><div class="ui-group hw-reveal" role="status">
<p class="hw-code">${esc(revealed)}</p>
<p class="ui-footnote ui-secondary">Copy it now: it won't be shown again. They sign in with it on this site, and the trips they save are theirs.</p></div></section>` : '';
  return doc(`${c.name} · Login codes`, `${navbar(back('/admin', 'Login codes'))}
<main class="ui-page hw-page">
<header class="ui-page-head"><h1 class="ui-large-title">${esc(c.name)}</h1><p class="ui-summary">${c.setUp ? '' : 'Not signed in yet · '}${esc(ago(c.last_used_at, now))}${c.uses ? ` · ${c.uses} sign-in${c.uses === 1 ? '' : 's'}` : ''}${c.active ? '' : ' · Off'}</p></header>
${reveal}
${activity ? `<p class="ui-secondary hw-mb">Last 30 days: ${activity.signIns} sign-in${activity.signIns === 1 ? '' : 's'} from ${activity.networks} network${activity.networks === 1 ? '' : 's'}${activity.countries.length ? ' in ' + esc(activity.countries.map(countryName).join(', ')) : ''}.${activity.flags.length ? ' <a href="/admin/sign-ins">Worth a look</a>.' : ''}</p>` : ''}
${notice ? `<p class="ui-secondary hw-mb" role="status">${esc(notice)}</p>` : ''}
${error ? `<p class="hw-error hw-mb" role="alert">${esc(error)}</p>` : ''}
<form method="POST" action="/admin/c/${esc(c.id)}">
<section class="ui-section"><div class="ui-group">
${c.shared ? `<div class="hw-field"><label for="name">Name of the shared code</label><input class="ui-input" id="name" name="name" value="${esc(c.name)}" required maxlength="80" autocomplete="off"></div>` : `<div class="hw-field"><label for="email">Email</label><input class="ui-input" id="email" name="email" type="email" value="${esc(c.email)}" maxlength="254" autocomplete="off"></div>`}
<div class="hw-field"><label for="note">Note (only admins see it)</label><input class="ui-input" id="note" name="note" value="${esc(c.note)}" maxlength="200"></div>
</div></section>
${c.shared ? '' : `<section class="ui-section"><ul class="ui-group"><li><label class="ui-row"><input type="checkbox" name="role" value="admin"${c.role === 'admin' ? ' checked' : ''}><span class="ui-row-main"><span class="ui-row-title">Admin</span><span class="ui-row-meta">Manages login codes and sees sign-ins here, but not people's trips. They tick Admin when they sign in, and are signed out after 12 hours.</span></span></label></li></ul></section>`}
${c.role === 'admin' ? '' : tripRows(c, trips)}
<section class="ui-section"><ul class="ui-group"><li><label class="ui-row"><input type="checkbox" name="active" value="1"${c.active ? ' checked' : ''}><span class="ui-row-main"><span class="ui-row-title">Code works</span><span class="ui-row-meta">Untick to turn it off. Anyone signed in with it is signed out.</span></span></label></li></ul></section>
<button class="ui-button ui-button--primary" type="submit">Save</button>
</form>
<div class="hw-actions">
<form class="hw-inline" method="POST" action="/admin/c/${esc(c.id)}/new-code"><button class="ui-button ui-button--text" type="submit">Give them a new code</button></form>
</div>
<p class="ui-footnote ui-tertiary hw-mt">To take someone off a trip, set it to None. To stop them signing in, untick Code works. Only they can delete their account, from their Account page.</p>
</main>`, status);
}

/* ---------- a trip's people, for its trip admins ---------- */

const levelControl = (name, level, label, shared = false) => `<span class="ui-segmented hw-levels" role="radiogroup" aria-label="${esc(label)}">${levelsFor(shared).map(([v, l]) => `<label><input type="radio" name="${esc(name)}" value="${v}"${(level || '') === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}</span>`;

// people: [{ id, label, sub, level }]; the owner is shown but can't be changed here.
// Letting site admins in for support: they can't see a trip otherwise.
function supportSection(trip, { until, history, now }, error = '', reason = '') {
  const action = `/trip/${encodeURIComponent(trip.id)}/support`;
  const past = history.length ? `<p class="ui-footnote ui-tertiary hw-mt">${history.map((h) => `${esc(h.by)} let them in on ${esc(clock(h.granted_at))}${h.reason ? ` ("${esc(h.reason)}")` : ''}${h.expires_at > now ? '' : `, ended ${esc(clock(h.expires_at))}`}.`).join(' ')}</p>` : '';
  return `<section class="ui-section"><h2 class="ui-section-label">Site admins</h2><div class="ui-group hw-pad">
${until > now
    ? `<p class="hw-mb">Site admins can view this trip until <strong>${esc(clock(until))}</strong>. They can't change, download, export or share anything from it.</p><form method="POST" action="${action}"><input type="hidden" name="support" value="end"><button class="ui-button" type="submit">End access now</button></form>`
    : `<p class="hw-mb">Site admins can't see this trip. If you need help with it, you can let them view it for 24 hours. They can only look: they can never change, download, export or share anything from it, and you can end it at any time.</p><form method="POST" action="${action}"><input type="hidden" name="support" value="allow">
${error ? `<p class="hw-error hw-mb" role="alert">${esc(error)}</p>` : ''}
<div class="hw-field"><label for="reason">Why do they need to see it?</label><input class="ui-input" id="reason" name="reason" value="${esc(reason)}" required minlength="5" maxlength="500" autocomplete="off"></div>
<div class="hw-field"><label for="support-code">Your password (or your login code, if you don't have one), to confirm</label><input class="ui-input" id="support-code" name="code" type="password" required autocomplete="current-password" autocapitalize="none" spellcheck="false"></div>
<button class="ui-button" type="submit">Allow site admins in for 24 hours</button></form>`}
</div>${past}</section>`;
}

export function tripPeoplePage(trip, people, { builtIn = false, support = null, supportError = '', supportReason = '', revealed = null, notice = '', error = '', email = '' } = {}, status = 200) {
  const base = `/trip/${encodeURIComponent(trip.id)}/people`;
  const rows = people.map((p) => `<li><div class="ui-row"><span class="ui-row-main"><span class="ui-row-title">${esc(p.label)}</span>${p.sub ? `<span class="ui-row-meta">${esc(p.sub)}</span>` : ''}</span>${levelControl(`p:${p.id}`, p.level, p.label, p.shared)}</div></li>`).join('');
  const ownerRow = builtIn ? `<li><div class="ui-row"><span class="ui-row-main"><span class="ui-row-title">Hawalius</span><span class="ui-row-meta">Comes with the site</span></span></div></li>` : '';
  const reveal = revealed ? `<section class="ui-section"><h2 class="ui-section-label">Login code for ${esc(revealed.email)}</h2><div class="ui-group hw-reveal" role="status">
<p class="hw-code">${esc(revealed.code)}</p>
<p class="ui-footnote ui-secondary">Copy it now: it won't be shown again. They sign in with it on this site and choose their name.</p></div></section>` : '';
  return doc(`People · ${trip.title}`, `${navbar(back('/', 'Globe'))}
<main class="ui-page hw-page">
<header class="ui-page-head"><h1 class="ui-large-title">${esc(trip.title)}</h1><p class="ui-summary">Who can see and change this trip</p></header>
${reveal}
${notice ? `<p class="ui-secondary hw-mb" role="status">${esc(notice)}</p>` : ''}
${error ? `<p class="hw-error hw-mb" role="alert">${esc(error)}</p>` : ''}
<form method="POST" action="${base}">
<section class="ui-section"><ul class="ui-group">${ownerRow}${rows || (ownerRow ? '' : '<li><div class="ui-row"><span class="ui-row-main"><span class="ui-row-meta">Nobody else yet</span></span></div></li>')}</ul>
<p class="ui-footnote ui-tertiary hw-mt">Viewers can open the trip. Collaborators can also change it. Trip admins can also choose who is on it, change its settings and delete it; whoever made the trip starts as one. Set someone to None to take them off. A trip always keeps at least one Trip admin.</p></section>
${rows ? '<button class="ui-button ui-button--primary" type="submit">Save</button>' : ''}
</form>
${support && !builtIn ? supportSection(trip, support, supportError, supportReason) : ''}
<form method="POST" action="${base}/add">
<section class="ui-section"><h2 class="ui-section-label">Add someone</h2><div class="ui-group">
<div class="hw-field"><label for="email">Their email</label><input class="ui-input" id="email" name="email" type="email" value="${esc(email)}" required maxlength="254" autocomplete="off"></div>
<div class="hw-field"><span class="hw-label">As</span>${levelControl('level', 'view', 'Their level').replace('<label><input type="radio" name="level" value="">', '<label hidden><input type="radio" name="level" value="">')}</div>
</div></section>
<button class="ui-button ui-button--primary" type="submit">Add</button>
</form>
</main>`, status);
}

/* ---------- a person's own account ---------- */

export function welcomePage(user, { error = '', name = '' } = {}, status = 200) {
  const agreed = user.agreed && user.named;
  const pw = user.passwordDue;
  const title = !user.named ? 'Welcome' : !user.agreed ? 'Our terms have changed' : user.hasPassword ? 'Set a new password' : 'Set a password';
  const intro = !user.named
    ? `You're signed in as ${esc(user.email)}. Choose the name people will see${pw ? ', set a password' : ''}, and agree to the Terms to create your account.`
    : !user.agreed
      ? `Hi ${esc(user.name)}. Our Terms and Privacy Policy have changed, so please read and agree to them to carry on.${pw ? ' You also need to set a password.' : ''}`
      : user.hasPassword
        ? `Hi ${esc(user.name)}. You came in with a new login code, so choose a new password.`
        : `Hi ${esc(user.name)}. You can now change trips, so your account needs a password.`;
  const pwFields = pw ? `<label class="ui-section-label hw-flush" for="password">Password</label>
<input class="ui-input" id="password" name="password" type="password" required minlength="12" maxlength="200" autocomplete="new-password">
<label class="ui-section-label hw-flush" for="password2">Password again</label>
<input class="ui-input" id="password2" name="password2" type="password" required minlength="12" maxlength="200" autocomplete="new-password">
<p class="ui-footnote ui-tertiary">At least 12 characters: a few words together is easy to remember and hard to guess. From now on you sign in with ${esc(user.email || 'your email')} and this password, and your code stops working.</p>` : '';
  return doc(`${title} · Hawalius`, front(`<header class="ui-page-head">
<h1 class="ui-large-title">${esc(title)}</h1>
<p class="ui-summary">${intro}</p>
</header>
<form class="hw-form" method="POST" action="/welcome">
${error ? `<p class="hw-error" role="alert">${esc(error)}</p>` : ''}
${user.named ? '' : `<label class="ui-section-label hw-flush" for="name">Your name</label>
<input class="ui-input" id="name" name="name" value="${esc(name)}" required maxlength="80" autocomplete="name" autofocus>`}
${user.email ? `<input type="hidden" name="username" value="${esc(user.email)}" autocomplete="username">` : ''}
${pwFields}
${agreed ? '' : `<label class="hw-agree"><input type="checkbox" name="agree" value="1" required><span>I agree to the <a href="/terms" target="_blank" rel="noopener">Terms</a> and the <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>`}
<button class="ui-button ui-button--primary" type="submit">${!user.named ? 'Create my account' : agreed ? 'Save password' : 'Agree and continue'}</button>
</form>`), status, { front: true });
}

export function accountPage(user, { error = '', notice = '', pwError = '', plan = { passed: [], deleted: [] } } = {}, status = 200) {
  return doc('My profile · Hawalius', `${navbar(back('/', 'Globe'))}
<main class="ui-page hw-page">
<header class="ui-page-head"><h1 class="ui-large-title">${esc(user.name)}</h1>${user.email ? `<p class="ui-summary">${esc(user.email)}</p>` : ''}</header>
${notice ? `<p class="ui-secondary hw-mb" role="status">${esc(notice)}</p>` : ''}
<form method="POST" action="/account">
<section class="ui-section"><div class="ui-group">
<div class="hw-field"><label for="name">Your name</label><input class="ui-input" id="name" name="name" value="${esc(user.name)}" required maxlength="80" autocomplete="name"></div>
</div></section>
<button class="ui-button ui-button--primary" type="submit">Save</button>
</form>
<p class="ui-footnote ui-tertiary hw-mt">Your email is set by an admin. Ask them if it's wrong, or if you need a new login code.</p>
${user.hasPassword ? `<form method="POST" action="/account/password">
<section class="ui-section"><h2 class="ui-section-label">Password</h2><div class="ui-group">
${pwError ? `<p class="hw-error hw-mb" role="alert">${esc(pwError)}</p>` : ''}
<input type="hidden" name="username" value="${esc(user.email)}" autocomplete="username">
<div class="hw-field"><label for="current">Current password</label><input class="ui-input" id="current" name="current" type="password" required autocomplete="current-password"></div>
<div class="hw-field"><label for="password">New password</label><input class="ui-input" id="password" name="password" type="password" required minlength="12" maxlength="200" autocomplete="new-password"></div>
<div class="hw-field"><label for="password2">New password again</label><input class="ui-input" id="password2" name="password2" type="password" required minlength="12" maxlength="200" autocomplete="new-password"></div>
</div></section>
<button class="ui-button" type="submit">Change password</button>
</form>
<p class="ui-footnote ui-tertiary hw-mt">Forgotten it? Ask an admin or one of your trips' admins for a new login code: using it lets you choose a new password.</p>` : ''}
<section class="ui-section hw-danger" id="danger" aria-labelledby="danger-title">
<h2 class="ui-section-label hw-bad" id="danger-title">Danger zone</h2>
<form class="ui-group hw-danger-box" method="POST" action="/account/delete">
<p class="hw-mb">Delete your account for good. Your login code stops working. A trip you made that has another Trip admin is passed to them; a trip nobody else manages is deleted with its photos. Trips other people shared with you stay theirs. This can't be undone.</p>
${plan.deleted.length ? `<p class="hw-mb"><strong>Deleted with their photos:</strong> ${esc(plan.deleted.join(', '))}.</p>` : ''}
${plan.passed.length ? `<p class="hw-mb"><strong>Passed on:</strong> ${esc(plan.passed.map((t) => `${t.title} to ${t.to}`).join(', '))}.</p>` : ''}
${error && error.startsWith('Type') ? `<p class="hw-error hw-mb" role="alert">${esc(error)}</p>` : ''}
<div class="hw-field"><label for="confirm">Type <strong>${esc(user.name)}</strong> to confirm</label><input class="ui-input" id="confirm" name="confirm" required autocomplete="off" spellcheck="false"></div>
<button class="ui-button ui-button--destructive" type="submit">Delete my account</button>
</form>
</section>
</main>`, status);
}

export const accountDeletedPage = () => doc('Account deleted · Hawalius', `<main class="hw-narrow"><h1 class="ui-title">Your account is deleted</h1><p class="ui-secondary hw-mt">Your trips and photos are gone, and your login code no longer works.</p><p class="hw-mt"><a href="/">Go to Hawalius</a></p></main>`);

export const notFound = () => doc('Not found · Hawalius', `<main class="hw-narrow"><h1 class="ui-title">Not found</h1><p class="ui-secondary hw-mt"><a href="/">Go to Hawalius</a></p></main>`, 404);

// /admin/sign-ins: the sign-in log summed up (signins.js). Networks are only ever counted, never shown.
export function signInsPage({ windows, countries, people, alerts }, now = Date.now()) {
  const n = (v) => Number(v).toLocaleString('en-GB');
  const table = windows.map((w) => `<li><div class="ui-row"><span class="ui-row-main"><span class="ui-row-title">${esc(w.label)}</span><span class="ui-row-meta">${n(w.ok)} sign-in${w.ok === 1 ? '' : 's'} · ${n(w.networks)} network${w.networks === 1 ? '' : 's'} · ${n(w.countries)} countr${w.countries === 1 ? 'y' : 'ies'} · ${n(w.wrong)} wrong code${w.wrong === 1 ? '' : 's'}${w.limited ? ` · ${n(w.limited)} blocked` : ''}</span></span></div></li>`).join('');
  const where = countries.length ? countries.slice(0, 12).map((c) => `<li><div class="ui-row"><span class="ui-row-main"><span class="ui-row-title">${esc(countryName(c.country))}</span></span><span class="ui-row-trail">${n(c.ok)} in${c.failed ? ` · ${n(c.failed)} failed` : ''}</span></div></li>`).join('') : '<li><div class="ui-row"><span class="ui-row-main ui-secondary">No sign-ins yet.</span></div></li>';
  const who = people.length ? people.map((p) => {
    const link = p.id === 'admin' ? '' : ` href="/admin/c/${esc(p.id)}"`;
    const tag = link ? 'a' : 'div';
    return `<li><${tag} class="ui-row"${link}><span class="ui-row-main"><span class="ui-row-title">${esc(p.name)}</span><span class="ui-row-meta">${esc([`${n(p.signIns)} sign-in${p.signIns === 1 ? '' : 's'}`, `${n(p.networks)} network${p.networks === 1 ? '' : 's'}`, p.countries.map(countryName).join(', '), ago(p.last, now)].filter(Boolean).join(' · '))}</span></span>${p.flags.length ? `<span class="ui-chip hw-flag">${esc(p.flags.join(', '))}</span>` : p.shared ? '<span class="ui-chip">Shared</span>' : ''}${link ? chevron : ''}</${tag}></li>`;
  }).join('') : '<li><div class="ui-row"><span class="ui-row-main ui-secondary">No sign-ins yet.</span></div></li>';
  return doc('Sign-ins · Hawalius', `${navbar(back('/admin', 'Login codes'))}
<main class="ui-page hw-page">
<header class="ui-page-head"><h1 class="ui-large-title">Sign-ins</h1><p class="ui-summary">The last 30 days. Each network is a household or office connection, counted without keeping its address.</p></header>
${alerts.length ? `<section class="ui-section"><div class="ui-group hw-danger-box" role="status">${alerts.map((a) => `<p class="hw-danger">${esc(a)}</p>`).join('')}</div></section>` : ''}
<section class="ui-section"><ul class="ui-group">${table}</ul></section>
<section class="ui-section"><h2 class="ui-section-label">People and codes</h2><ul class="ui-group">${who}</ul><p class="ui-footnote ui-tertiary hw-mt">A code used from ${FLAG_COUNTRIES} or more countries, or ${FLAG_NETWORKS} or more networks, is flagged: it may have been passed on. If it shouldn't have been, give it a new code or turn it off.</p></section>
<section class="ui-section"><h2 class="ui-section-label">Countries</h2><ul class="ui-group">${where}</ul></section>
<p class="ui-footnote ui-tertiary">Sign-in records are deleted after 90 days. Wrong codes are limited to 10 a minute per network.</p>
</main>`);
}
