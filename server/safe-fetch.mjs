// fetch() for addresses someone else chose (a photo link given to Claude through MCP): only public internet
// addresses, so it can't be pointed at this server, its network or a cloud metadata service. Redirects are followed
// by hand, each one checked again.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export function privateAddress(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return privateAddress(v.slice(7));
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("ff");
}

async function check(url) {
  const u = new URL(url);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Only web addresses");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!ips.length || ips.some(privateAddress)) throw new Error("That address isn't on the public internet");
}

export async function safeFetch(url, init = {}, hops = 5) {
  await check(url);
  const res = await fetch(url, { ...init, redirect: "manual" });
  if (res.status >= 300 && res.status < 400 && res.headers.get("location") && hops > 0) {
    return safeFetch(new URL(res.headers.get("location"), url).href, init, hops - 1);
  }
  return res;
}
