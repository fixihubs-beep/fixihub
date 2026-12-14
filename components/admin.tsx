"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { BarChart3, BookOpen, CalendarDays, Download, History, LayoutDashboard, Megaphone, QrCode, Receipt, ScanLine,
  Send, ShieldCheck, ShoppingBag, Store as StoreIcon, Users, Wallet } from "lucide-react";
import { useHub } from "./provider";
import { Empty, Modal } from "./ui";
import { money, csvCell, STATUS_LABEL } from "@/lib/rules";
import { isTeam, PERMISSION_GROUPS, ROLE_LABEL } from "@/lib/preorder";
import { hubCall } from "@/lib/live";
import type { AuditEntry, Order, Payment } from "@/lib/types";
import { AnnouncementsTab, BooksTab, LaunchesTab, PaymentSettingsTab, StoreTab, TeamTab, TelegramTab } from "./admin-manage";

export const myt = (s: string) => new Date(s).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short" });
const ref = (o: Order) => o.ref || "FX-" + (o.number ?? o.id.slice(0, 8));
const total = (o: Order) => Number(o.total ?? Number(o.book_total) + Number(o.shipping_total));
const PAID = ["paid", "preparing", "ready_for_pickup", "shipped", "completed", "refund_requested"];
export function StatusPill({ value }: { value: string }) { return <span className={"status " + value}>{STATUS_LABEL[value] || value.replaceAll("_", " ")}</span>; }
function download(name: string, rows: unknown[][]) {
  const url = URL.createObjectURL(new Blob(["﻿" + rows.map(r => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

type Tab = { id: string; label: string; text: string; icon: typeof ShoppingBag; show: boolean };
export function Admin() {
  const h = useHub();
  const [tab, setTab] = useState("overview");
  const [openOrder, setOpenOrder] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("tab")) setTab(q.get("tab")!);
    if (q.get("order")) setOpenOrder(q.get("order"));
  }, []);
  if (!h.ready) return <div className="page section">Loading workspace…</div>;
  if (!isTeam(h.profile)) return <Empty title="The publisher workspace" text="Sign in with your Google account. A superadmin gives team members access." href="/account" label="Sign in with Google" />;
  const can = h.can, superadmin = h.profile?.role === "superadmin";
  const tabs: Tab[] = [
    { id: "overview", label: "Overview", text: "Today at a glance.", icon: LayoutDashboard, show: true },
    { id: "orders", label: "Orders", text: "Every order and its next step.", icon: ShoppingBag, show: can("orders.view") },
    { id: "payments", label: "QR receipts", text: "Match each transfer to the bank statement before approving.", icon: Receipt, show: can("payments.review") },
    { id: "books", label: "Books & stock", text: "Titles, prices, covers and stock.", icon: BookOpen, show: can("books.manage") || can("stock.adjust") },
    { id: "launches", label: "Launches", text: "Preorder campaigns: when they open, close and release.", icon: CalendarDays, show: can("campaigns.manage") },
    { id: "announcements", label: "Announcements", text: "Banners and pop-ups on the website.", icon: Megaphone, show: can("announcements.manage") },
    { id: "store", label: "Store & pickup", text: "Open or close the store, pickup point, postage and queue.", icon: StoreIcon, show: can("store.manage") },
    { id: "reports", label: "Reports", text: "Paid sales by channel, book and day.", icon: BarChart3, show: can("reports.view") },
    { id: "logs", label: "Activity log", text: "Everything that happened, by whom. Cannot be edited or deleted.", icon: History, show: can("logs.view") },
    { id: "team", label: "Team & access", text: "Who can do what. Superadmin only.", icon: Users, show: superadmin },
    { id: "paymentsettings", label: "Payment settings", text: "CHIP gateway and the DuitNow QR backup. Superadmin only.", icon: Wallet, show: superadmin },
    { id: "telegram", label: "Telegram", text: "One private group, one topic per kind of event. Superadmin only.", icon: Send, show: superadmin },
  ].filter(t => t.show);
  const current = tabs.find(t => t.id === tab) || tabs[0];
  const pendingReceipts = h.data.orders.filter(o => o.payments?.some(p => p.provider === "manual_qr" && p.status === "pending")).length;
  return <div className="admin-layout">
    <aside className="admin-sidebar">
      <span className="eyebrow">PUBLISHER WORKSPACE</span>
      <div className="workspace-name"><ShieldCheck /><div><b>{h.store?.store_name || "FIXIHUB"}</b><small>{ROLE_LABEL[h.profile!.role]} · {h.store?.store_open ? "Store open" : "Store closed"}</small></div></div>
      <nav aria-label="Workspace navigation">
        {tabs.map(t => <button key={t.id} className={current.id === t.id ? "selected" : ""} aria-current={current.id === t.id ? "page" : undefined} onClick={() => setTab(t.id)}>
          <t.icon size={17} aria-hidden="true" /><span>{t.label}</span>
          {t.id === "payments" && pendingReceipts > 0 && <span className="count">{pendingReceipts}</span>}
        </button>)}
        {can("pos.sell") && <Link href="/pos"><QrCode size={17} /><span>POS (sell)</span></Link>}
        {can("pickup.release") && <Link href="/pickup"><ScanLine size={17} /><span>Pickup scanner</span></Link>}
      </nav>
      <div className="sidebar-bottom"><p>Signed in as {h.profile!.display_name}</p><Link href="/profile">Your account ↗</Link></div>
    </aside>
    <section className="admin-content">
      <div className="admin-heading"><div><span className="eyebrow">{h.profile!.display_name}</span><h1>{current.label}</h1><p>{current.text}</p></div></div>
      {!h.backendReady && <p className="form-error">Workspace connection unavailable. Reconnect to load current records.</p>}
      {current.id === "overview" && <Overview go={setTab} open={setOpenOrder} />}
      {current.id === "orders" && <OrdersTab open={setOpenOrder} />}
      {current.id === "payments" && <ReceiptsTab />}
      {current.id === "books" && <BooksTab />}
      {current.id === "launches" && <LaunchesTab />}
      {current.id === "announcements" && <AnnouncementsTab />}
      {current.id === "store" && <StoreTab />}
      {current.id === "reports" && <ReportsTab />}
      {current.id === "logs" && <LogsTab />}
      {current.id === "team" && <TeamTab />}
      {current.id === "paymentsettings" && <PaymentSettingsTab />}
      {current.id === "telegram" && <TelegramTab />}
    </section>
    {openOrder && <OrderModal id={openOrder} onClose={() => setOpenOrder(null)} />}
  </div>;
}

// ------------------------------------------------------------------ OVERVIEW
function Overview({ go, open }: { go: (t: string) => void; open: (id: string) => void }) {
  const h = useHub();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });
  const isToday = (s?: string | null) => !!s && new Date(s).toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" }) === today;
  const o = h.data.orders;
  const paidToday = o.filter(x => isToday(x.paid_at) && PAID.includes(x.status));
  const stats: [string, string, string?][] = h.can("orders.view") ? [
    [String(paidToday.length), "Paid orders today"],
    [money(paidToday.reduce((s, x) => s + total(x), 0)), "Paid today"],
    [String(o.filter(x => x.status === "pending_payment").length), "Awaiting payment"],
    [String(o.filter(x => x.status === "payment_review").length), "Receipts to verify", "payments"],
    [String(o.filter(x => x.status === "paid" || x.status === "preparing").length), "To prepare", "orders"],
    [String(o.filter(x => x.status === "ready_for_pickup").length), "Waiting for pickup", "orders"],
    [String(o.filter(x => x.status === "refund_requested" || x.refund_due || x.status === "payment_issue").length), "Refunds to handle", "orders"],
  ] : [];
  const low = h.data.books.filter(b => b.active && b.sale_mode === "sale" && b.stock <= 5);
  return <>
    <div className="quick-actions">
      {h.can("pos.sell") && <Link className="button primary" href="/pos"><QrCode size={17} /> Open POS</Link>}
      {h.can("pickup.release") && <Link className="button secondary" href="/pickup"><ScanLine size={17} /> Scan pickup QR</Link>}
      {h.can("store.manage") && <button className="button secondary" onClick={() => go("store")}><StoreIcon size={17} /> Store is {h.store?.store_open ? "OPEN" : "CLOSED"}</button>}
    </div>
    {!!stats.length && <div className="stats-grid">{stats.map(([v, l, t]) => <button key={l} className="stat" onClick={() => t && go(t)} disabled={!t}><strong>{v}</strong><span>{l}</span></button>)}</div>}
    {!!low.length && (h.can("stock.adjust") || h.can("books.manage")) && <div className="panel"><h2>Low stock</h2>
      <ul className="plain-list">{low.map(b => <li key={b.id}>{b.title}: <b>{b.stock}</b> left</li>)}</ul>
      <button className="text-link" onClick={() => go("books")}>Adjust stock →</button></div>}
    {h.can("orders.view") && <div className="panel table-panel"><div className="panel-title"><h2>Latest paid orders</h2></div>
      <OrderTable orders={o.filter(x => PAID.includes(x.status)).slice(0, 8)} open={open} /></div>}
    {!h.can("orders.view") && <div className="panel"><p>Your access: {PERMISSION_GROUPS.flatMap(g => g.items).filter(([k]) => h.can(k)).map(([, l]) => l).join(", ") || "none yet"}. Ask a superadmin if you need more.</p></div>}
  </>;
}

// ------------------------------------------------------------------ ORDERS
function OrderTable({ orders, open }: { orders: Order[]; open: (id: string) => void }) {
  return <div className="table-scroll"><table><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total</th><th>Get it</th><th>Status</th><th /></tr></thead>
    <tbody>{orders.map(o => <tr key={o.id}>
      <td data-label="Order"><b>{ref(o)}</b><br /><small>{myt(o.created_at)}{o.channel === "pos" ? " · POS" : ""}</small></td>
      <td data-label="Customer">{o.customer_name}<br /><small>{o.phone}</small></td>
      <td data-label="Items">{o.items.map(i => `${i.quantity}× ${i.title}`).join(", ")}</td>
      <td data-label="Total">{money(total(o))}</td>
      <td data-label="Get it">{o.fulfilment === "pickup" ? "Pickup" : o.fulfilment === "shipping" ? `Post · ${o.region}` : "Counter"}</td>
      <td data-label="Status"><StatusPill value={o.status} />{o.refund_due && <small className="warn"> refund due</small>}</td>
      <td><button className="text-link" onClick={() => open(o.id)}>Open</button></td>
    </tr>)}</tbody></table>{!orders.length && <p className="workspace-empty">No orders here.</p>}</div>;
}
function OrdersTab({ open }: { open: (id: string) => void }) {
  const h = useHub();
  const [search, setSearch] = useState(""), [status, setStatus] = useState("active"), [how, setHow] = useState("all");
  const active = ["pending_payment", "payment_review", "paid", "preparing", "ready_for_pickup", "shipped", "refund_requested", "payment_issue"];
  const list = h.data.orders.filter(o =>
    `${ref(o)} ${o.customer_name} ${o.email} ${o.phone} ${o.items.map(i => i.title).join(" ")}`.toLowerCase().includes(search.trim().toLowerCase())
    && (status === "all" || (status === "active" ? active.includes(o.status) || o.refund_due : o.status === status))
    && (how === "all" || o.fulfilment === how));
  return <div className="panel table-panel">
    <div className="workspace-toolbar">
      <label>Search<input type="search" placeholder="FX-1001, name, phone, book" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <label>Status<select value={status} onChange={e => setStatus(e.target.value)}><option value="active">Needs attention</option><option value="all">All</option>
        {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label>Fulfilment<select value={how} onChange={e => setHow(e.target.value)}><option value="all">All</option><option value="pickup">Pickup</option><option value="shipping">Post</option><option value="counter">POS counter</option></select></label>
      {h.can("reports.view") && <button className="button secondary" onClick={() => download("fixihub-orders.csv", [["Order", "Created", "Channel", "Customer", "Email", "Phone", "Items", "Books", "Postage", "Total", "Fulfilment", "Region", "Address", "Status", "Paid via", "Paid at", "Tracking"],
        ...list.map(o => [ref(o), o.created_at, o.channel, o.customer_name, o.email, o.phone, o.items.map(i => `${i.quantity}x ${i.title}`).join("; "), o.book_total, o.shipping_total, total(o), o.fulfilment, o.region, o.address, o.status, o.payment_method, o.paid_at, o.tracking_number])])}><Download size={16} /> CSV</button>}
    </div>
    <OrderTable orders={list} open={open} />
  </div>;
}

function OrderModal({ id, onClose }: { id: string; onClose: () => void }) {
  const h = useHub();
  const o = h.data.orders.find(x => x.id === id);
  const [note, setNote] = useState(""), [tracking, setTracking] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [history, setHistory] = useState<AuditEntry[] | null>(null);
  useEffect(() => { if (h.can("logs.view")) hubCall<AuditEntry[]>("logs.list", { entity_id: id, limit: 100 }).then(setHistory).catch(() => setHistory([])); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!o) return <Modal title="Order" onClose={onClose}><p>This order is not in your view.</p></Modal>;
  async function run(action: Parameters<typeof h.transition>[1], need = true) {
    if (need && note.trim().length < 3) return setError("Write a short note (what you did or why).");
    setBusy(true); setError("");
    try { await h.transition(o!.id, action, note.trim() || action, tracking); setNote(""); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const fulfil = h.can("orders.fulfil");
  return <Modal title={`${ref(o)} · ${STATUS_LABEL[o.status]}`} onClose={onClose}>
    <div className="order-detail">
      <p><b>{o.customer_name}</b> · {o.email} · {o.phone}</p>
      <p>{o.channel === "pos" ? "POS sale at counter" : o.fulfilment === "pickup" ? "Pickup in store" : `Post to: ${o.address} (${o.region})`}</p>
      <ul className="plain-list">{o.items.map(i => <li key={i.book_id}>{i.quantity}× {i.title} · {money(i.unit_price * i.quantity)}{i.sale_mode === "preorder" ? " · preorder" : ""}</li>)}</ul>
      <p>Books {money(o.book_total)} + {o.fulfilment === "shipping" ? "postage" : "pickup"} {money(o.shipping_total)} = <b>{money(total(o))}</b></p>
      <p className="fineprint">Created {myt(o.created_at)}{o.paid_at ? ` · paid ${myt(o.paid_at)} via ${o.payment_method === "chip" ? "CHIP" : "DuitNow QR"}` : ""}{o.picked_up_at ? ` · collected ${myt(o.picked_up_at)}` : ""}{o.tracking_number ? ` · tracking ${o.tracking_number}` : ""}</p>
      {o.cancel_reason && <p className="order-message">Reason: {o.cancel_reason}</p>}
      {!!o.payments?.length && <><h3>Payments</h3><ul className="plain-list">{o.payments.map(p => <li key={p.id}>{p.provider === "chip" ? "CHIP" : "DuitNow QR"} · {money(p.amount)} · {p.status}{p.is_test ? " (TEST)" : ""}{p.reference ? ` · ref ${p.reference}` : ""}{p.note ? ` · ${p.note}` : ""}</li>)}</ul></>}
      <label>Note for the log (required)<input value={note} onChange={e => setNote(e.target.value)} maxLength={500} placeholder="e.g. Packed by Aisya / Refunded via CHIP portal" /></label>
      {fulfil && o.fulfilment === "shipping" && ["paid", "preparing"].includes(o.status) && <label>Tracking number<input value={tracking} onChange={e => setTracking(e.target.value)} maxLength={120} /></label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="button-row">
        {fulfil && o.status === "paid" && <button className="button secondary" disabled={busy} onClick={() => run("prepare")}>Mark preparing</button>}
        {fulfil && o.fulfilment === "pickup" && ["paid", "preparing"].includes(o.status) && <button className="button primary" disabled={busy} onClick={() => run("ready")}>Ready for pickup</button>}
        {fulfil && o.fulfilment === "shipping" && ["paid", "preparing"].includes(o.status) && <button className="button primary" disabled={busy} onClick={() => run("ship")}>Mark shipped</button>}
        {fulfil && o.status === "shipped" && <button className="button secondary" disabled={busy} onClick={() => run("complete")}>Mark delivered</button>}
        {h.can("orders.cancel") && ["pending_payment", "payment_review", "paid", "preparing", "ready_for_pickup"].includes(o.status) && <button className="button danger" disabled={busy} onClick={() => run("cancel")}>Cancel order{o.status !== "pending_payment" ? " (refund due)" : ""}</button>}
        {h.can("refunds.issue") && (o.status === "refund_requested" || o.status === "payment_issue" || (o.status === "cancelled" && o.refund_due)) && <button className="button danger" disabled={busy} onClick={() => run("refund")}>Refund done</button>}
      </div>
      {o.refund_due || o.status === "refund_requested" ? <p className="fineprint">Refund the money first (CHIP portal → Purchases → Refund, or bank transfer), then press "Refund done" with the reference.</p> : null}
      {history && <><h3>History</h3><ul className="timeline">{history.map(l => <li key={l.id}><small>{myt(l.at)}</small> <b>{l.actor_name}</b> {l.action}{l.detail ? ` · ${l.detail}` : ""}{l.after?.status ? ` → ${String(l.after.status)}` : ""}</li>)}</ul></>}
    </div>
  </Modal>;
}

// ------------------------------------------------------------------ QR RECEIPTS
function ReceiptsTab() {
  const h = useHub();
  const rows = h.data.orders.flatMap(o => (o.payments || []).filter(p => p.provider === "manual_qr").map(p => ({ p, o })))
    .sort((a, b) => Number(b.p.status === "pending") - Number(a.p.status === "pending") || Date.parse(b.p.created_at) - Date.parse(a.p.created_at));
  const [sel, setSel] = useState<{ p: Payment; o: Order } | null>(null);
  const [url, setUrl] = useState(""), [note, setNote] = useState(""), [checked, setChecked] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function decide(approve: boolean) {
    if (approve && !checked) return setError("Tick that you found the transfer in the bank statement.");
    setBusy(true); setError("");
    try { await h.act("payment.review", { id: sel!.p.id, approve, note }, approve ? "Payment approved." : "Receipt rejected."); setSel(null); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="panel table-panel">
    <div className="table-scroll"><table><thead><tr><th>Order</th><th>Customer</th><th>Reference</th><th>Amount</th><th>Status</th><th /></tr></thead>
      <tbody>{rows.map(({ p, o }) => <tr key={p.id}><td>{ref(o)}</td><td>{o.customer_name}</td><td>{p.reference}</td><td>{money(p.amount)}</td><td>{p.status}</td>
        <td><button className="text-link" onClick={async () => { setSel({ p, o }); setNote(""); setChecked(false); setError(""); setUrl(""); try { if (p.receipt_path) setUrl(await h.receipt(p.receipt_path)); } catch (e) { setError((e as Error).message); } }}>
          {p.status === "pending" ? "Review" : "View"}</button></td></tr>)}</tbody></table>
      {!rows.length && <p className="workspace-empty">No QR receipts. When CHIP is working, most payments confirm automatically.</p>}</div>
    {sel && <Modal title={`Receipt · ${ref(sel.o)} · ${money(sel.p.amount)}`} onClose={() => setSel(null)}>
      {url && (sel.p.receipt_path?.endsWith(".pdf") ? <a className="button secondary" href={url} target="_blank" rel="noreferrer">Open PDF receipt</a> : <img src={url} alt="Customer receipt" className="receipt-preview" />)}
      <p>Reference: <b>{sel.p.reference}</b> · Customer: {sel.o.customer_name}</p>
      {sel.p.status === "pending" ? <>
        <label>What you checked (required)<input value={note} onChange={e => setNote(e.target.value)} placeholder="Found in Maybank statement 14/12, RM55.00" /></label>
        <label className="checkbox"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} /> I found this exact amount in the bank account. A screenshot alone is not proof.</label>
        {error && <p className="form-error">{error}</p>}
        <div className="button-row"><button className="button primary" disabled={busy} onClick={() => decide(true)}>Approve</button><button className="button danger" disabled={busy} onClick={() => decide(false)}>Reject</button></div>
      </> : <p>Decision: {sel.p.status} · {sel.p.note}</p>}
    </Modal>}
  </div>;
}

// ------------------------------------------------------------------ REPORTS
function ReportsTab() {
  const h = useHub();
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const paid = h.data.orders.filter(o => PAID.includes(o.status) && o.paid_at && (!from || o.paid_at >= from) && (!to || o.paid_at < to + "T23:59:59"));
  const sum = (list: Order[]) => list.reduce((s, o) => s + total(o), 0);
  const byBook = useMemo(() => {
    const m = new Map<string, { copies: number; amount: number }>();
    for (const o of paid) for (const i of o.items) { const x = m.get(i.title) || { copies: 0, amount: 0 }; x.copies += i.quantity; x.amount += i.quantity * Number(i.unit_price); m.set(i.title, x); }
    return [...m.entries()].sort((a, b) => b[1].amount - a[1].amount);
  }, [paid]);
  const byDay = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of paid) { const d = new Date(o.paid_at!).toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" }); m.set(d, (m.get(d) || 0) + total(o)); }
    return [...m.entries()].sort();
  }, [paid]);
  const refunded = h.data.orders.filter(o => o.status === "refunded");
  return <>
    <div className="workspace-toolbar"><label>From<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label><label>To<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
      <button className="button secondary" onClick={() => download("fixihub-sales-by-book.csv", [["Book", "Copies", "MYR"], ...byBook.map(([t, x]) => [t, x.copies, x.amount.toFixed(2)])])}><Download size={16} /> By book CSV</button>
      <button className="button secondary" onClick={() => download("fixihub-sales-by-day.csv", [["Date", "MYR"], ...byDay.map(([d, v]) => [d, v.toFixed(2)])])}><Download size={16} /> By day CSV</button></div>
    <div className="stats-grid">
      <div className="stat"><strong>{money(sum(paid))}</strong><span>Paid sales ({paid.length} orders)</span></div>
      <div className="stat"><strong>{money(sum(paid.filter(o => o.channel === "online")))}</strong><span>Online</span></div>
      <div className="stat"><strong>{money(sum(paid.filter(o => o.channel === "pos")))}</strong><span>POS</span></div>
      <div className="stat"><strong>{money(sum(paid.filter(o => o.payment_method === "chip")))}</strong><span>Via CHIP</span></div>
      <div className="stat"><strong>{money(sum(paid.filter(o => o.payment_method === "manual_qr")))}</strong><span>Via DuitNow QR</span></div>
      <div className="stat"><strong>{money(sum(refunded))}</strong><span>Refunded ({refunded.length})</span></div>
    </div>
    <div className="panel table-panel"><div className="panel-title"><h2>By book</h2></div><div className="table-scroll"><table><thead><tr><th>Book</th><th>Copies</th><th>Sales</th></tr></thead>
      <tbody>{byBook.map(([t, x]) => <tr key={t}><td>{t}</td><td>{x.copies}</td><td>{money(x.amount)}</td></tr>)}</tbody></table></div></div>
    <div className="panel table-panel"><div className="panel-title"><h2>By day</h2></div><div className="table-scroll"><table><thead><tr><th>Date</th><th>Sales</th></tr></thead>
      <tbody>{byDay.map(([d, v]) => <tr key={d}><td>{d}</td><td>{money(v)}</td></tr>)}</tbody></table></div></div>
    <p className="fineprint">Sales count only paid orders (CHIP confirmed or receipt verified). Book amounts exclude postage.</p>
  </>;
}

// ------------------------------------------------------------------ ACTIVITY LOG
function LogsTab() {
  const [rows, setRows] = useState<AuditEntry[]>([]), [busy, setBusy] = useState(false), [more, setMore] = useState(true), [error, setError] = useState("");
  const [f, setF] = useState({ action: "", outcome: "", from: "", to: "" });
  async function load(reset: boolean) {
    setBusy(true); setError("");
    try {
      const next = await hubCall<AuditEntry[]>("logs.list", { ...f, from: f.from ? f.from + "T00:00:00+08:00" : "", to: f.to ? f.to + "T23:59:59+08:00" : "", limit: 200, offset: reset ? 0 : rows.length });
      setRows(reset ? next : [...rows, ...next]); setMore(next.length === 200);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  useEffect(() => { void load(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (l: AuditEntry) => l.after ? Object.keys(l.after).slice(0, 6).map(k => `${k}: ${l.before && k in l.before ? short(l.before[k]) + " → " : ""}${short(l.after![k])}`).join(" · ") : "";
  return <div className="panel table-panel">
    <form className="workspace-toolbar" onSubmit={e => { e.preventDefault(); void load(true); }}>
      <label>Action<input value={f.action} onChange={e => setF({ ...f, action: e.target.value })} placeholder="order, pickup, team, chip, stock…" /></label>
      <label>Result<select value={f.outcome} onChange={e => setF({ ...f, outcome: e.target.value })}><option value="">All</option><option value="ok">OK</option><option value="denied">Denied</option><option value="error">Error</option></select></label>
      <label>From<input type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></label>
      <label>To<input type="date" value={f.to} onChange={e => setF({ ...f, to: e.target.value })} /></label>
      <button className="button secondary" disabled={busy}>Filter</button>
      <button type="button" className="button secondary" onClick={() => download("fixihub-activity-log.csv", [["Time", "Person", "Role", "Action", "Entity", "ID", "Before", "After", "Detail", "Result", "IP"],
        ...rows.map(l => [l.at, l.actor_name, l.actor_role, l.action, l.entity, l.entity_id, JSON.stringify(l.before), JSON.stringify(l.after), l.detail, l.outcome, l.ip])])}><Download size={16} /> CSV</button>
    </form>
    {error && <p className="form-error">{error}</p>}
    <div className="table-scroll"><table className="log-table"><thead><tr><th>Time</th><th>Who</th><th>Action</th><th>What changed</th><th>Result</th></tr></thead>
      <tbody>{rows.map(l => <tr key={l.id} className={l.outcome}>
        <td>{myt(l.at)}</td><td>{l.actor_name}<br /><small>{l.actor_role}{l.ip ? ` · ${l.ip}` : ""}</small></td>
        <td><b>{l.action}</b><br /><small>{l.entity}{l.entity_id ? ` ${l.entity_id.slice(0, 8)}` : ""}</small></td>
        <td>{change(l)}{l.detail && <><br /><small>{l.detail}</small></>}</td><td>{l.outcome === "ok" ? "✓" : l.outcome.toUpperCase()}</td></tr>)}</tbody></table></div>
    {more && <button className="button secondary" disabled={busy} onClick={() => void load(false)}>{busy ? "Loading…" : "Load more"}</button>}
  </div>;
}
const short = (v: unknown) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s && s.length > 40 ? s.slice(0, 40) + "…" : s; };
