import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const V1 = "supabase/production/";
const V2 = process.argv[2] || "supabase/production/v2-hub.sql";
const db = new PGlite();
const ids = { A: "10000000-0000-4000-8000-00000000000a", B: "10000000-0000-4000-8000-00000000000b",
  S: "10000000-0000-4000-8000-00000000000c", C: "10000000-0000-4000-8000-00000000000d", S2: "10000000-0000-4000-8000-00000000000e" };

async function main() {
  await db.exec(`create role anon; create role authenticated; create role service_role;
  create schema auth; create schema storage; create schema realtime;
  create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{"providers":["google"]}');
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema public, auth, storage to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text, metadata jsonb);
  alter table storage.objects enable row level security; grant select, insert on storage.objects to authenticated;
  create table realtime.messages(id serial, topic text, payload jsonb);
  create function realtime.topic() returns text language sql as $$ select 'hub:staff' $$;
  create table realtime.sent(payload jsonb, event text, topic text, private boolean);
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as $$ insert into realtime.sent values(payload,event,topic,private) $$;`);
  // ---- v1 install with real data, to test migration
  for (const f of ["commerce.sql", "payment-settings.sql", "telegram.sql"]) await db.exec(readFileSync(V1 + f, "utf8"));
  await db.exec(`insert into auth.users(id,email,raw_user_meta_data) values
   ('${ids.A}','a@x.my','{"name":"Aina"}'),('${ids.B}','b@x.my','{"name":"Badrul"}'),('${ids.S}','boss@x.my','{"name":"Boss"}'),
   ('${ids.C}','cash@x.my','{"name":"Cashier Cik"}'),('${ids.S2}','s2@x.my','{"name":"Second"}');
   insert into fixihub_live.profiles(id,display_name,email,role) values('${ids.A}','Aina','a@x.my','customer'),('${ids.S}','Boss','boss@x.my','superadmin');
   insert into fixihub_live.orders(id,customer_id,request_id,lease,customer_name,status,quantity,book_total,shipping_total,address,phone,email,country,region,items)
    values('20000000-0000-4000-8000-000000000001','${ids.A}',gen_random_uuid(),gen_random_uuid(),'Aina','confirmed',2,60,5,'No 1 Jalan Satu, KL','+60123456789','a@x.my','MY','Selangor','[]');`);
  // ---- v2 (run twice: must be re-runnable)
  const v2 = readFileSync(V2, "utf8");
  await db.exec(v2);
  await db.exec(v2);
  const as = async (id: string | null) => {
    await db.exec(`reset role; set role ${id ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub','${id || ""}',false);`);
  };
  const server = async () => db.exec(`reset role; set role service_role; select set_config('request.jwt.claim.sub','',false);`);
  const api = async (action: string, data: object = {}) => (await db.query<{ r: any }>("select public.hub_api($1,$2) r", [action, JSON.stringify(data)])).rows[0].r;
  const srv = async (action: string, actor: string | null, data: object = {}) =>
    (await db.query<{ r: any }>("select public.hub_server($1,$2,$3) r", [action, actor, JSON.stringify(data)])).rows[0].r;
  const fails = async (fn: () => Promise<unknown>, match?: RegExp) => {
    try { await fn(); } catch (e) { if (match) assert.match((e as Error).message, match); return; }
    assert.fail("expected failure " + match);
  };
  const root = async (sql: string) => { await db.exec("reset role"); return (await db.query<any>(sql)).rows; };

  // Migration
  let rows = await root(`select count(*)::int n from hub.orders`); assert.equal(rows[0].n, 1, "v1 order migrated");
  rows = await root(`select status, role from hub.orders o join hub.profiles p on p.id=o.customer_id`); assert.equal(rows[0].status, "paid");
  rows = await root(`select role from hub.profiles where id='${ids.S}'`); assert.equal(rows[0].role, "superadmin");
  rows = await root(`select count(*)::int n from hub.books`); assert.equal(rows[0].n, 7);

  // Anonymous catalogue, no table access
  await as(null);
  const cat = await api("catalog"); assert.ok(cat.books.length >= 7); assert.equal(cat.store.store_open, false);
  assert.equal(cat.store.receipt_email, undefined);
  await fails(() => db.query("select * from hub.orders"));
  await fails(() => api("snapshot"), /Sign in/);
  await fails(() => srv("tick", null), /permission denied/);

  // Customer is denied admin actions, and the denial is logged
  await as(ids.B);
  let r = await api("team.list"); assert.equal(r.denied, true);
  r = await api("settings.store", { store_open: true }); assert.equal(r.denied, true);
  await fails(() => api("order.create", { request_id: crypto.randomUUID(), items: [] }), /store is closed/);

  // Superadmin: team & permissions
  await as(ids.C); await api("snapshot"); // creates cashier's profile
  await as(ids.S2); await api("snapshot");
  await as(ids.S);
  const team = await api("team.list", { search: "cash" });
  assert.ok(team.people.some((p: any) => p.id === ids.C));
  r = await api("team.update", { id: ids.C, role: "cashier", permissions: team.presets.cashier, active: true });
  assert.deepEqual(r.permissions.sort(), ["notifications.receive", "pickup.release", "pos.sell"]);
  await fails(() => api("team.update", { id: ids.S, role: "customer", permissions: [], active: true }), /own access/);
  await fails(() => api("team.update", { id: ids.C, role: "cashier", permissions: ["hack.all"], active: true }), /Unknown permission/);
  await fails(() => api("settings.store", { store_open: true }), /payment method/);
  r = await api("settings.payment", { chip_enabled: true }); assert.equal(r.chip_enabled, true);
  r = await api("settings.store", { store_open: true, pickup_enabled: true, pickup_name: "FIXI Store", pickup_address: "12 Jalan Bukit Bintang, KL", pickup_hours: "10am-6pm" });
  assert.equal(r.store_open, true);

  // Books & stock
  const book = await api("book.save", { slug: "test-book", title: "Test Book", author: "X", price: 25, sale_mode: "sale", active: true });
  await fails(() => api("stock.adjust", { book_id: book.id, delta: 5, reason: "" }), /reason/);
  r = await api("stock.adjust", { book_id: book.id, delta: 5, reason: "Delivery from printer" }); assert.equal(r.stock, 5);

  // Customer orders pickup x2; another order exceeding stock fails
  await as(ids.A);
  const contact = { email: "a@x.my", phone: "+60123456789", name: "Aina" };
  const order = await api("order.create", { request_id: crypto.randomUUID(), items: [{ book_id: book.id, quantity: 2 }], fulfilment: "pickup", ...contact });
  assert.equal(order.status, "pending_payment"); assert.equal(Number(order.total), 50); assert.ok(order.pickup_code);
  await fails(() => api("order.create", { request_id: crypto.randomUUID(), items: [{ book_id: book.id, quantity: 1 }], fulfilment: "pickup", ...contact }), /unpaid order/);
  await as(ids.B);
  await fails(() => api("order.create", { request_id: crypto.randomUUID(), items: [{ book_id: book.id, quantity: 4 }], fulfilment: "pickup", email: "b@x.my", phone: "+60123456780" }), /Only 3 copies/);
  r = await api("order.get", { id: order.id }).catch(e => e.message); assert.match(String(r), /unavailable/);

  // CHIP: prepare, attach, verify amount, idempotent paid
  await server();
  await fails(() => srv("chip.prepare", ids.B, { order_id: order.id }), /unavailable/);
  const prep = await srv("chip.prepare", ids.A, { order_id: order.id });
  assert.equal(prep.pickup_code, undefined, "server payload hides pickup code");
  await srv("chip.attach", ids.A, { order_id: order.id, purchase_id: "chip_1", checkout_url: "https://gate.chip-in.asia/p/1", is_test: true });
  await fails(() => srv("chip.sync", null, { purchase_id: "chip_1", status: "paid", total_cents: 100 }), /mismatch/);
  r = await srv("chip.sync", null, { purchase_id: "chip_1", status: "paid", total_cents: 5000, raw: { id: "chip_1" } }); assert.equal(r.status, "paid");
  r = await srv("chip.sync", null, { purchase_id: "chip_1", status: "paid", total_cents: 5000 }); assert.equal(r.duplicate, true);
  rows = await root(`select sound, kind from hub.notifications order by id desc limit 1`); assert.equal(rows[0].sound, "order");
  rows = await root(`select count(*)::int n from realtime.sent where topic='hub:staff'`); assert.ok(rows[0].n >= 1);
  rows = await root(`select count(*)::int n from hub.outbox where kind='ORDER'`); assert.equal(rows[0].n, 1);

  // Cashier: pickup scan + release; no access to other order data or refunds
  await as(ids.C);
  let snap = await api("snapshot"); assert.equal(snap.orders.length, 0, "cashier cannot list orders");
  r = await api("pickup.lookup", { code: "FIXIHUB:" + order.pickup_code.toLowerCase() }); assert.equal(r.can_release, true);
  assert.equal(r.order.phone, "+60123456789");
  r = await api("pickup.release", { code: order.pickup_code }); assert.equal(r.order.status, "completed");
  await fails(() => api("pickup.release", { code: order.pickup_code }), /Already collected/);
  r = await api("pickup.lookup", { code: "NOPE" }); assert.match(r.error, /No order/);
  r = await api("order.transition", { id: order.id, action: "refund", note: "trying" }).catch(e => ({ error: e.message }));
  assert.ok(r.error || r.denied);

  // POS sale: CHIP QR on screen -> paid -> completed at counter
  const sale = await api("pos.create", { request_id: crypto.randomUUID(), items: [{ book_id: book.id, quantity: 1 }] });
  assert.equal(sale.fulfilment, "counter");
  await server();
  await srv("chip.prepare", ids.C, { order_id: sale.id });
  await srv("chip.attach", ids.C, { order_id: sale.id, purchase_id: "chip_pos", checkout_url: "https://x", is_test: true });
  r = await srv("chip.sync", null, { purchase_id: "chip_pos", status: "paid", total_cents: 2500 }); assert.equal(r.status, "completed");
  rows = await root(`select stock from hub.books where id='${book.id}'`); assert.equal(rows[0].stock, 2);

  // Expiry restores stock; customer cancel is silent; staff cancel of paid order is loud
  await as(ids.B);
  const ob = await api("order.create", { request_id: crypto.randomUUID(), items: [{ book_id: book.id, quantity: 2 }], fulfilment: "shipping",
    email: "b@x.my", phone: "+60123456780", country: "MY", region: "Sabah", address: "Lot 5, Jalan Pantai, Kota Kinabalu" });
  assert.equal(Number(ob.shipping_total), 10);
  await root(`update hub.orders set expires_at=now()-interval '1 minute' where id='${ob.id}'`);
  await as(ids.B); snap = await api("snapshot");
  assert.equal(snap.orders.find((o: any) => o.id === ob.id).status, "expired");
  rows = await root(`select stock from hub.books where id='${book.id}'`); assert.equal(rows[0].stock, 2);
  const oc = await api("order.create", { request_id: crypto.randomUUID(), items: [{ book_id: book.id, quantity: 1 }], fulfilment: "pickup", email: "b@x.my", phone: "+60123456780" });
  await api("order.transition", { id: oc.id, action: "cancel", note: "Changed my mind" });
  rows = await root(`select sound from hub.notifications order by id desc limit 1`); assert.equal(rows[0].sound, null);
  const od = await api("order.create", { request_id: crypto.randomUUID(), items: [{ book_id: book.id, quantity: 1 }], fulfilment: "pickup", email: "b@x.my", phone: "+60123456780" });
  await server(); await srv("chip.attach", ids.B, { order_id: od.id, purchase_id: "chip_d", checkout_url: "https://x" });
  await srv("chip.sync", null, { purchase_id: "chip_d", status: "paid", total_cents: 2500 });
  await as(ids.S);
  await api("order.transition", { id: od.id, action: "cancel", note: "Damaged copy, refunding" });
  rows = await root(`select sound from hub.notifications order by id desc limit 1`); assert.equal(rows[0].sound, "cancel");
  r = await api("order.transition", { id: od.id, action: "refund", note: "Refunded via CHIP portal" });
  rows = await root(`select status from hub.orders where id='${od.id}'`); assert.equal(rows[0].status, "refunded");

  // Preorder campaign
  const pre = await api("book.save", { slug: "pre-book", title: "Pre Book", price: 30, sale_mode: "preorder", active: true });
  const camp = await api("campaign.save", { book_id: pre.id, title: "Launch", opens_at: new Date(Date.now() - 3600e3).toISOString(),
    closes_at: new Date(Date.now() + 86400e3).toISOString(), release_at: new Date(Date.now() + 2 * 86400e3).toISOString(), capacity: 3, active: true, featured: true });
  assert.equal(camp.reserved, 0);
  await as(ids.A);
  const op = await api("order.create", { request_id: crypto.randomUUID(), items: [{ book_id: pre.id, quantity: 3 }], fulfilment: "pickup", ...contact });
  await as(ids.B);
  await fails(() => api("order.create", { request_id: crypto.randomUUID(), items: [{ book_id: pre.id, quantity: 1 }], fulfilment: "pickup", email: "b@x.my", phone: "+60123456780" }), /Not enough preorder/);
  await server(); await srv("chip.attach", ids.A, { order_id: op.id, purchase_id: "chip_p", checkout_url: "https://x" });
  await srv("chip.sync", null, { purchase_id: "chip_p", status: "paid", total_cents: 9000 });
  await as(ids.C);
  r = await api("pickup.lookup", { code: op.pickup_code }); assert.equal(r.can_release, false, "not released yet");
  await fails(() => api("pickup.release", { code: op.pickup_code }), /not released/);

  // Announcements, logs, notifications
  await as(ids.S);
  await api("announcement.save", { title: "Launching Friday!", body: "KACAU 2", kind: "banner", tone: "success" });
  await as(null); assert.equal((await api("catalog")).announcements.length, 1);
  await as(ids.S);
  const logs = await api("logs.list", { limit: 500 });
  assert.ok(logs.some((l: any) => l.outcome === "denied" && l.actor_id === ids.B), "denials logged");
  assert.ok(logs.some((l: any) => l.action === "pickup.released"), "pickup logged");
  assert.ok(logs.some((l: any) => l.action === "team.update" && l.after?.role === "cashier"), "permission change logged");
  assert.ok(logs.some((l: any) => l.action === "stock.adjust" && l.detail === "Delivery from printer"), "stock reason logged");
  assert.ok(logs.some((l: any) => l.action === "chip.sync"), "CHIP payment logged");
  await root(`select 1`);
  await fails(() => db.exec(`update hub.audit_log set detail='x'`), /append-only/);
  await fails(() => db.exec(`delete from hub.audit_log`), /append-only/);
  await as(ids.C);
  r = await api("logs.list"); assert.equal(r.denied, true);
  r = await api("notifications.list"); assert.ok(r.items.length >= 3); assert.ok(r.unread >= 3);
  await api("notifications.read"); r = await api("notifications.list"); assert.equal(r.unread, 0);
  await as(ids.A); r = await api("notifications.list"); assert.equal(r.items.length, 0, "customers get no staff alerts");

  // Manual DuitNow QR backup: superadmin publishes QR, customer uploads receipt, staff verifies
  await as(ids.S);
  await fails(() => api("settings.payment", { manual_qr_enabled: true, payee: "FIXI Sdn Bhd" }), /Upload the DuitNow QR/);
  const qr = "qr/" + crypto.randomUUID() + ".png";
  await root(`insert into storage.objects(bucket_id,name) values('hub-public','${qr}')`);
  await as(ids.S);
  r = await api("settings.payment", { manual_qr_enabled: true, payee: "FIXI Sdn Bhd", bank_name: "Maybank", account_number: "5140 1234 5678", qr_path: qr });
  assert.ok(r.qr_url.endsWith(qr));
  await api("stock.adjust", { book_id: book.id, delta: 3, reason: "Restock" });
  await as(ids.B);
  const om = await api("order.create", { request_id: crypto.randomUUID(), items: [{ book_id: book.id, quantity: 1 }], fulfilment: "pickup", email: "b@x.my", phone: "+60123456780" });
  const up = await api("upload.reserve", { order_id: om.id, mime: "image/png" });
  await root(`insert into storage.objects(bucket_id,name) values('fixihub-receipts','${up.path}')`);
  await server();
  r = await srv("receipt.finalize", ids.B, { path: up.path, reference: "DN12345678" }); assert.equal(r.ok, true);
  rows = await root(`select status from hub.orders where id='${om.id}'`); assert.equal(rows[0].status, "payment_review");
  await as(ids.C);
  r = await api("payment.review", { id: "00000000-0000-4000-8000-000000000000" }); assert.equal(r.denied, true, "cashier cannot verify payments");
  await as(ids.S);
  snap = await api("snapshot");
  const pay = snap.orders.find((o: any) => o.id === om.id).payments[0];
  await fails(() => api("payment.review", { id: pay.id, approve: true, note: "" }), /bank/);
  await api("payment.review", { id: pay.id, approve: true, note: "Seen in Maybank statement 14/12" });
  rows = await root(`select status, payment_method from hub.orders where id='${om.id}'`); assert.equal(rows[0].status, "paid");
  assert.equal(rows[0].payment_method, "manual_qr");

  // Last superadmin cannot be removed
  await as(ids.S);
  await api("team.update", { id: ids.S2, role: "superadmin", permissions: [], active: true });
  await as(ids.S2);
  await api("team.update", { id: ids.S, role: "admin", permissions: ["reports.view"], active: true });
  await as(ids.S);
  r = await api("team.list"); assert.equal(r.denied, true, "demoted superadmin loses access immediately");
  await as(ids.S2);
  await fails(() => api("team.update", { id: ids.S2, role: "admin", permissions: [], active: true }), /own access/);

  // Telegram hub: every topic receives its events, each once
  await root(`update hub.profiles set created_at = now() - interval '2 days' where id = '${ids.A}'`);
  await as(ids.A); await api("session.start"); await api("session.start");
  await as(ids.S2);
  await api("stock.adjust", { book_id: book.id, delta: 10, reason: "Big delivery" });
  rows = await root(`select stock from hub.books where id='${book.id}'`);
  await as(ids.S2); await api("stock.adjust", { book_id: book.id, delta: 3 - rows[0].stock, reason: "Count correction" });
  await server(); await srv("summary.enqueue", null, { date: new Date().toISOString().slice(0, 10) }); await srv("summary.enqueue", null, { date: new Date().toISOString().slice(0, 10) });
  const kinds = await root(`select kind, count(*)::int n from hub.outbox group by kind`);
  const count = Object.fromEntries(kinds.map((k: any) => [k.kind, k.n]));
  for (const k of ["LOGIN", "RETURNING", "PENDING", "ORDER", "POS", "PAYMENT", "CANCEL", "FULFIL", "STOCK", "SECURITY", "SUMMARY"]) assert.ok(count[k] > 0, "Telegram topic has events: " + k);
  assert.equal(count.RETURNING, 1, "returning sign-in once per day");
  assert.equal(count.SUMMARY, 1, "one summary per day");
  rows = await root(`select payload from hub.outbox where kind='CANCEL'`);
  assert.ok(rows.some((r: any) => r.payload.event === "refunded") && rows.some((r: any) => r.payload.event === "refund_requested" || r.payload.event === "cancelled"));
  rows = await root(`select payload from hub.outbox where kind='PAYMENT'`);
  assert.ok(rows.some((r: any) => r.payload.event === "uploaded") && rows.some((r: any) => r.payload.event === "paid" && r.payload.by));
  rows = await root(`select payload from hub.outbox where kind='SECURITY'`);
  assert.ok(rows.some((r: any) => r.payload.outcome === "denied") && rows.some((r: any) => r.payload.action === "team.update"));
  rows = await root(`select payload from hub.outbox where kind='FULFIL'`); assert.ok(rows.some((r: any) => r.payload.event === "completed"));
  rows = await root(`select payload from hub.outbox where kind='SUMMARY'`); assert.ok(Number(rows[0].payload.paid_orders) >= 1);
  // Telegram settings: superadmin only
  await as(ids.C); r = await api("settings.telegram", { off: ["RETURNING"] }); assert.equal(r.denied, true);
  await as(ids.S2); r = await api("settings.telegram", { off: ["RETURNING"], chat_id: "-1001234567890" }); assert.deepEqual(r.telegram_off, ["RETURNING"]);
  await fails(() => api("settings.telegram", { off: ["NOPE"] }), /Unknown Telegram topic/);
  await server();
  await fails(() => srv("telegram.save", ids.C, { topics: { ORDER: 5 } }), /Superadmin/);
  r = await srv("telegram.save", ids.S2, { topics: { ORDER: 5, POS: 7 } }); assert.equal(r.topics.ORDER, 5);
  r = await srv("telegram.config", ids.S2); assert.equal(r.is_superadmin, true); assert.equal(r.chat_id, "-1001234567890");

  // Bootstrap function
  rows = await root(`select hub.make_superadmin('nobody@x.my') r`); assert.match(rows[0].r, /No profile/);
  console.log("ALL DATABASE CHECKS PASSED");
}
main().catch(e => { console.error("FAILED:", e); process.exit(1); });
