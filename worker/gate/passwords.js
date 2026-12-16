// Passwords for admins, Trip admins and Collaborators.
// Viewers and shared codes keep login codes. Only a slow, salted hash is stored (PBKDF2-SHA256; 100,000 rounds is
// the most a Cloudflare Worker allows), so a password can be checked but never read back.
const enc = new TextEncoder();
const ROUNDS = 100000;
export const MIN_PASSWORD = 12;
export const MAX_PASSWORD = 200;

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password, salt, rounds) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, key, 256);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${ROUNDS}$${b64(salt)}$${b64(await derive(password, salt, ROUNDS))}`;
}

export async function checkPassword(password, stored) {
  const m = String(stored || "").match(/^pbkdf2-sha256\$(\d+)\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/);
  if (!m || !password) return false;
  const got = new Uint8Array(await derive(String(password), unb64(m[2]), Number(m[1])));
  const want = unb64(m[3]);
  let diff = got.length ^ want.length;
  for (let i = 0; i < Math.max(got.length, want.length); i++) diff |= (got[i] || 0) ^ (want[i] || 0);
  return diff === 0;
}

// What's wrong with a new password, or "".
export function passwordProblem(password, { email = "", name = "" } = {}) {
  const p = String(password || "");
  if (p.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters. A few words together is easy to remember.`;
  if (p.length > MAX_PASSWORD) return `Keep it under ${MAX_PASSWORD} characters.`;
  const low = p.toLowerCase();
  if (new Set(low).size < 4) return "Use a mix of characters.";
  if ((email && low.includes(email.toLowerCase().split("@")[0]) && email.split("@")[0].length >= 4) || (name && name.length >= 4 && low === name.toLowerCase())) return "Don't base it on your name or email.";
  if (/^(password|qwerty|123456|letmein|hawalius)/.test(low)) return "That's too easy to guess.";
  return "";
}
