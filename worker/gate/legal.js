// The Terms and the Privacy Policy, served at /terms and /privacy to anyone, signed in or not. People agree to them
// on /welcome. Change TERMS_VERSION whenever either text changes in a way people should agree to again.
//
// These are a starting point, written for a small invite-only site run from the UK. They are not legal advice: if
// you run Hawalius for other people, read them, change what doesn't fit, and have them checked. Fill in who runs
// the site with these settings (wrangler vars, or .env on your own server):
//   SITE_OPERATOR   who runs it, such as "Sam Smith" or "Example Ltd, a company registered in England and Wales"
//   SITE_CONTACT    an email address for questions and privacy requests
//   SITE_LAW        whose law governs the terms (default "England and Wales")
//   SITE_HOSTING    one or two sentences on where data is kept, such as "Hawalius runs on Cloudflare; photos are
//                   stored in the EU."
import { doc, esc, scene } from "./pages.js";

export const TERMS_VERSION = "1";
const UPDATED = "16 December 2026";

const site = (env = {}) => {
  const contact = String(env.SITE_CONTACT || "").trim();
  return {
    company: esc(String(env.SITE_OPERATOR || "").trim() || "the people who run this site"),
    mail: contact ? `<a href="mailto:${esc(contact)}">${esc(contact)}</a>` : "the site's admins",
    law: esc(String(env.SITE_LAW || "").trim() || "England and Wales"),
    hosting: esc(String(env.SITE_HOSTING || "").trim() || "Ask the site's admins where this site's data is kept."),
  };
};

// The page around either text. The wording below is left exactly as written: this only splits it at its headings, so
// each section gets an address (/terms#your-content) and the page can list them ("On this page").
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const PAGES = [["/terms", "Terms"], ["/privacy", "Privacy Policy"]];

function page(title, body, env) {
  const { company: COMPANY } = site(env), CONTACT = esc(String(env?.SITE_CONTACT || "").trim());
  const [intro, ...rest] = body.split(/<h2 class="ui-title">(.*?)<\/h2>/);
  const sections = [];
  for (let i = 0; i < rest.length; i += 2) sections.push({ id: slug(rest[i]), title: rest[i], html: rest[i + 1].trim() });
  const links = sections.map((s) => `<li><a href="#${s.id}">${s.title}</a></li>`).join("");
  const other = PAGES.find(([, t]) => t !== title);
  return doc(`${title} · Hawalius`, `<nav class="ui-navbar hw-legal-bar">
<div><a class="hw-wordmark" href="/"><picture><source srcset="/_gate/logo-dark.svg" media="(prefers-color-scheme: dark)"><img src="/_gate/logo.svg" width="28" height="28" alt=""></picture><span>Hawalius</span></a></div>
<div></div>
<div><span class="ui-segmented">${PAGES.map(([href, t]) => `<a href="${href}"${t === title ? ' aria-current="page"' : ""}>${t}</a>`).join("")}</span></div>
</nav>
<header class="hw-legal-hero">${scene(false)}
<div class="hw-legal-hero-in"><h1 class="ui-large-title">${esc(title)}</h1><p><span>Last updated ${UPDATED}</span> · <span>version ${TERMS_VERSION}</span></p></div>
</header>
<div class="hw-legal-wrap">
<nav class="hw-toc" aria-label="On this page"><p class="ui-section-label">On this page</p><ol>${links}</ol></nav>
<main class="hw-legal">
<div class="hw-legal-intro">${intro.trim()}</div>
<details class="ui-group hw-toc-phone"><summary>On this page</summary><ol>${links}</ol></details>
${sections.map((s) => `<section id="${s.id}"><h2 class="ui-title">${s.title}</h2>
${s.html}</section>`).join("\n")}
<ul class="ui-group hw-legal-foot">
${CONTACT ? `<li><a class="ui-row" href="mailto:${CONTACT}"><span class="ui-row-main"><span class="ui-row-title">${CONTACT}</span><span class="ui-row-meta">Questions about the ${esc(title)}</span></span><span class="ui-row-trail" aria-hidden="true">›</span></a></li>` : ""}
<li><a class="ui-row" href="${other[0]}"><span class="ui-row-main"><span class="ui-row-title">${other[1]}</span><span class="ui-row-meta">Read next</span></span><span class="ui-row-trail" aria-hidden="true">›</span></a></li>
</ul>
<p class="ui-footnote ui-tertiary hw-legal-end">Hawalius is run by ${COMPANY}.</p>
</main>
</div>`, 200, { front: true });
}

export const termsPage = (env) => { const { company: COMPANY, mail, law } = site(env); return page("Terms", `
<p>Hawalius is a place to keep and share travel memories: trips, stops, stories and photos on a map. It is run by ${COMPANY} ("we", "us"). By using it you agree to these terms. If you don't agree, please don't use it. Questions: ${mail}.</p>
<h2 class="ui-title">Your account</h2>
<p>You need an invitation from an admin to join. Your login code is personal: don't share it. You're responsible for what happens with it. Tell the admin who invited you, or ${mail}, straight away if you think someone else has it, and they can give you a new one.</p>
<h2 class="ui-title">Your content</h2>
<p>You keep ownership of everything you add, such as trips, stories and photos. You give Hawalius permission to store it, process it (for example, making smaller copies of photos and drawing routes) and show it to the people you or a trip's admins share the trip with. That permission ends when the content is deleted.</p>
<p>Only add things you have the right to share. Think about the people in your photos and stories before you share them with others.</p>
<h2 class="ui-title">Sharing and roles</h2>
<p>Each trip has an owner. The owner and the trip's admins choose who can see it (Viewers), who can change it (Collaborators) and who can manage it (Trip admins). Anyone you share a trip with can see what's in it, including where photos were taken, to the precision the trip's admins choose for Viewers. Temporary photo links work for anyone who has the link until they expire.</p>
<h2 class="ui-title">Things you mustn't do</h2>
<p>Don't use Hawalius to break the law, to harass anyone, to upload anything harmful or illegal, or to try to get into accounts or trips that aren't yours. Don't try to overload or break the service.</p>
<h2 class="ui-title">Connecting Claude and other apps</h2>
<p>You can connect an AI assistant to Hawalius through its MCP server. It acts on your behalf with your access, and only on trips you can change. You're responsible for what you ask it to do.</p>
<h2 class="ui-title">Ending your account</h2>
<p>You can delete your account at any time on your Account page. That deletes the trips you own and their photos. Trips other people own stay with them. Admins can turn off a login code or take someone off a trip if these terms are broken.</p>
<h2 class="ui-title">The service</h2>
<p>Hawalius is provided as it is, without guarantees. We try to keep it running and your data safe, but please keep your own copies of photos that matter to you. As far as the law allows, we aren't liable for losses caused by the service being unavailable or by data being lost.</p>
<h2 class="ui-title">Changes</h2>
<p>If these terms change in a way that matters, we'll ask you to agree again the next time you sign in.</p>
<h2 class="ui-title">Law</h2>
<p>These terms are governed by the law of ${law}, and its courts deal with any dispute.</p>
`, env); };

export const privacyPage = (env) => { const { company: COMPANY, mail, hosting } = site(env); return page("Privacy Policy", `
<p>This explains what Hawalius keeps about you, why, and what you can do about it. Hawalius is run by ${COMPANY}, which is the controller of your personal data. Contact us at ${mail}.</p>
<h2 class="ui-title">What we keep</h2>
<ul class="hw-list">
<li><strong>Your account:</strong> your email (added by the admin who invited you), the name you choose, your role, and when you agreed to these terms.</li>
<li><strong>Your login code and password:</strong> only scrambled versions (a keyed hash for codes, a slow salted hash for passwords). We can't read either.</li>
<li><strong>Sign-in activity:</strong> each time someone signs in or types a wrong code: when, the country (where the host provides it), and a scrambled version of the network it came from, so admins can count networks without seeing any IP address. These records are deleted after 90 days.</li>
<li><strong>What you add:</strong> trips, stops, stories, routes and photos. Photos keep the location data inside them (where each was taken), and we store that location exactly. The trip's owner, Trip admins and Collaborators see exact locations. Viewers, and anyone with a temporary photo link, only get what the trip's admins choose: exact, to about 50 metres, or hidden. We remove the finer detail from the photo files they get too.</li>
<li><strong>Who can see what:</strong> which trips you can view, change or manage.</li>
<li><strong>Connected apps:</strong> if you connect an AI assistant, we keep a scrambled version of its access token so it can act for you.</li>
</ul>
<h2 class="ui-title">Cookies</h2>
<p>We use one cookie, <code>hw_session</code>, to keep you signed in. It's needed for the site to work. There are no advertising or tracking cookies.</p>
<h2 class="ui-title">Why we use it</h2>
<p>Only to run Hawalius for you: signing you in, showing your trips to the people they're shared with, and keeping the service secure. Our legal basis is providing the service you signed up for (contract) and keeping it secure (legitimate interests). We don't sell your data or use it for advertising.</p>
<h2 class="ui-title">Where it's kept</h2>
<p>${hosting} The host may keep short-lived technical logs (such as IP addresses) to protect and operate the service. Maps come from map and satellite providers, who see which map tiles your browser asks for. Routes are worked out with open routing services using a trip's stop locations.</p>
<h2 class="ui-title">Who can see your things</h2>
<p>The people a trip is shared with, and anyone with a temporary photo link that someone on the trip made, until it expires.</p>
<p>The site's admins run Hawalius: they can see people's names, emails, roles and sign-in activity, and turn login codes on or off. They can't see your trips, stories, photos or their locations unless they are on the trip, or one of the trip's admins lets them view it for support from the trip's People page, giving a reason and typing their login code to confirm. That lasts 24 hours, can be ended early, and the trip's admins can see each time it was allowed and why. Support access is view only: site admins can never change, download, export or share anything from your trip. (Your screen shows them what it shows you, so we can't stop a screenshot, but there is no way for them to take copies of your files.) The company that runs the servers and we, as operators, could technically read stored data; we only do so when the law requires it, and we would tell you unless the law forbids it.</p>
<h2 class="ui-title">How long we keep it</h2>
<ul class="hw-list">
<li><strong>Your account and login code:</strong> until you delete your account. An admin turning your code off doesn't delete anything; you can still ask us to.</li>
<li><strong>Trips and photos:</strong> until a trip's admins delete the trip, or until the account of the person who made it is deleted and no one else manages it. When a trip is deleted, its photos are kept for 3 days so a mistake can be undone, then deleted for good.</li>
<li><strong>When you delete your account:</strong> we delete your account details, your login code and your place on every trip straight away. A trip you made that has another Trip admin is passed to them. A trip nobody else manages is deleted at once, with its photos. Your account page shows which before you confirm.</li>
<li><strong>Sign-in records:</strong> 90 days, then deleted automatically.</li>
<li><strong>Connected apps:</strong> an AI assistant's access ends after 30 days without use, or as soon as your code changes or is turned off. Expired access is deleted daily.</li>
<li><strong>Temporary photo links:</strong> they stop working when they expire (at most 7 days). Nothing extra is kept for them.</li>
<li><strong>Backups and logs:</strong> deleted details can survive in the site's backups for up to 30 days. The host's operational logs are kept for a few days.</li>
</ul>
<p>To get a copy of what you've added, export a trip from Hawalius, or email ${mail} and we'll send you everything we hold about you.</p>
<h2 class="ui-title">Your rights</h2>
<p>You can see and change your name on your Account page, and delete your account there. To get a copy of your data (see above), correct your email, object to how we use it or ask anything else about your privacy, email ${mail}. You can also complain to your data protection authority (in the UK, the Information Commissioner's Office, ico.org.uk).</p>
<h2 class="ui-title">Changes</h2>
<p>If this policy changes in a way that matters, we'll ask you to agree again the next time you sign in.</p>
`, env); };
