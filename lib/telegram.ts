// Telegram control room (server-only). One supergroup with Topics; each event kind
// goes to its own topic. The database outbox guarantees each message is sent once,
// with retries.
import { adminClient, hubServer } from "./server";

export type Kind = "LOGIN" | "RETURNING" | "PENDING" | "ORDER" | "POS" | "PAYMENT" | "CANCEL" | "FULFIL" | "STOCK" | "SECURITY" | "FEEDBACK" | "SUMMARY";
export type OutboxJob = { id: string; kind: Kind; lease: string; attempts: number; payload: Record<string, unknown> };
type Item = { title: string; quantity: number; unit_price?: number };
type Config = { chat_id: string; topics: Record<string, number>; off: string[]; is_superadmin?: boolean };

// Topic name, Telegram icon colour (only these six values are allowed), and what it's for.
export const TOPICS: { kind: Kind; name: string; color: number; about: string }[] = [
  { kind: "ORDER", name: "🛒 Online orders", color: 0x6FB9F0, about: "Paid online orders" },
  { kind: "POS", name: "🧾 POS sales", color: 0x6FB9F0, about: "Paid counter sales" },
  { kind: "PAYMENT", name: "📎 QR receipts", color: 0xFFD67E, about: "Receipts uploaded, approved, rejected" },
  { kind: "CANCEL", name: "❌ Cancellations & refunds", color: 0xFB6F5F, about: "Cancellations, refund requests, refunds done, late payments" },
  { kind: "FULFIL", name: "📦 Pickup & delivery", color: 0x8EEE98, about: "Ready for pickup, collected, shipped, delivered" },
  { kind: "PENDING", name: "⏳ Unpaid & expired", color: 0xFFD67E, about: "New unpaid reservations and lapsed ones" },
  { kind: "LOGIN", name: "🆕 New sign-ups", color: 0xCB86DB, about: "First-ever Google sign-in" },
  { kind: "RETURNING", name: "👋 Returning customers", color: 0xCB86DB, about: "Customers signing in again (once a day each)" },
  { kind: "STOCK", name: "📉 Stock alerts", color: 0xFF93B2, about: "Low stock (5 or fewer) and sold out" },
  { kind: "SECURITY", name: "🔐 Team & security", color: 0xFB6F5F, about: "Team sign-ins, access changes, blocked attempts, store open/close, payment settings" },
  { kind: "FEEDBACK", name: "💬 Feedback & support", color: 0x8EEE98, about: "Messages from the feedback form" },
  { kind: "SUMMARY", name: "📊 Daily summary", color: 0x6FB9F0, about: "Yesterday's numbers, every morning at 9am" },
];

const site = () => (process.env.SITE_URL || "").replace(/\/$/, "");
const rm = (v: unknown) => "RM" + Number(v || 0).toFixed(2);
const myt = (v: unknown) => v ? new Date(String(v)).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short" }) : "—";
const items = (p: Record<string, unknown>) => Array.isArray(p.items) ? (p.items as Item[]).map(i => `• ${i.quantity}× ${i.title}`).join("\n") : "";
const how = (p: Record<string, unknown>) => p.fulfilment === "pickup" ? "🏬 Pickup in store" : p.fulfilment === "shipping" ? `🚚 Post · ${p.region}\n${p.address}` : "🧾 Counter";
const orderLink = (p: Record<string, unknown>) => p.id && site() ? `${site()}/admin?tab=orders&order=${p.id}` : "";
const lines = (...l: (string | false | null | undefined)[]) => l.filter(x => x !== false && x !== null && x !== undefined && x !== "").join("\n");
const STATUS: Record<string, string> = { cancelled: "CANCELLED", refund_requested: "REFUND REQUESTED", refunded: "REFUNDED", payment_issue: "LATE PAYMENT · NO STOCK",
  ready_for_pickup: "READY FOR PICKUP", shipped: "SHIPPED", completed: "COLLECTED / DELIVERED", expired: "EXPIRED (unpaid)", new: "NEW · AWAITING PAYMENT" };

export function notificationText(job: OutboxJob): string {
  const p = job.payload;
  switch (job.kind) {
    case "LOGIN": return lines("🆕 NEW SIGN-UP", `${p.display_name}`, `${p.email}`, p.role && p.role !== "customer" ? `Team role: ${String(p.role).toUpperCase()}` : "");
    case "RETURNING": return lines("👋 RETURNING CUSTOMER", `${p.display_name} · ${p.email}`,
      `Paid orders: ${p.paid_orders} · Spent: ${rm(p.spent)}`, Number(p.open_orders) ? `Open orders now: ${p.open_orders}` : "",
      `Last order: ${myt(p.last_order)}`, `Member since: ${myt(p.member_since)}`);
    case "ORDER": return lines(`🛒 PAID ORDER ${p.ref} · ${rm(p.total)}`, `${p.customer_name} · ${p.phone}`, p.email as string, items(p), how(p), `Paid via ${p.paid_via} · ${myt(p.paid_at)}`, orderLink(p));
    case "POS": return lines(`🧾 POS SALE ${p.ref} · ${rm(p.total)}`, items(p), `Cashier: ${p.by || "—"}`, p.customer_name !== "Walk-in customer" ? `Buyer: ${p.customer_name} ${p.phone || ""}` : "", `Paid via ${p.paid_via} · ${myt(p.paid_at)}`);
    case "PENDING": return lines(`⏳ ${STATUS[String(p.event)] || p.event} ${p.ref} · ${rm(p.total)}`, `${p.customer_name} · ${p.phone}`, items(p), how(p),
      p.event === "new" ? `Hold until ${myt(p.expires_at)}` : "Copies released back to stock.", orderLink(p));
    case "CANCEL": return lines(`❌ ${STATUS[String(p.event)] || p.event} ${p.ref} · ${rm(p.total)}`, `${p.customer_name} · ${p.phone}`, items(p),
      p.reason ? `Reason: ${p.reason}` : "", `By: ${p.by}`, p.refund_due || p.event === "refund_requested" || p.event === "payment_issue" ? "⚠️ Refund the customer, then press “Refund done” in Admin." : "", orderLink(p));
    case "FULFIL": return lines(`📦 ${STATUS[String(p.event)] || p.event} ${p.ref}`, `${p.customer_name} · ${p.phone}`, items(p), how(p),
      p.tracking_number ? `Tracking: ${p.tracking_number}` : "", `By: ${p.by}`, orderLink(p));
    case "PAYMENT": return p.event === "uploaded"
      ? lines(`📎 QR RECEIPT TO VERIFY ${p.ref} · ${rm(p.amount)}`, `${p.customer_name} · ${p.phone}`, `Reference: ${p.reference}`, p.late ? "⚠️ Uploaded after the reservation lapsed." : "",
        "Check the bank statement before approving in Admin → QR receipts.")
      : lines(`${p.event === "paid" ? "✅ RECEIPT APPROVED" : "🚫 RECEIPT REJECTED"} ${p.ref} · ${rm(p.amount)}`, `${p.customer_name}`, `By: ${p.by}`, `Note: ${p.note}`);
    case "STOCK": return lines(p.event === "sold_out" ? `📉 SOLD OUT · ${p.title}` : `📉 LOW STOCK · ${p.title}`, `${p.stock} left`, site() ? `${site()}/admin?tab=books` : "");
    case "SECURITY": {
      const changed = p.after && typeof p.after === "object" ? Object.keys(p.after as object).slice(0, 6).map(k => `${k}: ${JSON.stringify((p.before as Record<string, unknown> | null)?.[k] ?? "—")} → ${JSON.stringify((p.after as Record<string, unknown>)[k])}`).join("\n") : "";
      const head = p.outcome === "denied" ? "🚫 BLOCKED ATTEMPT" : p.outcome === "error" ? "⚠️ ERROR" : p.action === "auth.login" ? "🔑 TEAM SIGN-IN" : "🔐 " + String(p.action).toUpperCase();
      return lines(head, `${p.actor_name} (${p.actor_role || "—"})${p.ip ? ` · ${p.ip}` : ""}`, p.action !== "auth.login" ? `Action: ${p.action}` : "", changed, p.detail as string, myt(p.at));
    }
    case "FEEDBACK": return lines(`💬 ${p.category}`, `${p.name} · ${p.email}`, `Page: ${p.page}`, "", String(p.message));
    case "SUMMARY": {
      const top = Array.isArray(p.top_books) ? (p.top_books as { title: string; copies: number }[]).map(b => `• ${b.title}: ${b.copies}`).join("\n") : "";
      const low = Array.isArray(p.low_stock) ? (p.low_stock as { title: string; stock: number }[]).map(b => `• ${b.title}: ${b.stock}`).join("\n") : "";
      return lines(`📊 DAILY SUMMARY · ${p.date}`, "",
        `Paid orders: ${p.paid_orders} · ${rm(p.paid_total)}`, `  Online ${rm(p.online_total)} · POS ${rm(p.pos_total)}`, `  CHIP ${rm(p.chip_total)} · QR ${rm(p.qr_total)}`,
        top && "\nTop books:\n" + top, "",
        `New customers: ${p.new_customers}`, `Collected: ${p.collected} · Shipped: ${p.shipped}`, `Cancelled: ${p.cancelled} · Refunded: ${p.refunded} · Expired unpaid: ${p.expired}`, "",
        "Right now:", `• Receipts to verify: ${p.now_receipts}`, `• To prepare: ${p.now_to_prepare}`, `• Waiting for pickup: ${p.now_ready}`, `• Refunds to handle: ${p.now_refunds}`,
        low && "\nLow stock:\n" + low);
    }
  }
}

const token = () => process.env.TELEGRAM_BOT_TOKEN || "";
async function tg<T = unknown>(method: string, body: object | FormData): Promise<T> {
  const response = await fetch(`${process.env.TELEGRAM_API_URL || "https://api.telegram.org"}/bot${token()}/${method}`, body instanceof FormData
    ? { method: "POST", body, signal: AbortSignal.timeout(15000) }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw Object.assign(Error(result.description || "Telegram request failed"), { retryAfter: Number(result.parameters?.retry_after) || 0 });
  return result.result as T;
}

export async function telegramConfig(actor: string | null = null): Promise<Config> {
  const c = await hubServer<Config>("telegram.config", actor);
  const env = Object.fromEntries(TOPICS.map(t => [t.kind, Number(process.env[`TELEGRAM_TOPIC_${t.kind}`]) || 0]).filter(([, v]) => v));
  return { ...c, chat_id: c.chat_id || process.env.TELEGRAM_CHAT_ID || "", topics: { ...env, ...(c.topics || {}) }, off: c.off || [] };
}

async function send(chat: string, thread: number | undefined, job: OutboxJob) {
  const text = notificationText(job);
  if (job.kind === "PAYMENT" && job.payload.event === "uploaded" && typeof job.payload.receipt_path === "string") {
    const path = job.payload.receipt_path;
    const receipt = await adminClient().storage.from("fixihub-receipts").download(path);
    if (!receipt.error && receipt.data && receipt.data.size <= 10485760) {
      const form = new FormData();
      form.set("chat_id", chat); if (thread) form.set("message_thread_id", String(thread));
      form.set("caption", text.slice(0, 1024)); form.set("protect_content", "true");
      form.set("document", receipt.data, `receipt-${job.payload.ref || job.payload.order_id}.${path.split(".").pop()}`);
      return tg("sendDocument", form);
    }
  }
  return tg("sendMessage", { chat_id: chat, message_thread_id: thread, text: text.slice(0, 4096), protect_content: true, link_preview_options: { is_disabled: true } });
}

/** Sends queued messages. With a user id, only brand-new messages (fast path after an action). */
export async function dispatchNotifications(userId?: string) {
  if (!token()) return { sent: 0, failed: 0, skipped: "Telegram not configured" };
  const config = await telegramConfig();
  if (!config.chat_id) return { sent: 0, failed: 0, skipped: "No Telegram group set" };
  let sent = 0, failed = 0;
  const started = Date.now();
  for (let i = 0; i < (userId ? 6 : 25) && Date.now() - started < 45000; i++) {
    const job = await hubServer<OutboxJob | null>("outbox.claim", userId || null);
    if (!job) break;
    if (config.off.includes(job.kind)) { await hubServer("outbox.sent", null, { id: job.id, lease: job.lease }); continue; }
    try {
      await send(config.chat_id, config.topics[job.kind] || undefined, job);
      await hubServer("outbox.sent", null, { id: job.id, lease: job.lease });
      sent++;
      await new Promise(resolve => setTimeout(resolve, 1100)); // stay under Telegram's group rate limit
    } catch (e) {
      failed++;
      const retryAfter = Math.max(Math.min(3600, 30 * 2 ** Math.min(job.attempts, 7)), (e as { retryAfter?: number }).retryAfter || 0);
      await hubServer("outbox.retry", null, { id: job.id, lease: job.lease, error: (e as Error).message.slice(0, 100), delay: retryAfter });
      break;
    }
  }
  return { sent, failed };
}

// ---------------------------------------------------------------- setup helpers (superadmin)
/** Groups the bot has seen recently (after it was added and someone sent a message). */
export async function detectGroups() {
  const updates = await tg<{ message?: { chat: { id: number; title?: string; type: string; is_forum?: boolean } }; my_chat_member?: { chat: { id: number; title?: string; type: string; is_forum?: boolean } } }[]>("getUpdates", { limit: 100, allowed_updates: ["message", "my_chat_member"] });
  const seen = new Map<number, { id: string; title: string; topics: boolean }>();
  for (const u of updates) { const c = u.message?.chat || u.my_chat_member?.chat; if (c && c.type !== "private") seen.set(c.id, { id: String(c.id), title: c.title || "Group", topics: !!c.is_forum }); }
  return [...seen.values()];
}
export async function groupStatus(chat: string) {
  const [info, me] = await Promise.all([tg<{ title: string; is_forum?: boolean }>("getChat", { chat_id: chat }), tg<{ id: number; username: string }>("getMe", {})]);
  const member = await tg<{ status: string; can_manage_topics?: boolean; can_delete_messages?: boolean }>("getChatMember", { chat_id: chat, user_id: me.id });
  return { title: info.title, topics_enabled: !!info.is_forum, bot: "@" + me.username, bot_admin: member.status === "administrator", can_manage_topics: !!member.can_manage_topics };
}
/** Creates any missing topics and returns the full kind → thread id map. */
export async function createTopics(chat: string, existing: Record<string, number>) {
  const topics = { ...existing };
  for (const t of TOPICS) {
    if (topics[t.kind]) continue;
    const topic = await tg<{ message_thread_id: number }>("createForumTopic", { chat_id: chat, name: t.name, icon_color: t.color });
    topics[t.kind] = topic.message_thread_id;
    await tg("sendMessage", { chat_id: chat, message_thread_id: topic.message_thread_id, text: `${t.name}\n${t.about}.` });
    await new Promise(r => setTimeout(r, 400));
  }
  return topics;
}
export async function sendTests(chat: string, topics: Record<string, number>) {
  const results: { kind: string; ok: boolean; error?: string }[] = [];
  for (const t of TOPICS) {
    try { await tg("sendMessage", { chat_id: chat, message_thread_id: topics[t.kind] || undefined, text: `✅ Test · ${t.name}\nFIXIHUB alerts for this topic are working.` }); results.push({ kind: t.kind, ok: true }); }
    catch (e) { results.push({ kind: t.kind, ok: false, error: (e as Error).message }); }
    await new Promise(r => setTimeout(r, 400));
  }
  return results;
}
