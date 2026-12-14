import { supabase } from "./supabase";
import { wakeNotifications } from "./notification-client";

const READS = new Set(["catalog", "snapshot", "queue.read", "order.get", "pickup.lookup", "logs.list", "team.list", "notifications.list", "notifications.read"]);
let wakeTimer: ReturnType<typeof setTimeout> | null = null;
/** After any change, ask the server to send its Telegram messages now (batched). */
function wakeSoon() { if (wakeTimer) clearTimeout(wakeTimer); wakeTimer = setTimeout(() => void wakeNotifications(), 800); }
import type { Announcement, Book, Campaign, Order, Profile, Store } from "./types";

export type Snapshot = {
  books: Book[]; campaigns: Campaign[]; announcements: Announcement[]; store: Store; server_now: number;
  profile?: Profile; orders?: Order[]; unread?: number; settings?: Store & { receipt_email: string }; all_announcements?: Announcement[];
};

/** Browser → database API. Every permission check happens inside the database. */
export async function hubCall<T = unknown>(action: string, data: object = {}): Promise<T> {
  if (!supabase) throw Error("The store connection is unavailable.");
  const result = await supabase.rpc("hub_api", { p_action: action, p_data: data });
  if (result.error) {
    if (["PGRST202", "42883", "3F000"].includes(result.error.code)) throw Error("The store is being set up. Please check back shortly.");
    if (result.error.code === "23505") throw Error("This was already submitted. Refresh before retrying.");
    throw Error(result.error.message || "The request could not be completed.");
  }
  const value = result.data as { error?: string } | null;
  if (!READS.has(action)) wakeSoon(); // denied attempts are logged too, so wake either way
  if (value && typeof value === "object" && !Array.isArray(value) && typeof value.error === "string") throw Error(value.error);
  return result.data as T;
}

export async function accessToken() {
  if (!supabase) throw Error("Sign in first.");
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw Error("Sign in again to continue.");
  return session.access_token;
}

/** Browser → our Next.js server routes (CHIP, receipts, feedback). */
export async function serverCall<T = unknown>(path: string, init: { method?: string; body?: object } = {}): Promise<T> {
  const response = await fetch(path, {
    method: init.method || (init.body ? "POST" : "GET"),
    headers: { Authorization: `Bearer ${await accessToken()}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || "The request could not be completed.");
  return result as T;
}

export async function submitLiveReceipt(orderId: string, file: File, reference: string) {
  if (!supabase) throw Error("Sign in first.");
  const { path } = await hubCall<{ path: string }>("upload.reserve", { order_id: orderId, mime: file.type });
  const { error } = await supabase.storage.from("fixihub-receipts").upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw Error("The receipt could not upload. Check your connection and try again.");
  await serverCall("/api/receipts/submit", { body: { path, reference } });
}

export function publicUrl(path: string) {
  if (!path) return "";
  return path.startsWith("/storage/v1/") ? process.env.NEXT_PUBLIC_SUPABASE_URL + path : path;
}

/** Uploads an image to the public bucket (covers: books.manage, qr: superadmin). */
export async function uploadPublicImage(folder: "covers" | "qr", file: File) {
  if (!supabase) throw Error("Store connection unavailable.");
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) throw Error("Use a PNG, JPG or WebP image up to 5 MB.");
  if (folder === "qr" && file.type === "image/webp") throw Error("Use a PNG or JPG for the QR.");
  const name = `${folder}/${crypto.randomUUID()}.${file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg"}`;
  const { error } = await supabase.storage.from("hub-public").upload(name, file, { contentType: file.type, upsert: false });
  if (error) throw Error("Upload failed. Check your access and try again.");
  return { path: name, url: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/hub-public/${name}` };
}
