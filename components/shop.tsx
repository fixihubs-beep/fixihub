"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { ArrowRight, ArrowUpRight, Clock, CreditCard, MapPin, Minus, Plus, QrCode, ShoppingBag, Store as StoreIcon, Trash2, Truck, Upload } from "lucide-react";
import { useHub } from "./provider";
import { Empty, Status } from "./ui";
import { BookCover } from "./book-cover";
import { CardPreview } from "./card-preview";
import { BookSynopsis, BookInsights } from "./book-editorial";
import { DeliveryFields, deliveryFromForm } from "./delivery-fields";
import { availability, money, quote, STATUS_LABEL } from "@/lib/rules";
import { publicUrl, serverCall } from "@/lib/live";
import type { Order } from "@/lib/types";

export const date = (s: string) => new Date(s).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" });
export const time = (s: string) => new Date(s).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short" });
const orderRef = (o: Order) => o.ref || "FX-" + (o.number ?? o.id.slice(0, 8).toUpperCase());

/** Renders any text as a QR image (pickup codes, CHIP checkout links). */
export function QrImage({ value, size = 220, label }: { value: string; size?: number; label: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { width: size * 2, margin: 1, errorCorrectionLevel: "M" }).then(url => { if (alive) setSrc(url); }).catch(() => setSrc(""));
    return () => { alive = false; };
  }, [value, size]);
  return src ? <img className="qr-image" src={src} width={size} height={size} alt={label} /> : <div className="qr-image" style={{ width: size, height: size }} aria-label="Generating QR" />;
}

function Countdown({ until, onEnd }: { until: string; onEnd?: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000));
  useEffect(() => { if (left === 0) onEnd?.(); }, [left === 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return <span className="countdown"><Clock size={14} /> {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} left to pay</span>;
}

// ------------------------------------------------------------------ PRODUCT
export function Product({ id }: { id: string }) {
  const h = useHub();
  const b = h.data.books.find(b => (b.id === id || b.slug === id) && b.active);
  if (!b) return <Empty title="Book not found" text="This title may no longer be displayed." href="/catalog" label="Browse books" />;
  const state = availability(b, h.data.campaigns, h.store);
  const c = state.campaign;
  const sellable = b.sale_mode === "sale" || b.sale_mode === "preorder";
  return <div className="page section">
    <div className="breadcrumbs"><Link href="/catalog">All books</Link><span>/</span>{b.title}</div>
    <div className="product-grid">
      <div className="product-art"><div className="product-preview"><CardPreview book={b} detail /></div></div>
      <div className="product-copy">
        <span className="eyebrow">{b.sale_mode === "preorder" ? "PREORDER" : b.sale_mode === "sale" ? "IN THE SHOP" : "FROM THE CATALOGUE"}</span>
        <h1>{b.title}</h1>
        <p className="author">by {b.author}</p>
        {sellable && <div className="product-price">{money(b.price)} <small>per copy</small></div>}
        <BookSynopsis book={b} />
        <button className="button primary wide" disabled={!h.ready || !state.buyable} onClick={() => h.add(b)}>
          {state.buyable ? (b.sale_mode === "preorder" ? "Preorder a copy" : "Add to bag") : state.label}{state.buyable && <Plus size={18} />}
        </button>
        {state.buyable && <Link className="text-link cart-shortcut" href="/cart">View your bag <ShoppingBag size={16} /></Link>}
        <div className="product-details">
          <div><span>Availability</span><b>{state.label}</b></div>
          {c && <div><span>Preorder window</span><b>{date(c.opens_at)} – {date(c.closes_at)}</b></div>}
          {c && <div><span>Expected release</span><b>{date(c.release_at)}</b></div>}
          {c && <div><span>Copies</span><b>{Math.max(0, c.capacity - c.reserved).toLocaleString()} of {c.capacity.toLocaleString()} left</b></div>}
          {b.page_count && <div><span>Pages</span><b>{b.page_count}</b></div>}
          {sellable && h.store && <div><span>Get it</span><b>{[h.store.pickup_enabled && "Pickup in store (free)", h.store.shipping_enabled && `Post from ${money(h.store.postage_west)}`].filter(Boolean).join(" · ") || "—"}</b></div>}
        </div>
        <BookInsights book={b} />
      </div>
    </div>
  </div>;
}

// ------------------------------------------------------------------ PREORDERS
export function Preorders() {
  const h = useHub();
  const list = h.data.books.filter(b => b.active && b.sale_mode === "preorder")
    .map(b => ({ b, state: availability(b, h.data.campaigns, h.store) }))
    .sort((x, y) => Number(!!y.state.campaign?.featured) - Number(!!x.state.campaign?.featured));
  if (!list.length) return <Empty title="More stories are on the way." text="Check back for the next FIXIHUB preorder." href="/catalog" label="Explore the bookshelf" />;
  return <div className="page section preorder-page">
    <header className="preorder-heading"><div><span className="eyebrow">FIXIHUB / UPCOMING EDITIONS</span><h1>Preorders.</h1></div>
      <Link className="text-link" href="/orders">My orders <ArrowUpRight size={16} /></Link></header>
    {list.map(({ b, state }) => <section className="preorder-feature" key={b.id}>
      <Link className="preorder-cover" href={`/books/${b.id}`} aria-label={`Explore ${b.title}`}><BookCover book={b} priority /></Link>
      <div className="preorder-offer">
        <div className="preorder-status"><span className="eyebrow">{state.campaign?.featured ? "FEATURED PREORDER" : "PREORDER"}</span><span className="status">{state.label}</span></div>
        <h2>{b.title}</h2>
        <p className="preorder-author">{b.author}{b.page_count ? ` · ${b.page_count} pages` : ""}</p>
        <p className="preorder-description">{b.description}</p>
        <div className="preorder-price"><strong>{money(b.price)}</strong><span>per copy</span></div>
        {state.campaign && <p className="fineprint">Window {date(state.campaign.opens_at)} – {date(state.campaign.closes_at)} · expected release {date(state.campaign.release_at)} ·{" "}
          {Math.max(0, state.campaign.capacity - state.campaign.reserved).toLocaleString()} copies left</p>}
        <div className="preorder-actions">
          <button className="button primary" disabled={!state.buyable} onClick={() => h.add(b)}>{state.buyable ? "Preorder a copy" : state.label}<Plus size={17} /></button>
          <Link className="text-link" href="/cart">View bag <ShoppingBag size={16} /></Link>
        </div>
      </div>
    </section>)}
  </div>;
}

// ------------------------------------------------------------------ CART / CHECKOUT
export function Cart() {
  const h = useHub(), router = useRouter();
  const account = h.profile?.id || "guest";
  const pickupOn = !!h.store?.pickup_enabled, shipOn = !!h.store?.shipping_enabled;
  const [fulfilment, setFulfilment] = useState<"pickup" | "shipping">(pickupOn ? "pickup" : "shipping");
  const [region, setRegion] = useState(h.profile?.delivery?.region || "");
  const [email, setEmail] = useState<{ account: string; value: string } | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [key] = useState(() => crypto.randomUUID());
  const how = fulfilment === "pickup" && !pickupOn ? "shipping" : fulfilment === "shipping" && !shipOn ? "pickup" : fulfilment;
  let q: ReturnType<typeof quote> | null = null, quoteError = "";
  try { if (h.cart.length) q = quote(h.cart, h.data.books, h.data.campaigns, h.store, Date.now(), { fulfilment: how, region }); } catch (e) { quoteError = (e as Error).message; }
  if (!h.ready) return <div className="page section">Loading your bag…</div>;
  if (!h.cart.length) return <Empty title="Your bag is empty." text="Find your next story on the shelf." href="/catalog" label="Browse books" />;
  const contactEmail = email?.account === account ? email.value : h.profile?.email || "";
  return <div className="page section cart-page">
    <div className="page-intro"><span className="eyebrow">YOUR BAG</span><h1>Checkout.</h1><p>Copies are held for {h.store?.hold_minutes ?? 30} minutes after you place the order, until you pay.</p></div>
    <form className="checkout-grid compact-checkout"
      onChange={e => { const f = new FormData(e.currentTarget); if (f.get("region") !== null) setRegion(String(f.get("region") || "")); }}
      onSubmit={async e => {
        e.preventDefault(); setBusy(true); setError("");
        try {
          if (!navigator.onLine) throw Error("Reconnect before placing an order.");
          const form = new FormData(e.currentTarget);
          let input;
          if (how === "shipping") {
            const d = deliveryFromForm(e.currentTarget);
            if (d.country !== "MY") throw Error("Delivery is available within Malaysia only.");
            input = { fulfilment: how, name: String(form.get("recipient") || h.profile?.display_name || ""), email: contactEmail, phone: d.phone, address: d.address, region: d.region };
          } else {
            const digits = String(form.get("pickup_phone") || "").replace(/[\s()-]/g, "").replace(/^\+?60/, "").replace(/^0+/, "");
            if (!/^\d{8,11}$/.test(digits)) throw Error("Enter a valid Malaysian phone number.");
            input = { fulfilment: how, name: String(form.get("pickup_name") || "").trim() || h.profile?.display_name || "", email: contactEmail, phone: "+60" + digits };
          }
          const order = await h.placeOrder(input as Parameters<typeof h.placeOrder>[0], key);
          if (h.store?.chip_enabled) { try { await h.payChip(order.id); return; } catch (err) { h.notify((err as Error).message); } }
          router.push("/orders");
        } catch (e) { setError((e as Error).message); setBusy(false); }
      }}>
      <div>
        {h.cart.map(i => {
          const b = h.data.books.find(b => b.id === i.book_id);
          return <div className="cart-line" key={i.book_id}>
            {b && <BookCover book={b} small />}
            <div><h3>{b?.title || "Unavailable book"}</h3><p>{b?.author}{b?.sale_mode === "preorder" ? " · Preorder" : ""}</p>
              <div className="quantity">
                <button type="button" aria-label="Decrease quantity" onClick={() => h.setCart(old => old.map(x => x.book_id === i.book_id ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x))}><Minus size={14} /></button>
                <span>{i.quantity}</span>
                <button type="button" aria-label="Increase quantity" onClick={() => h.setCart(old => old.map(x => x.book_id === i.book_id ? { ...x, quantity: x.quantity + 1 } : x))}><Plus size={14} /></button>
              </div></div>
            <div className="cart-line-end"><strong>{money((b?.price || 0) * i.quantity)}</strong>
              <button type="button" aria-label="Remove book" onClick={() => h.setCart(old => old.filter(x => x.book_id !== i.book_id))}><Trash2 size={17} /></button></div>
          </div>;
        })}
        <section className="checkout-details" aria-labelledby="how-heading">
          <h2 id="how-heading">How do you want it?</h2>
          <div className="choice-row" role="radiogroup">
            {pickupOn && <label className={"choice" + (how === "pickup" ? " selected" : "")}><input type="radio" name="fulfilment" checked={how === "pickup"} onChange={() => setFulfilment("pickup")} />
              <StoreIcon size={18} /><span><b>Pickup in store</b><small>Free · {h.store?.pickup_name || "our store"}</small></span></label>}
            {shipOn && <label className={"choice" + (how === "shipping" ? " selected" : "")}><input type="radio" name="fulfilment" checked={how === "shipping"} onChange={() => setFulfilment("shipping")} />
              <Truck size={18} /><span><b>Post to me</b><small>{money(h.store?.postage_west || 0)} Semenanjung · {money(h.store?.postage_east || 0)} Sabah, Sarawak, Labuan</small></span></label>}
          </div>
          {how === "pickup" && h.store && <div className="pickup-info"><MapPin size={16} /><div><b>{h.store.pickup_name}</b><p>{h.store.pickup_address}</p>
            {h.store.pickup_hours && <p>Hours: {h.store.pickup_hours}</p>}{h.store.pickup_instructions && <p className="fineprint">{h.store.pickup_instructions}</p>}
            <p className="fineprint">After payment you get a pickup QR in My orders. Show it at the counter.</p></div></div>}
          <h2>Contact</h2>
          <label>Email<input type="email" required maxLength={200} value={contactEmail} onChange={e => setEmail({ account, value: e.target.value })} autoComplete="email" /></label>
          {how === "pickup" ? <>
            <label>Name for pickup<input name="pickup_name" required maxLength={100} defaultValue={h.profile?.display_name || ""} autoComplete="name" /></label>
            <label>Phone (Malaysia)<input name="pickup_phone" required inputMode="tel" placeholder="012 345 6789" defaultValue={h.profile?.delivery?.phone || ""} autoComplete="tel-national" /></label>
          </> : <DeliveryFields key={account} initial={h.profile?.delivery} />}
        </section>
      </div>
      <aside className="checkout-summary checkout-receipt" aria-label="Order summary">
        <div className="receipt-brand">FIXI<span>HUB</span></div>
        <h2>Order summary</h2>
        <div className="summary-line"><span>Books</span><b>{money(q?.book_total || 0)}</b></div>
        <div className="summary-line"><span>{how === "pickup" ? "Pickup" : region ? "Postage" : "Postage (choose state)"}</span><b>{how === "pickup" ? "Free" : money(q?.shipping_total || 0)}</b></div>
        <div className="summary-line total"><span>Total</span><b>{money((q?.book_total || 0) + (q?.shipping_total || 0))}</b></div>
        <p className="receipt-note">{h.store?.chip_enabled ? "Pay securely with FPX online banking, card or e-wallet via CHIP." : "Pay by DuitNow QR, then upload your receipt."}</p>
        {!h.profile && <Link className="button secondary wide" href="/account">Sign in with Google</Link>}
        {(error || quoteError) && <p className="form-error" role="alert">{error || quoteError}</p>}
        <button className="button primary wide" disabled={!h.commerceAvailable || !h.profile || busy || !q}>
          {busy ? "Opening payment…" : !h.commerceAvailable ? "Store closed" : "Place order & pay"}<ArrowRight size={17} />
        </button>
      </aside>
    </form>
  </div>;
}

// ------------------------------------------------------------------ PAYMENT PANEL
export function PayPanel({ order }: { order: Order }) {
  const h = useHub();
  const [manual, setManual] = useState(!h.store?.chip_enabled);
  const [file, setFile] = useState<File | null>(null), [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const s = h.store;
  const total = Number(order.total ?? order.book_total + order.shipping_total);
  const openReceipt = order.payments?.some(p => p.provider === "manual_qr" && p.status === "pending");
  if (openReceipt) return <p className="order-message">We received your transfer receipt and are checking it against the bank statement.</p>;
  return <div className="pay-panel">
    {order.status === "pending_payment" && order.expires_at && <Countdown until={order.expires_at} onEnd={() => void h.refresh()} />}
    {s?.chip_enabled && order.status === "pending_payment" && <button className="button primary" disabled={busy} onClick={async () => {
      setBusy(true); setError("");
      try { await h.payChip(order.id); } catch (e) { setError((e as Error).message + (s.manual_qr_enabled ? " You can also pay by DuitNow QR below." : "")); setManual(!!s.manual_qr_enabled); setBusy(false); }
    }}><CreditCard size={17} /> {busy ? "Opening CHIP…" : `Pay ${money(total)} now`}</button>}
    {s?.chip_enabled && s.manual_qr_enabled && !manual && <button className="text-link" onClick={() => setManual(true)}>Having trouble? Pay by DuitNow QR instead</button>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {manual && s?.manual_qr_enabled && <div className="payment-instructions">
      {s.qr_url && <img className="merchant-qr" src={publicUrl(s.qr_url)} alt="DuitNow QR code" width={180} height={180} />}
      <div><span className="eyebrow">DUITNOW QR · BACKUP</span><h3>{money(total)}</h3>
        <p>Payee: <strong>{s.payee}</strong></p>
        {s.bank_name && <p>Bank: <strong>{s.bank_name}</strong>{s.account_number && <><br />Account: <strong>{s.account_number}</strong></>}</p>}
        {s.payment_instructions && <p>{s.payment_instructions}</p>}
        <p>Put <strong>{orderRef(order)}</strong> in the transfer reference. Pay once, then upload your receipt.</p>
        <form className="receipt-form" onSubmit={async e => {
          e.preventDefault(); if (!file) return setError("Choose your receipt file.");
          setBusy(true); setError("");
          try { await h.upload(order.id, file, reference); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
        }}>
          <label>Receipt (JPG, PNG or PDF, max 10 MB)<input type="file" accept="image/jpeg,image/png,application/pdf" onChange={e => setFile(e.target.files?.[0] || null)} required /></label>
          <label>Transfer reference / transaction ID<input value={reference} onChange={e => setReference(e.target.value)} required minLength={3} maxLength={120} /></label>
          <button className="button secondary" disabled={busy}><Upload size={16} /> {busy ? "Uploading…" : "Submit receipt"}</button>
        </form>
        <p className="fineprint">Help: {s.support_contact || "contact the store"}. If you already paid, do not pay again.</p>
      </div>
    </div>}
    {!s?.chip_enabled && !s?.manual_qr_enabled && <p>Payment is temporarily unavailable. Do not transfer money. {s?.support_contact}</p>}
  </div>;
}

// ------------------------------------------------------------------ ORDERS
export function Orders() {
  const h = useHub();
  const [filter, setFilter] = useState("active");
  const [busy, setBusy] = useState(false);
  const orders = h.data.orders.filter(o => o.customer_id === h.profile?.id).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const closed = ["cancelled", "expired", "refunded", "completed"];
  const visible = orders.filter(o => filter === "all" || (filter === "active" ? !closed.includes(o.status) : closed.includes(o.status)));
  async function act(id: string, action: "cancel" | "request_refund") {
    const note = action === "cancel" ? "Cancelled by customer before payment." : window.prompt("Why do you want a refund?") || "";
    if (action === "request_refund" && note.trim().length < 3) return;
    setBusy(true);
    try { await h.transition(id, action, note); } catch (e) { h.notify((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="page section orders-page">
    <div className="page-intro"><span className="eyebrow">YOUR ORDERS</span><h1>My orders.</h1><p>Pay, track, and collect.</p></div>
    {!h.profile ? <Empty title="Sign in to view your orders" text="Your orders are linked to your Google account." href="/account" label="Sign in" />
    : !orders.length ? <Empty title="No orders yet." text="Find your next story on the shelf." href="/catalog" label="Browse books" />
    : <div className="preorder-orders">
      <div className="orders-toolbar"><div role="group" aria-label="Filter orders">
        {[["active", "In progress"], ["closed", "Closed"], ["all", "All"]].map(([v, l]) => <button type="button" key={v} aria-pressed={filter === v} onClick={() => setFilter(v)}>{l}</button>)}
      </div><span role="status">{visible.length} {visible.length === 1 ? "order" : "orders"}</span></div>
      {!visible.length && <p className="orders-filter-empty">Nothing here. <button className="text-link" onClick={() => setFilter("all")}>Show all</button></p>}
      {visible.map(o => <article className="panel order-card" key={o.id}>
        <div className="order-top"><div><span className="eyebrow">ORDER / {orderRef(o)}</span><p>{date(o.created_at)} · {o.fulfilment === "pickup" ? "Pickup in store" : "Post"}</p></div>
          <span className={"status " + o.status}>{STATUS_LABEL[o.status] || o.status}</span></div>
        {o.items.map(i => <div className="order-item" key={i.book_id}><span>{i.quantity}× {i.title}</span><b>{money(i.unit_price * i.quantity)}</b></div>)}
        <div className="order-item"><span>{o.fulfilment === "pickup" ? "Pickup" : "Postage"}</span><b>{Number(o.shipping_total) ? money(o.shipping_total) : "Free"}</b></div>
        <div className="order-item total"><span>Total</span><b>{money(Number(o.total ?? o.book_total + o.shipping_total))}</b></div>
        {(o.status === "pending_payment" || (o.status === "expired" && h.store?.manual_qr_enabled && Date.parse(o.created_at) > Date.now() - 7 * 864e5)) && <>
          {o.status === "expired" && <p className="order-message">Your reservation expired. Already transferred by DuitNow? Upload the receipt and we'll try to re-reserve your copies. Do not pay again.</p>}
          <PayPanel order={o} /></>}
        {o.status === "payment_review" && <p className="order-message">We're verifying your transfer. This usually takes less than a working day.</p>}
        {o.fulfilment === "pickup" && ["paid", "preparing", "ready_for_pickup"].includes(o.status) && o.pickup_code && <div className="pickup-ticket">
          <QrImage value={"FIXIHUB:" + o.pickup_code} size={180} label={`Pickup QR for ${orderRef(o)}`} />
          <div><span className="eyebrow">{o.status === "ready_for_pickup" ? "READY FOR PICKUP" : "PICKUP QR"}</span>
            <h3>{o.status === "ready_for_pickup" ? "Your books are waiting." : "We'll tell you when it's ready."}</h3>
            <p>Show this QR at the counter. Code: <strong className="mono">{o.pickup_code}</strong></p>
            {h.store && <p><MapPin size={14} /> {h.store.pickup_name} · {h.store.pickup_address}{h.store.pickup_hours ? ` · ${h.store.pickup_hours}` : ""}</p>}
            <p className="fineprint">Keep this code private. Anyone with it can collect your order.</p></div>
        </div>}
        {o.status === "completed" && o.picked_up_at && <p className="order-message">Collected on {time(o.picked_up_at)}. Enjoy the read!</p>}
        {o.status === "shipped" && <p className="order-message">Shipped. Tracking: <strong>{o.tracking_number}</strong></p>}
        {o.status === "payment_issue" && <p className="order-message">Your payment arrived after the copies ran out. We'll refund you. Contact {h.store?.support_contact || "the store"} if you have questions.</p>}
        {o.status === "cancelled" && o.refund_due && <p className="order-message">Cancelled by the store: {o.cancel_reason}. A refund is being arranged.</p>}
        <div className="order-actions">
          {o.status === "pending_payment" && <button className="text-link" disabled={busy} onClick={() => void act(o.id, "cancel")}>Cancel order</button>}
          {["paid", "preparing", "ready_for_pickup"].includes(o.status) && <button className="text-link" disabled={busy} onClick={() => void act(o.id, "request_refund")}>Request refund</button>}
        </div>
      </article>)}
    </div>}
  </div>;
}

// ------------------------------------------------------------------ CHIP RETURN PAGE
export function PayReturn({ id }: { id: string }) {
  const h = useHub();
  const [order, setOrder] = useState<Order | null>(null), [error, setError] = useState(""), [tries, setTries] = useState(0);
  useEffect(() => {
    if (!h.profile) return;
    let alive = true, n = 0;
    async function poll() {
      try {
        const o = await serverCall<Order>(`/api/pay/status?order=${id}`);
        if (!alive) return; setOrder(o); setTries(++n);
        if (o.status === "pending_payment" && n < 40) setTimeout(poll, 3000); else void h.refresh();
      } catch (e) { if (alive) setError((e as Error).message); }
    }
    void poll();
    return () => { alive = false; };
  }, [id, h.profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!h.profile) return <Empty title="Sign in to see your payment" text="Use the same Google account you ordered with." href="/account" label="Sign in" />;
  const paid = order && !["pending_payment", "expired", "cancelled"].includes(order.status);
  return <div className="page section pay-return">
    <span className="eyebrow">PAYMENT</span>
    <h1>{error ? "We couldn't check your payment." : !order ? "Checking your payment…" : paid ? "Payment received. Thank you!" : order.status === "pending_payment" ? (tries >= 40 ? "Still waiting for the bank." : "Waiting for confirmation…") : "This order was not paid."}</h1>
    {error && <p className="form-error">{error}</p>}
    {order && <p>Order <strong>{orderRef(order)}</strong> · {money(Number(order.total))} · {STATUS_LABEL[order.status]}</p>}
    {order?.status === "pending_payment" && <p>If you closed the payment page, you can try again from My orders. Don't pay twice: if money left your account, wait a few minutes.</p>}
    {paid && order?.fulfilment === "pickup" && <p>Your pickup QR is in My orders.</p>}
    <Link className="button primary" href="/orders">Go to my orders <ArrowRight size={16} /></Link>
  </div>;
}

export function PosDone({ reference }: { reference: string }) {
  return <div className="page section pay-return"><span className="eyebrow">FIXIHUB</span><h1>Thank you!</h1>
    <p>Payment for <strong>{reference || "your purchase"}</strong> is being confirmed. Show this screen to the cashier.</p>
    <p className="fineprint"><QrCode size={14} /> The cashier's screen updates automatically.</p></div>;
}
export { Status };
