// fetch() for addresses someone else chose (a photo link given to Claude through MCP): only public internet
// addresses, so it can't be pointed at this server, its network or a cloud metadata service. The name is looked up
// once, checked, and the connection is made to that very address (so a name can't answer with a public address for
// the check and a private one for the connection). Redirects are followed by hand, each one checked the same way,
// and an answer over MAX_BYTES is dropped.
import http from "node:http";
import https from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const MAX_BYTES = 16 * 1024 * 1024;

function privateV4(ip) {
  const [a, b, c] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

// An IPv6 address as its eight 16-bit groups, however it was written ("::", a dotted IPv4 tail).
function groupsOf(ip) {
  let v = ip.toLowerCase().split("%")[0];
  const dotted = v.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) v = v.slice(0, dotted.index) + ((+dotted[1] << 8) | +dotted[2]).toString(16) + ":" + ((+dotted[3] << 8) | +dotted[4]).toString(16);
  const [head, tail] = v.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const all = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return all.map((g) => parseInt(g, 16) || 0);
}

export function privateAddress(ip) {
  if (isIP(ip) === 4) return privateV4(ip);
  if (isIP(ip) !== 6) return true; // not an address at all: refuse
  const g = groupsOf(ip);
  const v4 = (hi, lo) => privateV4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  const zeros = (n) => g.slice(0, n).every((x) => x === 0);
  if (zeros(7) && g[7] <= 1) return true;                            // :: and ::1
  if (zeros(5) && g[5] === 0xffff) return v4(g[6], g[7]);            // ::ffff:a.b.c.d, an IPv4 address in IPv6 clothing
  if (zeros(6)) return v4(g[6], g[7]);                               // ::a.b.c.d, the older form of the same
  if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] !== 0 || g[3] !== 0 || g[4] !== 0 || g[5] !== 0 || v4(g[6], g[7]); // NAT64
  if (g[0] === 0x2002) return v4(g[1], g[2]);                        // 6to4
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00; // local, link-local, multicast
}

// The one address to connect to for a link, or an error if any address its name has is private.
async function publicAddress(u) {
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Only web addresses");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  if (!found.length || found.some((a) => privateAddress(a.address))) throw new Error("That address isn't on the public internet");
  return found[0];
}

// One GET to the address given, whatever the link's name resolves to.
export function fetchAt(u, to, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = (u.protocol === "https:" ? https : http).request(u, {
      method: "GET", headers, timeout: 20000,
      // Connect to the address that was checked, whatever the name says now.
      lookup: (_host, opts, cb) => (opts?.all ? cb(null, [{ address: to.address, family: to.family }]) : cb(null, to.address, to.family)),
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on("data", (c) => { size += c.length; if (size > MAX_BYTES) req.destroy(new Error("Too large")); else chunks.push(c); });
      res.on("end", () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) for (const one of [].concat(v)) h.append(k, one);
        const empty = [101, 204, 205, 304].includes(res.statusCode);
        resolve(new Response(empty ? null : Buffer.concat(chunks), { status: res.statusCode, headers: h }));
      });
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("Timed out")));
    req.on("error", reject);
    req.end();
  });
}

export async function safeFetch(url, init = {}, hops = 5) {
  const u = new URL(url);
  const to = await publicAddress(u);
  const res = await fetchAt(u, to, init.headers || {});
  if (res.status >= 300 && res.status < 400 && res.headers.get("location") && hops > 0) {
    return safeFetch(new URL(res.headers.get("location"), u).href, init, hops - 1);
  }
  return res;
}
