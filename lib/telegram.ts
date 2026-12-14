// Telegram backup alerts (server-only). The database outbox guarantees each
// alert is sent once, with retries from the scheduled worker.
import { adminClient, hubServer } from "./server";

export type OutboxJob = { id: string; kind: "LOGIN" | "ORDER" | "PAYMENT" | "FEEDBACK" | "CANCEL"; lease: string; attempts: number; payload: Record<string, unknown> };
type Item = { title: string; quantity: number };

export function notificationText(job: OutboxJob) {
  const p = job.payload;
  const line = (label: string, value: unknown) => `${label}: ${String(value ?? "—")}`;
  const items = Array.isArray(p.items) ? (p.items as Item[]).map(i => `${i.quantity}× ${i.title}`).join(", ") : "—";
  const how = p.fulfilment === "pickup" ? "Pickup in store" : p.fulfilment === "shipping" ? `Post · ${p.address}, ${p.region}` : "Counter (POS)";
  switch (job.kind) {
    case "LOGIN": return ["NEW USER", line("Name", p.display_name), line("Email", p.email)].join("\n");
    case "ORDER": return [`PAID ORDER ${p.ref} · ${p.channel === "pos" ? "POS" : "Online"}`, line("Name", p.customer_name), line("Items", items),
      line("Total MYR", p.total), line("Via", p.paid_via), line("Fulfilment", how), line("Phone", p.phone), line("Email", p.email)].join("\n");
    case "CANCEL": return [`CANCELLED / REFUND ${p.ref}`, line("Name", p.customer_name), line("Items", items), line("Total MYR", p.total), line("Reason", p.reason)].join("\n");
    case "PAYMENT": return ["QR RECEIPT · verify in bank before approving", line("Order", p.order_id), line("Reference", p.reference), line("Amount MYR", p.amount)].join("\n");
    case "FEEDBACK": return ["FEEDBACK", line("Category", p.category), line("Name", p.name), line("Email", p.email), line("Page", p.page), String(p.message)].join("\n");
  }
}

export async function dispatchNotifications(userId?: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  const topics = Object.fromEntries(["LOGIN", "ORDER", "PAYMENT", "FEEDBACK", "CANCEL"].map(k => [k, process.env[`TELEGRAM_TOPIC_${k}`] || process.env.TELEGRAM_TOPIC_ORDER]));
  if (!token || !chat) return { sent: 0, failed: 0, skipped: "Telegram not configured" };
  let sent = 0, failed = 0;
  const started = Date.now();
  for (let i = 0; i < (userId ? 4 : 15) && Date.now() - started < 40000; i++) {
    const job = await hubServer<OutboxJob | null>("outbox.claim", userId || null);
    if (!job) break;
    let retryAfter = Math.min(3600, 30 * 2 ** Math.min(job.attempts, 7));
    try {
      const text = notificationText(job);
      const thread = topics[job.kind] && /^[1-9]\d*$/.test(topics[job.kind]!) ? Number(topics[job.kind]) : undefined;
      let response: Response;
      if (job.kind === "PAYMENT" && typeof job.payload.receipt_path === "string") {
        const path = job.payload.receipt_path;
        const receipt = await adminClient().storage.from("fixihub-receipts").download(path);
        if (receipt.error || !receipt.data || receipt.data.size > 10485760) throw Error("Receipt unavailable");
        const form = new FormData();
        form.set("chat_id", chat); if (thread) form.set("message_thread_id", String(thread));
        form.set("caption", text.slice(0, 1024)); form.set("protect_content", "true");
        form.set("document", receipt.data, `receipt-${job.payload.order_id}.${path.split(".").pop()}`);
        response = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: "POST", body: form, signal: AbortSignal.timeout(15000) });
      } else {
        response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(10000),
          body: JSON.stringify({ chat_id: chat, message_thread_id: thread, text: text.slice(0, 4096), protect_content: true, link_preview_options: { is_disabled: true } }),
        });
      }
      const result = await response.json();
      if (!response.ok || !result.ok) { retryAfter = Math.max(retryAfter, Number(result.parameters?.retry_after) || 0); throw Error("Telegram delivery failed"); }
      await hubServer("outbox.sent", null, { id: job.id, lease: job.lease });
      sent++;
      await new Promise(resolve => setTimeout(resolve, 1100));
    } catch {
      failed++;
      await hubServer("outbox.retry", null, { id: job.id, lease: job.lease, error: "Delivery failed; scheduled for retry", delay: retryAfter });
      break;
    }
  }
  return { sent, failed };
}
