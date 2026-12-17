// Login codes: how a typed code is tidied, hashed and generated. Only the hash is stored, so a code is shown once,
// when it is made, and can be replaced but never read back.
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const MIN_LENGTH = 8;
export const MAX_LENGTH = 64;

// Case, spaces and hyphens don't matter: "Kiwi Otter 4821" and "kiwi-otter-4821" are the same code.
export const normalise = (code) => String(code || '').toLowerCase().replace(/[\s-]+/g, '');

export async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

// Keyed with the session secret, so the stored hashes are useless without it.
export const hashCode = (secret, code) => hmacHex(secret, `code:${normalise(code)}`);

// Compares two strings in time that doesn't depend on where they differ.
export function sameText(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

// Easy to read out over the phone: three words and four digits, about 34 bits (119 x 119 x 119 x 10,000). Wrong
// guesses are limited per network and, across the whole site, by a brake (gate.js), so guessing one stays out of
// reach even for someone with many addresses. Older two-word codes keep working.
const WORDS = (
  'acorn alpine amber anchor apple arch aspen atlas autumn badger basil beacon birch bison bluff bramble breeze brook ' +
  'cactus canyon cedar cherry cider clover cobalt comet coral cove crane creek cypress dahlia delta dune eagle ember ' +
  'falcon fern fjord flint forest fox geyser ginger glacier granite grove harbour hazel heron hollow honey island ivy ' +
  'jasper juniper kayak kelp kestrel kiwi lagoon lantern larch lemon lichen lotus lynx maple marble meadow mesa ' +
  'mint monsoon moss nectar nutmeg oasis ocean olive orchid otter owl pebble pepper pine plover poppy prairie puffin ' +
  'quartz quill raven reef ridge river robin rowan saffron sage salmon sequoia shore sparrow spruce summit swift ' +
  'tamarind teal thistle tide tundra valley velvet violet walnut willow wren yarrow zephyr'
).split(' ');

export function generateCode() {
  const n = new Uint32Array(4);
  crypto.getRandomValues(n);
  const digits = String(n[3] % 10000).padStart(4, '0');
  return `${WORDS[n[0] % WORDS.length]}-${WORDS[n[1] % WORDS.length]}-${WORDS[n[2] % WORDS.length]}-${digits}`;
}

// A short random id for a code's row: it goes in the session cookie and to the apps as the user's id.
export function newId() {
  const b = new Uint8Array(9);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_');
}
