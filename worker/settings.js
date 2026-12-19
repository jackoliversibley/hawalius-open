// The site-wide clean-up settings (scripts/cleanup.mjs), set by a site admin in the Photo manager and kept in R2 as
// settings/cleanup.json. Every trip follows them unless it has its own (trip.cleanup).
import { normalise } from "../scripts/cleanup.mjs";

export const CLEANUP_KEY = "settings/cleanup.json";
export async function siteCleanup(env) {
  try { return normalise(await (await env.MEDIA?.get(CLEANUP_KEY))?.json()); } catch { return normalise(null); }
}
