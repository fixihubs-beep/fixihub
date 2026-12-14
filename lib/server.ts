// Server-only helpers. Never import this file from a client component.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let admin: SupabaseClient | null = null;
export function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new HttpError(503, "The store server is not configured yet.");
  admin ||= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export function fail(error: unknown) {
  if (error instanceof HttpError) return reply({ error: error.message }, error.status);
  console.error(error);
  return reply({ error: "Something went wrong. Please try again." }, 500);
}

/** Verifies the caller's Supabase access token and Google identity. Returns the user id. */
export async function verifiedUser(request: Request) {
  const token = request.headers.get("authorization");
  if (!token?.startsWith("Bearer ")) throw new HttpError(401, "Sign in first.");
  const { data: { user }, error } = await adminClient().auth.getUser(token.slice(7));
  if (error || !user || !user.identities?.some(i => i.provider === "google")) throw new HttpError(401, "Sign in with Google again.");
  return user;
}

/** Calls the service-role-only database API (public.hub_server). */
export async function hubServer<T = Record<string, unknown>>(action: string, actor: string | null, data: object = {}) {
  const result = await adminClient().rpc("hub_server", { p_action: action, p_actor: actor, p_data: data });
  if (result.error) throw new HttpError(409, result.error.message || "The request could not be completed.");
  return result.data as T;
}

export function siteUrl() {
  const url = process.env.SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  if (!url.startsWith("https://") && !url.startsWith("http://localhost") && !url.startsWith("http://127.0.0.1"))
    throw new HttpError(503, "SITE_URL is not configured.");
  return url.replace(/\/$/, "");
}

export async function readJson(request: Request, limit = 4096) {
  const text = await request.text();
  if (text.length > limit) throw new HttpError(400, "Invalid request.");
  try { return JSON.parse(text || "{}"); } catch { throw new HttpError(400, "Invalid request."); }
}
