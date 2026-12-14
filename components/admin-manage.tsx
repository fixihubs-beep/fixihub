"use client";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useHub } from "./provider";
import { Modal } from "./ui";
import { BookCover } from "./book-cover";
import { money } from "@/lib/rules";
import { hubCall, publicUrl, serverCall, uploadPublicImage } from "@/lib/live";
import { PERMISSION_GROUPS, ROLE_LABEL } from "@/lib/preorder";
import type { Announcement, Book, Campaign, Permission, Profile, Role } from "@/lib/types";

// datetime-local inputs are entered in Malaysia time.
const toLocal = (iso?: string | null) => iso ? new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 16) : "";
const fromLocal = (v: string) => v ? new Date(v + ":00+08:00").toISOString() : "";
const myt = (s: string) => new Date(s).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short" });
const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "book";

function useBusy() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function run(fn: () => Promise<unknown>, done?: () => void) {
    setBusy(true); setError("");
    try { await fn(); done?.(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return { busy, error, run, setError };
}

// ------------------------------------------------------------------ BOOKS & STOCK
export function BooksTab() {
  const h = useHub();
  const [edit, setEdit] = useState<Partial<Book> | null>(null), [stock, setStock] = useState<Book | null>(null), [search, setSearch] = useState("");
  const books = h.data.books.filter(b => `${b.title} ${b.author}`.toLowerCase().includes(search.toLowerCase()));
  return <div className="panel table-panel">
    <div className="workspace-toolbar">
      <label>Search<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
      {h.can("books.manage") && <button className="button primary" onClick={() => setEdit({ active: false, sale_mode: "sale", price: 25, color: "#19b467" })}><Plus size={16} /> Add book</button>}
    </div>
    <div className="table-scroll"><table><thead><tr><th>Book</th><th>Price</th><th>Selling as</th><th>Stock</th><th>Visible</th><th /></tr></thead>
      <tbody>{books.map(b => <tr key={b.id}>
        <td><div className="book-row"><BookCover book={b} small /><div><b>{b.title}</b><br /><small>{b.author}</small></div></div></td>
        <td>{money(b.price)}</td>
        <td>{b.sale_mode === "sale" ? "In stock sale" : b.sale_mode === "preorder" ? "Preorder" : "Browse only"}</td>
        <td>{b.sale_mode === "sale" ? <b className={b.stock <= 5 ? "warn" : ""}>{b.stock}</b> : "—"}</td>
        <td>{b.active ? "Yes" : "Hidden"}</td>
        <td className="row-actions">{h.can("books.manage") && <button className="text-link" onClick={() => setEdit(b)}>Edit</button>}
          {h.can("stock.adjust") && <button className="text-link" onClick={() => setStock(b)}>Stock</button>}</td>
      </tr>)}</tbody></table></div>
    {edit && <BookEditor book={edit} onClose={() => setEdit(null)} />}
    {stock && <StockModal book={stock} onClose={() => setStock(null)} />}
  </div>;
}
function BookEditor({ book, onClose }: { book: Partial<Book>; onClose: () => void }) {
  const h = useHub(); const { busy, error, run, setError } = useBusy();
  const [b, setB] = useState<Partial<Book>>(book);
  const set = (k: keyof Book, v: unknown) => setB(x => ({ ...x, [k]: v }));
  async function upload(file: File | undefined, key: "cover_image" | "back_cover_image") {
    if (!file) return;
    try { const { url } = await uploadPublicImage("covers", file); set(key, url); } catch (e) { setError((e as Error).message); }
  }
  return <Modal title={b.id ? `Edit ${b.title}` : "Add a book"} onClose={onClose}>
    <form className="admin-form" onSubmit={e => { e.preventDefault(); void run(() => h.act("book.save", { ...b, slug: b.slug || slugify(b.title || "") }, "Book saved."), onClose); }}>
      <label>Title<input required value={b.title || ""} onChange={e => set("title", e.target.value)} maxLength={200} /></label>
      <label>Author<input value={b.author || ""} onChange={e => set("author", e.target.value)} /></label>
      <div className="form-row"><label>Category<input value={b.category || ""} onChange={e => set("category", e.target.value)} /></label>
        <label>Price (RM)<input type="number" min={0} step={0.01} required value={b.price ?? ""} onChange={e => set("price", Number(e.target.value))} /></label></div>
      <label>Description<textarea rows={4} value={b.description || ""} onChange={e => set("description", e.target.value)} maxLength={6000} /></label>
      <div className="form-row"><label>Selling as<select value={b.sale_mode} onChange={e => set("sale_mode", e.target.value)}>
        <option value="sale">In-stock sale (uses stock count)</option><option value="preorder">Preorder (uses a launch campaign)</option><option value="catalog_only">Browse only, not for sale</option></select></label>
        <label>Pages<input type="number" min={1} value={b.page_count ?? ""} onChange={e => set("page_count", e.target.value)} /></label></div>
      <div className="form-row"><label>Front cover<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => void upload(e.target.files?.[0], "cover_image")} /></label>
        <label>Back cover (optional)<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => void upload(e.target.files?.[0], "back_cover_image")} /></label></div>
      {b.cover_image && <img src={publicUrl(b.cover_image)} alt="Cover preview" className="cover-preview" />}
      <div className="form-row"><label>Accent colour<input type="color" value={b.color || "#19b467"} onChange={e => set("color", e.target.value)} /></label>
        <label>Sort order (lower first)<input type="number" value={b.sort ?? 100} onChange={e => set("sort", e.target.value)} /></label></div>
      <label>Web address name<input value={b.slug || slugify(b.title || "")} onChange={e => set("slug", slugify(e.target.value))} /></label>
      <label className="checkbox"><input type="checkbox" checked={!!b.active} onChange={e => set("active", e.target.checked)} /> Visible on the website</label>
      {!b.id && b.sale_mode === "sale" && <p className="fineprint">After saving, use “Stock” to add copies.</p>}
      {error && <p className="form-error">{error}</p>}
      <div className="button-row"><button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save book"}</button>
        {b.id && h.profile?.role === "superadmin" && <button type="button" className="button danger" disabled={busy} onClick={() => { if (confirm(`Delete ${b.title} permanently? Books with orders can only be hidden.`)) void run(() => h.act("book.delete", { id: b.id }, "Book deleted."), onClose); }}>Delete</button>}</div>
    </form>
  </Modal>;
}
function StockModal({ book, onClose }: { book: Book; onClose: () => void }) {
  const h = useHub(); const { busy, error, run } = useBusy();
  const [delta, setDelta] = useState(0), [reason, setReason] = useState("");
  return <Modal title={`Stock · ${book.title}`} onClose={onClose}>
    <form className="admin-form" onSubmit={e => { e.preventDefault(); void run(() => h.act("stock.adjust", { book_id: book.id, delta, reason }, "Stock updated."), onClose); }}>
      <p>Now available: <b>{book.stock}</b> → after change: <b>{book.stock + delta}</b></p>
      <label>Add (positive) or remove (negative) copies<input type="number" required value={delta} onChange={e => setDelta(Math.trunc(Number(e.target.value)))} /></label>
      <label>Reason (saved in the log)<input required minLength={3} value={reason} onChange={e => setReason(e.target.value)} placeholder="New delivery from printer / damaged copies / stock count" /></label>
      {error && <p className="form-error">{error}</p>}
      <button className="button primary" disabled={busy || !delta || book.stock + delta < 0}>Save</button>
    </form>
  </Modal>;
}

// ------------------------------------------------------------------ LAUNCHES
export function LaunchesTab() {
  const h = useHub();
  const [edit, setEdit] = useState<Partial<Campaign> | null>(null);
  const preorderBooks = h.data.books.filter(b => b.sale_mode === "preorder" || b.sale_mode === "catalog_only");
  return <div className="panel table-panel">
    <div className="workspace-toolbar"><button className="button primary" onClick={() => setEdit({ active: false, featured: true, capacity: 1000 })}><Plus size={16} /> New launch</button></div>
    <div className="table-scroll"><table><thead><tr><th>Launch</th><th>Book</th><th>Window (MYT)</th><th>Reserved</th><th>Status</th><th /></tr></thead>
      <tbody>{h.data.campaigns.map(c => { const b = h.data.books.find(x => x.id === c.book_id); const now = Date.now();
        const state = !c.active ? "Paused" : now < Date.parse(c.opens_at) ? "Scheduled" : now > Date.parse(c.closes_at) ? "Closed" : "LIVE";
        return <tr key={c.id}><td><b>{c.title}</b>{c.featured && <small> · featured</small>}</td><td>{b?.title}</td>
          <td>{myt(c.opens_at)} → {myt(c.closes_at)}<br /><small>Release {myt(c.release_at)}</small></td>
          <td>{c.reserved} / {c.capacity}<progress value={c.reserved} max={c.capacity} /></td><td><b>{state}</b></td>
          <td><button className="text-link" onClick={() => setEdit(c)}>Edit</button></td></tr>; })}</tbody></table>
      {!h.data.campaigns.length && <p className="workspace-empty">No launches yet. Create one to open a preorder.</p>}</div>
    {edit && <LaunchEditor c={edit} books={preorderBooks.length ? preorderBooks : h.data.books} onClose={() => setEdit(null)} />}
    <p className="fineprint">A launch is live only when it is Active, inside its window, and the store is open (Store & pickup). Activating a launch switches its book to “Preorder”.</p>
  </div>;
}
function LaunchEditor({ c, books, onClose }: { c: Partial<Campaign>; books: Book[]; onClose: () => void }) {
  const h = useHub(); const { busy, error, run } = useBusy();
  const [f, setF] = useState({ ...c, opens_at: toLocal(c.opens_at), closes_at: toLocal(c.closes_at), release_at: toLocal(c.release_at) });
  const set = (k: string, v: unknown) => setF(x => ({ ...x, [k]: v }));
  return <Modal title={c.id ? `Edit ${c.title}` : "New launch"} onClose={onClose}>
    <form className="admin-form" onSubmit={e => { e.preventDefault(); void run(() => h.act("campaign.save", { ...f, opens_at: fromLocal(f.opens_at), closes_at: fromLocal(f.closes_at), release_at: fromLocal(f.release_at) }, "Launch saved."), onClose); }}>
      <label>Book<select required disabled={!!c.id} value={f.book_id || ""} onChange={e => set("book_id", e.target.value)}><option value="">Choose…</option>{books.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}</select></label>
      <label>Launch name<input required value={f.title || ""} onChange={e => set("title", e.target.value)} placeholder="KACAU 2 · First print" /></label>
      <div className="form-row"><label>Opens (MYT)<input type="datetime-local" required value={f.opens_at} onChange={e => set("opens_at", e.target.value)} /></label>
        <label>Closes (MYT)<input type="datetime-local" required value={f.closes_at} onChange={e => set("closes_at", e.target.value)} /></label></div>
      <div className="form-row"><label>Release / pickup from (MYT)<input type="datetime-local" required value={f.release_at} onChange={e => set("release_at", e.target.value)} /></label>
        <label>Copies available<input type="number" min={1} required value={f.capacity || ""} onChange={e => set("capacity", Number(e.target.value))} /></label></div>
      <label className="checkbox"><input type="checkbox" checked={!!f.active} onChange={e => set("active", e.target.checked)} /> Active (customers can preorder inside the window)</label>
      <label className="checkbox"><input type="checkbox" checked={!!f.featured} onChange={e => set("featured", e.target.checked)} /> Featured on the Preorders page</label>
      {error && <p className="form-error">{error}</p>}
      <button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save launch"}</button>
    </form>
  </Modal>;
}

// ------------------------------------------------------------------ ANNOUNCEMENTS
export function AnnouncementsTab() {
  const h = useHub();
  const [edit, setEdit] = useState<Partial<Announcement> | null>(null);
  const now = Date.now();
  return <div className="panel table-panel">
    <div className="workspace-toolbar"><button className="button primary" onClick={() => setEdit({ kind: "banner", tone: "info", active: true })}><Plus size={16} /> New announcement</button></div>
    <div className="table-scroll"><table><thead><tr><th>Announcement</th><th>Type</th><th>Showing</th><th /></tr></thead>
      <tbody>{h.data.allAnnouncements.map(a => { const live = a.active && Date.parse(a.starts_at) <= now && (!a.ends_at || Date.parse(a.ends_at) > now);
        return <tr key={a.id}><td><b>{a.title}</b><br /><small>{a.body.slice(0, 120)}</small></td><td>{a.kind} · {a.tone}</td>
          <td>{live ? <b>LIVE</b> : !a.active ? "Off" : Date.parse(a.starts_at) > now ? "Scheduled" : "Ended"}<br /><small>{myt(a.starts_at)}{a.ends_at ? ` → ${myt(a.ends_at)}` : ""}</small></td>
          <td><button className="text-link" onClick={() => setEdit(a)}>Edit</button></td></tr>; })}</tbody></table>
      {!h.data.allAnnouncements.length && <p className="workspace-empty">No announcements yet.</p>}</div>
    {edit && <AnnouncementEditor a={edit} onClose={() => setEdit(null)} />}
  </div>;
}
function AnnouncementEditor({ a, onClose }: { a: Partial<Announcement>; onClose: () => void }) {
  const h = useHub(); const { busy, error, run } = useBusy();
  const [f, setF] = useState({ ...a, starts_at: toLocal(a.starts_at), ends_at: toLocal(a.ends_at) });
  const set = (k: string, v: unknown) => setF(x => ({ ...x, [k]: v }));
  return <Modal title={a.id ? "Edit announcement" : "New announcement"} onClose={onClose}>
    <form className="admin-form" onSubmit={e => { e.preventDefault(); void run(() => h.act("announcement.save", { ...f, starts_at: fromLocal(f.starts_at || ""), ends_at: fromLocal(f.ends_at || "") }, "Announcement saved."), onClose); }}>
      <label>Headline<input required maxLength={120} value={f.title || ""} onChange={e => set("title", e.target.value)} /></label>
      <label>Message<textarea rows={3} maxLength={2000} value={f.body || ""} onChange={e => set("body", e.target.value)} /></label>
      <div className="form-row"><label>Type<select value={f.kind} onChange={e => set("kind", e.target.value)}><option value="banner">Banner (top of every page)</option><option value="popup">Pop-up (once per visit)</option></select></label>
        <label>Colour<select value={f.tone} onChange={e => set("tone", e.target.value)}><option value="info">Info</option><option value="success">Good news</option><option value="warning">Warning</option></select></label></div>
      <div className="form-row"><label>Button link (optional)<input value={f.link_url || ""} onChange={e => set("link_url", e.target.value)} placeholder="/preorders or https://…" /></label>
        <label>Button text<input value={f.link_label || ""} onChange={e => set("link_label", e.target.value)} placeholder="Preorder now" /></label></div>
      <div className="form-row"><label>Show from (MYT, empty = now)<input type="datetime-local" value={f.starts_at} onChange={e => set("starts_at", e.target.value)} /></label>
        <label>Until (MYT, optional)<input type="datetime-local" value={f.ends_at} onChange={e => set("ends_at", e.target.value)} /></label></div>
      <label className="checkbox"><input type="checkbox" checked={!!f.active} onChange={e => set("active", e.target.checked)} /> Switched on</label>
      {error && <p className="form-error">{error}</p>}
      <div className="button-row"><button className="button primary" disabled={busy}>Save</button>
        {a.id && <button type="button" className="button danger" disabled={busy} onClick={() => void run(() => h.act("announcement.delete", { id: a.id }, "Announcement deleted."), onClose)}>Delete</button>}</div>
    </form>
  </Modal>;
}

// ------------------------------------------------------------------ STORE & PICKUP
export function StoreTab() {
  const h = useHub(); const { busy, error, run } = useBusy();
  const [f, setF] = useState(h.settings);
  useEffect(() => setF(h.settings), [h.settings]);
  if (!f) return <p>Loading settings…</p>;
  const set = (k: string, v: unknown) => setF(x => x && ({ ...x, [k]: v }));
  const save = (patch: object = {}) => run(() => h.act("settings.store", { ...f, ...patch }, "Store settings saved."));
  return <form className="admin-form panel" onSubmit={e => { e.preventDefault(); void save(); }}>
    <div className={"store-switch " + (f.store_open ? "open" : "closed")}>
      <div><b>The store is {f.store_open ? "OPEN" : "CLOSED"}</b><p>{f.store_open ? "Customers can place orders." : "Customers can browse but not order. POS still works."}</p></div>
      <button type="button" className={f.store_open ? "button danger" : "button primary"} disabled={busy} onClick={() => void save({ store_open: !f.store_open })}>{f.store_open ? "Close store" : "Open store"}</button>
    </div>
    <h2>Store</h2>
    <div className="form-row"><label>Store name<input value={f.store_name} onChange={e => set("store_name", e.target.value)} /></label>
      <label>Customer support contact<input value={f.support_contact} onChange={e => set("support_contact", e.target.value)} placeholder="WhatsApp 012-… / email" /></label></div>
    <label>Receipt email for POS sales without a buyer email (CHIP needs one)<input type="email" value={f.receipt_email} onChange={e => set("receipt_email", e.target.value)} /></label>
    <h2>Pickup in store</h2>
    <label className="checkbox"><input type="checkbox" checked={f.pickup_enabled} onChange={e => set("pickup_enabled", e.target.checked)} /> Offer free pickup in store</label>
    <label>Pickup point name<input value={f.pickup_name} onChange={e => set("pickup_name", e.target.value)} placeholder="FIXI Store, Petaling Jaya" /></label>
    <label>Address<textarea rows={2} value={f.pickup_address} onChange={e => set("pickup_address", e.target.value)} /></label>
    <div className="form-row"><label>Opening hours<input value={f.pickup_hours} onChange={e => set("pickup_hours", e.target.value)} placeholder="Mon–Sat 10am–6pm" /></label>
      <label>Instructions<input value={f.pickup_instructions} onChange={e => set("pickup_instructions", e.target.value)} placeholder="Bring your IC; show the QR at the counter" /></label></div>
    <h2>Delivery by post</h2>
    <label className="checkbox"><input type="checkbox" checked={f.shipping_enabled} onChange={e => set("shipping_enabled", e.target.checked)} /> Offer delivery by post (Malaysia)</label>
    <div className="form-row"><label>Postage Semenanjung (RM)<input type="number" min={0} step={0.5} value={f.postage_west} onChange={e => set("postage_west", Number(e.target.value))} /></label>
      <label>Postage Sabah, Sarawak, Labuan (RM)<input type="number" min={0} step={0.5} value={f.postage_east} onChange={e => set("postage_east", Number(e.target.value))} /></label></div>
    <h2>Checkout rules</h2>
    <div className="form-row"><label>Hold unpaid orders for (minutes)<input type="number" min={5} max={1440} value={f.hold_minutes} onChange={e => set("hold_minutes", Number(e.target.value))} /></label>
      <label>Max copies per book per order<input type="number" min={1} value={f.max_per_order} onChange={e => set("max_per_order", Number(e.target.value))} /></label></div>
    <label>POS: cancel unpaid sale after (minutes)<input type="number" min={5} max={120} value={f.pos_hold_minutes} onChange={e => set("pos_hold_minutes", Number(e.target.value))} /></label>
    <h2>Waiting room (for big launches)</h2>
    <label className="checkbox"><input type="checkbox" checked={f.queue_enabled} onChange={e => set("queue_enabled", e.target.checked)} /> Make customers queue before checkout</label>
    <div className="form-row"><label>People checking out at once<input type="number" min={1} value={f.queue_slots} onChange={e => set("queue_slots", Number(e.target.value))} /></label>
      <label>Minutes per turn<input type="number" min={2} max={60} value={f.queue_minutes} onChange={e => set("queue_minutes", Number(e.target.value))} /></label></div>
    {error && <p className="form-error">{error}</p>}
    <button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save settings"}</button>
  </form>;
}

// ------------------------------------------------------------------ PAYMENT SETTINGS (superadmin)
export function PaymentSettingsTab() {
  const h = useHub(); const { busy, error, run, setError } = useBusy();
  const [f, setF] = useState(h.settings), [qr, setQr] = useState<{ path: string; url: string } | null>(null), [confirmQr, setConfirmQr] = useState(false);
  useEffect(() => setF(h.settings), [h.settings]);
  if (!f) return <p>Loading settings…</p>;
  const set = (k: string, v: unknown) => setF(x => x && ({ ...x, [k]: v }));
  const s = h.server;
  return <form className="admin-form panel" onSubmit={e => { e.preventDefault(); if (qr && !confirmQr) return setError("Confirm the QR belongs to the right account.");
    void run(() => h.act("settings.payment", { ...f, qr_path: qr?.path || "" }, "Payment settings saved."), () => setQr(null)); }}>
    <h2>CHIP payment gateway (main)</h2>
    <p>Server connection: {s?.chip ? <b className={s.chip_mode === "live" ? "ok" : "warn"}>{s.chip_mode === "live" ? "Connected · LIVE keys" : "Connected · TEST keys (no real money)"}</b> : <b className="warn">Not configured. Add CHIP_SECRET_KEY and CHIP_BRAND_ID in Vercel.</b>}</p>
    <label className="checkbox"><input type="checkbox" checked={f.chip_enabled} disabled={!s?.chip && !f.chip_enabled} onChange={e => set("chip_enabled", e.target.checked)} /> Accept payments through CHIP (FPX, cards, e-wallets, DuitNow). Also required for the POS.</label>
    <p className="fineprint">The CHIP secret key is never stored in the database or shown here. Change keys in Vercel → Settings → Environment Variables, then redeploy.</p>
    <h2>DuitNow QR backup</h2>
    <label className="checkbox"><input type="checkbox" checked={f.manual_qr_enabled} onChange={e => set("manual_qr_enabled", e.target.checked)} /> Offer “pay by DuitNow QR + upload receipt” (shown when CHIP is off or fails)</label>
    <div className="form-row"><label>Account holder / payee<input value={f.payee} onChange={e => set("payee", e.target.value)} maxLength={150} /></label>
      <label>Bank<input value={f.bank_name} onChange={e => set("bank_name", e.target.value)} maxLength={100} /></label></div>
    <label>Account number<input value={f.account_number} onChange={e => set("account_number", e.target.value)} pattern="[0-9 \-]{0,40}" /></label>
    <label>Extra instructions<textarea rows={2} value={f.payment_instructions} onChange={e => set("payment_instructions", e.target.value)} maxLength={1000} /></label>
    <div className="qr-settings">{(qr?.url || f.qr_url) && <img className="merchant-qr" src={qr?.url || publicUrl(f.qr_url)} alt="DuitNow QR" width={160} height={160} />}
      <label>Upload DuitNow QR (PNG/JPG)<input type="file" accept="image/png,image/jpeg" onChange={async e => { const file = e.target.files?.[0]; if (!file) return;
        try { setQr(await uploadPublicImage("qr", file)); setConfirmQr(false); } catch (err) { setError((err as Error).message); } }} /></label></div>
    {qr && <label className="checkbox"><input type="checkbox" checked={confirmQr} onChange={e => setConfirmQr(e.target.checked)} /> I scanned this QR with my banking app and it shows the correct account name.</label>}
    {error && <p className="form-error">{error}</p>}
    <button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save payment settings"}</button>
  </form>;
}

// ------------------------------------------------------------------ TEAM & ACCESS (superadmin)
type TeamData = { presets: Record<string, Permission[]>; all_permissions: Permission[]; people: Profile[] };
export function TeamTab() {
  const h = useHub();
  const [data, setData] = useState<TeamData | null>(null), [search, setSearch] = useState(""), [edit, setEdit] = useState<Profile | null>(null), [presetEdit, setPresetEdit] = useState<string | null>(null);
  const { error, run } = useBusy();
  const load = (q = search) => run(async () => setData(await hubCall<TeamData>("team.list", { search: q.trim() })));
  useEffect(() => { void load(""); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    <div className="panel table-panel">
      <form className="workspace-toolbar" onSubmit={e => { e.preventDefault(); void load(); }}>
        <label>Find a customer to add to the team<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Their Google email or name" /></label>
        <button className="button secondary">Search</button>
      </form>
      <p className="fineprint">People must sign in to FIXIHUB with Google once before they appear here.</p>
      {error && <p className="form-error">{error}</p>}
      <div className="table-scroll"><table><thead><tr><th>Person</th><th>Role</th><th>Access</th><th>Status</th><th /></tr></thead>
        <tbody>{data?.people.map(p => <tr key={p.id}><td><b>{p.display_name}</b><br /><small>{p.email}</small></td><td>{ROLE_LABEL[p.role]}</td>
          <td><small>{p.role === "superadmin" ? "Everything" : p.role === "customer" ? "—" : `${p.permissions?.length || 0} permissions`}</small></td>
          <td>{p.active ? "Active" : <b className="warn">Disabled</b>}</td>
          <td>{p.id !== h.profile?.id ? <button className="text-link" onClick={() => setEdit(p)}>Edit access</button> : <small>You</small>}</td></tr>)}</tbody></table></div>
    </div>
    <div className="panel"><h2>Role presets</h2><p>Choosing a role fills in these permissions. You can still change any box per person.</p>
      <div className="button-row">{data && Object.keys(data.presets).map(r => <button key={r} className="button secondary" onClick={() => setPresetEdit(r)}>Edit {ROLE_LABEL[r]} preset</button>)}</div></div>
    {edit && data && <PersonEditor person={edit} presets={data.presets} onClose={() => setEdit(null)} onSaved={() => void load()} />}
    {presetEdit && data && <PresetEditor role={presetEdit} perms={data.presets[presetEdit]} onClose={() => setPresetEdit(null)} onSaved={() => void load()} />}
  </>;
}
function PermissionBoxes({ value, onChange, disabled }: { value: Permission[]; onChange: (v: Permission[]) => void; disabled?: boolean }) {
  return <div className="perm-grid">{PERMISSION_GROUPS.map(g => <fieldset key={g.group} disabled={disabled}><legend>{g.group}</legend>
    {g.items.map(([key, label, hint]) => <label key={key} className="checkbox perm"><input type="checkbox" checked={value.includes(key)}
      onChange={e => onChange(e.target.checked ? [...value, key] : value.filter(v => v !== key))} /><span><b>{label}</b><small>{hint}</small></span></label>)}
  </fieldset>)}</div>;
}
function PersonEditor({ person, presets, onClose, onSaved }: { person: Profile; presets: Record<string, Permission[]>; onClose: () => void; onSaved: () => void }) {
  const h = useHub(); const { busy, error, run } = useBusy();
  const [role, setRole] = useState<Role>(person.role), [perms, setPerms] = useState<Permission[]>(person.role === "superadmin" ? [] : person.permissions || []), [active, setActive] = useState(person.active !== false);
  const choose = (r: Role) => { setRole(r); setPerms(r in presets ? [...presets[r]] : []); };
  return <Modal title={`Access · ${person.display_name}`} onClose={onClose}>
    <form className="admin-form" onSubmit={e => { e.preventDefault(); void run(async () => { await hubCall("team.update", { id: person.id, role, permissions: perms, active }); await h.refresh(); h.notify("Access updated and logged."); onSaved(); }, onClose); }}>
      <p className="fineprint">{person.email}</p>
      <label>Role<select value={role} onChange={e => choose(e.target.value as Role)}>{(["customer", "cashier", "staff", "admin", "superadmin"] as Role[]).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
      {role === "superadmin" ? <p className="order-message">Superadmins can do everything, including managing the team and payment settings. Give this to as few people as possible.</p>
        : role === "customer" ? <p>Customers have no workspace access.</p> : <PermissionBoxes value={perms} onChange={setPerms} />}
      <label className="checkbox"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} /> Account active (untick to block this person immediately)</label>
      {error && <p className="form-error">{error}</p>}
      <button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save access"}</button>
    </form>
  </Modal>;
}
function PresetEditor({ role, perms, onClose, onSaved }: { role: string; perms: Permission[]; onClose: () => void; onSaved: () => void }) {
  const { busy, error, run } = useBusy(); const [value, setValue] = useState(perms);
  return <Modal title={`${ROLE_LABEL[role]} preset`} onClose={onClose}>
    <form className="admin-form" onSubmit={e => { e.preventDefault(); void run(async () => { await hubCall("presets.update", { role, permissions: value }); onSaved(); }, onClose); }}>
      <p>Changing a preset affects people you add <i>after</i> this. Existing people keep their current boxes.</p>
      <PermissionBoxes value={value} onChange={setValue} />
      {error && <p className="form-error">{error}</p>}
      <button className="button primary" disabled={busy}>Save preset</button>
    </form>
  </Modal>;
}

// ------------------------------------------------------------------ TELEGRAM (superadmin)
type TgStatus = { configured: boolean; chat_id: string; topics: Record<string, number>; off: string[]; groupError: string;
  group: { title: string; topics_enabled: boolean; bot: string; bot_admin: boolean; can_manage_topics: boolean } | null;
  list: { kind: string; name: string; about: string }[] };
export function TelegramTab() {
  const h = useHub(); const { busy, error, run } = useBusy();
  const [st, setSt] = useState<TgStatus | null>(null), [groups, setGroups] = useState<{ id: string; title: string; topics: boolean }[] | null>(null);
  const [manual, setManual] = useState(""), [msg, setMsg] = useState("");
  const load = () => run(async () => setSt(await serverCall<TgStatus>("/api/telegram")));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const post = (action: string, extra: object = {}) => serverCall<Record<string, unknown>>("/api/telegram", { body: { action, ...extra } });
  if (!st) return <div className="panel">{error ? <p className="form-error">{error}</p> : "Loading Telegram status…"}</div>;
  const g = st.group, ready = !!g && g.topics_enabled && g.bot_admin && g.can_manage_topics;
  const created = st.list.filter(t => st.topics[t.kind]).length;
  const ok = (b: boolean) => <b className={b ? "ok" : "warn"}>{b ? "✓" : "✗"}</b>;
  return <div className="admin-form">
    <div className="panel">
      <h2>1. Bot</h2>
      <p>{ok(st.configured)} {st.configured ? "Bot token is set on the server." : "Add TELEGRAM_BOT_TOKEN in Vercel → Environment Variables, then redeploy. Create the bot with @BotFather."}</p>
      <h2>2. Group</h2>
      {g ? <ul className="plain-list">
        <li>{ok(true)} Group: <b>{g.title}</b> <small>({st.chat_id})</small></li>
        <li>{ok(g.topics_enabled)} Topics turned on {!g.topics_enabled && <small> · Group settings → Topics → on</small>}</li>
        <li>{ok(g.bot_admin)} {g.bot} is an admin {!g.bot_admin && <small> · Group → Administrators → Add {g.bot}</small>}</li>
        <li>{ok(g.can_manage_topics)} Bot can manage topics {!g.can_manage_topics && <small> · edit the bot's admin rights → “Manage topics”</small>}</li>
      </ul> : <p>{st.groupError ? <span className="warn">{st.groupError}</span> : "No group chosen yet."}</p>}
      <p className="fineprint">Add the bot to your group as an admin, send any message in the group (e.g. <code>/start</code>), then press “Find my group”.</p>
      <div className="button-row">
        <button type="button" className="button secondary" disabled={busy || !st.configured} onClick={() => void run(async () => { const r = await post("detect"); setGroups(r.groups as typeof groups); })}>Find my group</button>
        {g && <button type="button" className="button secondary" disabled={busy} onClick={() => void load()}>Re-check</button>}
      </div>
      {groups && (groups.length ? <ul className="plain-list">{groups.map(x => <li key={x.id}><b>{x.title}</b> <small>{x.id}{x.topics ? " · topics on" : " · topics off"}</small>{" "}
        <button type="button" className="text-link" disabled={busy} onClick={() => void run(async () => { await post("use", { chat_id: x.id }); setGroups(null); await load(); })}>Use this group</button></li>)}</ul>
        : <p className="warn">No groups found. Make sure the bot is in the group and someone sent a message in the last 24 hours.</p>)}
      <details><summary>Enter the group ID manually</summary>
        <div className="form-row"><label>Group chat ID<input value={manual} onChange={e => setManual(e.target.value)} placeholder="-1001234567890" /></label>
          <button type="button" className="button secondary" disabled={busy} onClick={() => void run(async () => { await post("use", { chat_id: manual.trim() }); await load(); })}>Use</button></div></details>
    </div>
    <div className="panel">
      <h2>3. Topics ({created}/{st.list.length} created)</h2>
      <div className="button-row">
        <button type="button" className="button primary" disabled={busy || !ready} onClick={() => void run(async () => { await post("setup"); await load(); setMsg("Topics created. Check your group."); })}>
          {created ? "Create missing topics" : "Create all topics"}</button>
        <button type="button" className="button secondary" disabled={busy || !created} onClick={() => void run(async () => {
          const r = await post("test"); const bad = (r.results as { kind: string; ok: boolean; error?: string }[]).filter(x => !x.ok);
          setMsg(bad.length ? "Some failed: " + bad.map(b => `${b.kind} (${b.error})`).join(", ") + ". If a topic was deleted in Telegram, press “Forget topics” then create again." : "Test message sent to every topic."); })}>Send test to every topic</button>
        <button type="button" className="button secondary" disabled={busy || !g} onClick={() => void run(async () => { const r = await post("flush"); setMsg(`Sent ${r.sent ?? 0} waiting message(s).`); })}>Send waiting messages now</button>
        {created > 0 && <button type="button" className="text-link" disabled={busy} onClick={() => { if (confirm("Forget the saved topic IDs? (Topics stay in Telegram; new ones will be created next time.)")) void run(async () => { await post("reset"); await load(); }); }}>Forget topics</button>}
      </div>
      {msg && <p className="ok">{msg}</p>}
      <div className="table-scroll"><table><thead><tr><th>On</th><th>Topic</th><th>What arrives</th><th>Created</th></tr></thead>
        <tbody>{st.list.map(t => <tr key={t.kind}>
          <td><input type="checkbox" aria-label={`Send ${t.name}`} checked={!st.off.includes(t.kind)} disabled={busy} onChange={e => {
            const off = e.target.checked ? st.off.filter(k => k !== t.kind) : [...st.off, t.kind];
            void run(async () => { await h.act("settings.telegram", { off }); setSt({ ...st, off }); }); }} /></td>
          <td><b>{t.name}</b></td><td><small>{t.about}</small></td><td>{st.topics[t.kind] ? `✓ #${st.topics[t.kind]}` : "—"}</td></tr>)}</tbody></table></div>
      <p className="fineprint">Messages include customer names, phones and addresses. Keep the group private and only add your team. Messages are sent with “protect content” (no forwarding/saving).</p>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
      </div>;
}
