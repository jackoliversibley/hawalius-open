// Who is asking. On Hawalius people sign in with a login code (worker/gate/): a signed hw_session cookie names the
// code, and the code's row in D1 says who it is. A code is one person; the admin code sees everything. Anyone
// hosting their own copy can swap in their own check here: the app only needs { id, name, admin } or null.
import { sessionUser } from "./gate/gate.js";

export async function who(request, env, deps) {
  const user = await sessionUser(request, env, deps);
  if (user) return user;
  // Local development (wrangler dev): one pretend user, so the guide can be tried end to end without codes.
  // Only ever on this computer, so a DEV_USER left set on a real deployment can't let everyone in. The address here
  // is the real one on Cloudflare; on a plain server it comes from the Host header, which a visitor chooses, so
  // server/node.mjs also checks the connection comes from this computer and drops DEV_USER on a real deployment.
  if (env.DEV_USER && isLocal(request)) return { id: env.DEV_USER, name: env.DEV_USER, admin: true };
  return null;
}

export function isLocal(request) {
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
}
