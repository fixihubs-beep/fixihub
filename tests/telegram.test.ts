import test from "node:test";
import assert from "node:assert/strict";
import { notificationText, dispatchNotifications, type OutboxJob } from "../lib/telegram";
import { GET } from "../app/api/notifications/dispatch/route";
const env = { NEXT_PUBLIC_SUPABASE_URL: "https://project.example.test", SUPABASE_SERVICE_ROLE_KEY: "test-service-key", TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "-100123",
  TELEGRAM_TOPIC_LOGIN: "2", TELEGRAM_TOPIC_FEEDBACK: "4", TELEGRAM_TOPIC_ORDER: "6", TELEGRAM_TOPIC_PAYMENT: "8", TELEGRAM_TOPIC_CANCEL: "10" };
test("worker sends every outbox kind to its topic, attaches QR receipts, and acknowledges", async () => {
  const oldFetch = global.fetch, oldEnv = { ...process.env };
  Object.assign(process.env, env);
  const payload = { id: "1", ref: "FX-1001", order_id: "order-123", receipt_path: "u/o/file.pdf", name: "Reader", email: "r@x.my", message: "Help", customer_name: "Reader",
    items: [{ title: "KACAU", quantity: 2 }], total: 60, fulfilment: "pickup", channel: "online", phone: "+60123456789", paid_via: "CHIP", reason: "Damaged" };
  const jobs: OutboxJob[] = (["LOGIN", "ORDER", "PAYMENT", "FEEDBACK", "CANCEL"] as const).map((kind, i) => ({ id: String(i), kind, lease: "lease", attempts: 1, payload }));
  const sent: { url: string; body: any }[] = [], acks: string[] = [];
  global.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/rpc/")) { const b = JSON.parse(String(init?.body)); if (b.p_action === "outbox.claim") return Response.json(jobs.shift() || null); acks.push(b.p_action); return Response.json({ ok: true }); }
    if (url.includes("/storage/")) return new Response("%PDF-test", { headers: { "Content-Type": "application/pdf" } });
    sent.push({ url, body: init?.body instanceof FormData ? init.body : JSON.parse(String(init?.body)) }); return Response.json({ ok: true });
  };
  try {
    assert.deepEqual(await dispatchNotifications(), { sent: 5, failed: 0 });
    assert.deepEqual(acks, ["outbox.sent", "outbox.sent", "outbox.sent", "outbox.sent", "outbox.sent"]);
    assert.equal(sent[0].body.message_thread_id, 2); assert.equal(sent[1].body.message_thread_id, 6); assert.equal(sent[4].body.message_thread_id, 10);
    assert.match(sent[1].body.text, /PAID ORDER FX-1001/); assert.match(sent[1].body.text, /2× KACAU/); assert.match(sent[1].body.text, /Pickup in store/);
    assert.match(sent[2].url, /sendDocument$/); assert.ok(sent[2].body.get("document") instanceof Blob);
    assert.match(sent[4].body.text, /Reason: Damaged/);
  } finally { global.fetch = oldFetch; process.env = oldEnv; }
});
test("worker rejects callers without the scheduler secret", async () => {
  assert.equal((await GET(new Request("https://example.test/api/notifications/dispatch"))).status, 401);
});
test("messages are plain text", () => {
  assert.ok(notificationText({ id: "1", kind: "FEEDBACK", lease: "x", attempts: 1, payload: { name: "<b>R</b>", message: "<script>" } }).includes("<b>R</b>"));
});
test("Telegram rate limits schedule a retry instead of acknowledging", async () => {
  const oldFetch = global.fetch, oldEnv = { ...process.env };
  Object.assign(process.env, env);
  let retry: any;
  global.fetch = async (input, init) => {
    if (String(input).includes("/rpc/")) { const b = JSON.parse(String(init?.body)); if (b.p_action === "outbox.claim") return Response.json({ id: "job", kind: "LOGIN", lease: "lease", attempts: 1, payload: {} }); retry = b; return Response.json({ ok: true }); }
    return Response.json({ ok: false, parameters: { retry_after: 120 } }, { status: 429 });
  };
  try { assert.deepEqual(await dispatchNotifications(), { sent: 0, failed: 1 }); assert.equal(retry.p_action, "outbox.retry"); assert.equal(retry.p_data.delay, 120); }
  finally { global.fetch = oldFetch; process.env = oldEnv; }
});
