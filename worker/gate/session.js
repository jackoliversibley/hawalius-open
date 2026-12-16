// The session cookie set after a good login code: `${who}.${expires}.${hmac}`, signed with SESSION_SECRET.
// `who` is a code's id, or "admin". The cookie says only who; what they may open is read from the database on
// every request, so turning a code off or changing its apps applies at once.
import { hmacHex, sameText } from './codes.js';

export const COOKIE = 'hw_session';
export const USER_DAYS = 30;
export const ADMIN_HOURS = 12;

export const maxAgeFor = (who, admin = who === 'admin') => (admin ? ADMIN_HOURS * 3600 : USER_DAYS * 86400);

// Anyone with admin rights (the ADMIN_CODE, or a person whose role is admin) gets the short session.
// `stamp` ties the session to the credentials it was made with (a short HMAC of the code and password hashes, or of
// the ADMIN_CODE): it isn't in the cookie, only in what the signature covers, so a new code, a new password or a new
// ADMIN_CODE ends every session made before it.
const signed = (who, expires, stamp) => (stamp ? `session:${who}.${expires}.${stamp}` : `session:${who}.${expires}`);

export async function makeSession(secret, who, now = Date.now(), admin = who === 'admin', stamp = '') {
  const expires = now + maxAgeFor(who, admin) * 1000;
  return `${who}.${expires}.${await hmacHex(secret, signed(who, expires, stamp))}`;
}

// stampOf(who) gives the stamp the person's session must carry now, or null when there is no such person.
export async function readSession(secret, cookieHeader, now = Date.now(), stampOf = null) {
  const m = String(cookieHeader || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{1,40})\\.(\\d{13})\\.([0-9a-f]{64})(?:;|$)`));
  if (!m) return null;
  const [, who, expires, sig] = m;
  const exp = Number(expires);
  if (exp <= now || exp > now + maxAgeFor(who) * 1000) return null;
  const stamp = stampOf ? await stampOf(who) : '';
  if (stamp === null) return null;
  if (!sameText(sig, await hmacHex(secret, signed(who, expires, stamp)))) return null;
  return { who, expires: exp };
}

export const sessionCookie = (value, who, admin = who === 'admin') =>
  `${COOKIE}=${value}; Path=/; Max-Age=${maxAgeFor(who, admin)}; HttpOnly; Secure; SameSite=Lax`;

export const clearCookie = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
