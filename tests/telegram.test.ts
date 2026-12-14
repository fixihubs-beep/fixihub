import test from "node:test";
import assert from "node:assert/strict";
import { notificationText, dispatchNotifications, createTopics, TOPICS, type OutboxJob, type Kind } from "../lib/telegram";
import { GET } from "../app/api/notifications/dispatch/route";
const env = { NEXT_PUBLIC_SUPABASE_URL: "https://project.example.test", SUPABASE_SERVICE_ROLE_KEY: "k", TELEGRAM_BOT_TOKEN: "t", SITE_URL: "https://fixihub.seladevs.my" };
const topics = Object.fromEntries(TOPICS.map((t, i) => [t.kind, 100 + i]));
const order = { id: "o1", ref: "FX-1001", customer_name: "Aina", phone: "+60123456789", email: "a@x.my", items: [{ title: "JELIK", quantity: 2 }], total: 50,
  fulfilment: "pickup", paid_via: "CHIP", paid_at: "2026-12-14T03:00:00Z", by: "Aisya" };
const payloads: Record<Kind, Record<string, unknown>> = {
  LOGIN: { display_name: "Aina", email: "a@x.my", role: "customer" },
  RETURNING: { display_name: "Aina", email: "a@x.my", paid_orders: 3, spent: 120, open_orders: 1, last_order: "2026-12-01T00:00:00Z", member_since: "2026-10-01T00:00:00Z" },
  PENDING: { ...order, event: "new", expires_at: "2026-12-14T03:30:00Z" },
  ORDER: order, POS: { ...order, customer_name: "Walk-in customer" },
  PAYMENT: { event: "uploaded", ref: "FX-1001", amount: 50, reference: "DN123", customer_name: "Aina", phone: "+60123456789", receipt_path: "u/o/r.pdf", order_id: "o1" },
  CANCEL: { ...order, event: "refund_requested", reason: "Changed mind" },
  FULFIL: { ...order, event: "ready_for_pickup" },
  STOCK: { title: "JELIK", stock: 2, event: "low" },
  SECURITY: { outcome: "denied", action: "order.refund", actor_name: "Cik", actor_role: "cashier", detail: "Missing permission: refunds.issue", at: "2026-12-14T03:00:00Z" },
  FEEDBACK: { category: "Order issue", name: "Aina", email: "a@x.my", page: "/orders", message: "Help" },
  SUMMARY: { date: "2026-12-13", paid_orders: 4, paid_total: 160, online_total: 100, pos_total: 60, chip_total: 160, qr_total: 0, top_books: [{ title: "JELIK", copies: 3 }],
    new_customers: 2, collected: 1, shipped: 1, cancelled: 0, refunded: 0, expired: 1, now_receipts: 0, now_to_prepare: 2, now_ready: 1, now_refunds: 0, low_stock: [] },
};
test("every topic has a readable message", () => {
  process.env.SITE_URL = env.SITE_URL;
  for (const t of TOPICS) {
    const text = notificationText({ id: "1", kind: t.kind, lease: "l", attempts: 0, payload: payloads[t.kind] });
    assert.ok(text.length > 10 && !text.includes("undefined"), t.kind + ": " + text);
  }
  assert.match(notificationText({ id: "1", kind: "ORDER", lease: "", attempts: 0, payload: order }), /PAID ORDER FX-1001 · RM50.00[\s\S]*2× JELIK[\s\S]*Pickup in store[\s\S]*\/admin\?tab=orders&order=o1/);
  assert.match(notificationText({ id: "1", kind: "CANCEL", lease: "", attempts: 0, payload: payloads.CANCEL }), /REFUND REQUESTED[\s\S]*Refund the customer/);
  assert.match(notificationText({ id: "1", kind: "SECURITY", lease: "", attempts: 0, payload: payloads.SECURITY }), /BLOCKED ATTEMPT[\s\S]*Cik \(cashier\)/);
  assert.match(notificationText({ id: "1", kind: "RETURNING", lease: "", attempts: 0, payload: payloads.RETURNING }), /Paid orders: 3 · Spent: RM120.00/);
});
test("worker routes each kind to its topic, attaches receipts, skips muted topics, acknowledges", async () => {
  const oldFetch = global.fetch, oldEnv = { ...process.env };
  Object.assign(process.env, env);
  const jobs: OutboxJob[] = TOPICS.map((t, i) => ({ id: String(i), kind: t.kind, lease: "lease", attempts: 0, payload: payloads[t.kind] }));
  const sent: { url: string; body: any }[] = [], acks: string[] = [];
  global.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/rpc/")) {
      const b = JSON.parse(String(init?.body));
      if (b.p_action === "telegram.config") return Response.json({ chat_id: "-100123", topics, off: ["RETURNING"] });
      if (b.p_action === "outbox.claim") return Response.json(jobs.shift() || null);
      acks.push(b.p_action); return Response.json({ ok: true });
    }
    if (url.includes("/storage/")) return new Response("%PDF-test", { headers: { "Content-Type": "application/pdf" } });
    sent.push({ url, body: init?.body instanceof FormData ? init.body : JSON.parse(String(init?.body)) }); return Response.json({ ok: true, result: {} });
  };
  try {
    const r = await dispatchNotifications();
    assert.deepEqual(r, { sent: TOPICS.length - 1, failed: 0 });
    assert.equal(acks.filter(a => a === "outbox.sent").length, TOPICS.length);
    const doc = sent.find(s => s.url.endsWith("sendDocument"))!; assert.equal(doc.body.get("message_thread_id"), String(topics.PAYMENT));
    const orderMsg = sent.find(s => !(s.body instanceof FormData) && /PAID ORDER/.test(s.body.text))!; assert.equal(orderMsg.body.message_thread_id, topics.ORDER);
    assert.ok(!sent.some(s => !(s.body instanceof FormData) && /RETURNING/.test(s.body.text)), "muted topic not sent");
  } finally { global.fetch = oldFetch; process.env = oldEnv; }
});
test("topic setup creates only missing topics with allowed colours", async () => {
  const oldFetch = global.fetch, oldEnv = { ...process.env }; Object.assign(process.env, env);
  const created: any[] = []; let n = 500;
  global.fetch = async (input, init) => { const b = JSON.parse(String(init?.body)); if (String(input).endsWith("createForumTopic")) { created.push(b); return Response.json({ ok: true, result: { message_thread_id: n++ } }); } return Response.json({ ok: true, result: {} }); };
  try {
    const out = await createTopics("-100123", { ORDER: 7 });
    assert.equal(out.ORDER, 7); assert.equal(created.length, TOPICS.length - 1);
    const allowed = [0x6FB9F0, 0xFFD67E, 0xCB86DB, 0x8EEE98, 0xFF93B2, 0xFB6F5F];
    assert.ok(created.every(c => allowed.includes(c.icon_color)));
  } finally { global.fetch = oldFetch; process.env = oldEnv; }
});
test("worker rejects callers without the scheduler secret", async () => {
  assert.equal((await GET(new Request("https://example.test/api/notifications/dispatch"))).status, 401);
});
test("rate limits schedule a retry instead of acknowledging", async () => {
  const oldFetch = global.fetch, oldEnv = { ...process.env }; Object.assign(process.env, env);
  let retry: any;
  global.fetch = async (input, init) => {
    if (String(input).includes("/rpc/")) { const b = JSON.parse(String(init?.body));
      if (b.p_action === "telegram.config") return Response.json({ chat_id: "-100123", topics: {}, off: [] });
      if (b.p_action === "outbox.claim") return Response.json({ id: "job", kind: "LOGIN", lease: "lease", attempts: 1, payload: payloads.LOGIN }); retry = b; return Response.json({ ok: true }); }
    return Response.json({ ok: false, description: "Too Many Requests", parameters: { retry_after: 120 } }, { status: 429 });
  };
  try { assert.deepEqual(await dispatchNotifications(), { sent: 0, failed: 1 }); assert.equal(retry.p_action, "outbox.retry"); assert.equal(retry.p_data.delay, 120); }
  finally { global.fetch = oldFetch; process.env = oldEnv; }
});
