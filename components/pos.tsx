"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Check, Minus, Plus, RotateCcw, X } from "lucide-react";
import { useHub } from "./provider";
import { Empty } from "./ui";
import { BookCover } from "./book-cover";
import { QrImage } from "./shop";
import { hubCall, serverCall } from "@/lib/live";
import { money } from "@/lib/rules";
import { playSound, unlockAudio } from "./alerts";
import type { Order } from "@/lib/types";

type Line = { book_id: string; quantity: number };
type Stage = { kind: "build" } | { kind: "paying"; order: Order; url: string } | { kind: "paid"; order: Order };

export function Pos() {
  const h = useHub();
  const [lines, setLines] = useState<Line[]>([]), [search, setSearch] = useState("");
  const [buyer, setBuyer] = useState({ name: "", phone: "", email: "" });
  const [stage, setStage] = useState<Stage>({ kind: "build" });
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  if (!h.ready) return <div className="page section">Loading…</div>;
  if (!h.can("pos.sell")) return <Empty title="POS access needed" text="Ask a superadmin to give you the “Use POS” permission." href="/admin" label="Back to workspace" />;
  const books = h.data.books.filter(b => b.active && b.sale_mode === "sale" && `${b.title} ${b.author}`.toLowerCase().includes(search.toLowerCase()));
  const bookOf = (id: string) => h.data.books.find(b => b.id === id);
  const total = lines.reduce((s, l) => s + Number(bookOf(l.book_id)?.price || 0) * l.quantity, 0);
  const setQty = (id: string, q: number) => setLines(ls => q <= 0 ? ls.filter(l => l.book_id !== id) : ls.some(l => l.book_id === id) ? ls.map(l => l.book_id === id ? { ...l, quantity: q } : l) : [...ls, { book_id: id, quantity: q }]);

  function poll(order: Order) {
    timer.current = setTimeout(async () => {
      try {
        const o = await serverCall<Order>(`/api/pay/status?order=${order.id}`);
        if (o.status === "completed" || o.status === "paid") { playSound("order", true); setStage({ kind: "paid", order: o }); void h.refresh(); return; }
        if (o.status === "expired" || o.status === "cancelled") { setError("The sale timed out. Start again."); setStage({ kind: "build" }); return; }
      } catch { /* keep polling */ }
      poll(order);
    }, 2500);
  }
  async function charge() {
    unlockAudio();
    setBusy(true); setError("");
    try {
      const order = await hubCall<Order>("pos.create", { request_id: key, items: lines, ...buyer });
      const { checkout_url } = await serverCall<{ checkout_url: string }>("/api/pay/chip", { body: { order_id: order.id } });
      setStage({ kind: "paying", order, url: checkout_url }); poll(order);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  function reset() {
    if (timer.current) clearTimeout(timer.current);
    setLines([]); setBuyer({ name: "", phone: "", email: "" }); setStage({ kind: "build" }); setKey(crypto.randomUUID()); setError("");
  }
  async function cancel(order: Order) {
    if (timer.current) clearTimeout(timer.current);
    try { await hubCall("pos.cancel", { id: order.id }); } catch (e) { h.notify((e as Error).message); }
    void h.refresh(); setStage({ kind: "build" }); setKey(crypto.randomUUID());
  }

  if (stage.kind === "paying") return <div className="pos pos-pay">
    <span className="eyebrow">SCAN TO PAY · {stage.order.ref}</span>
    <h1>{money(Number(stage.order.total))}</h1>
    <QrImage value={stage.url} size={300} label="CHIP payment QR. Scan with your phone camera." />
    <p>Customer: scan with your phone camera, then pay with online banking, card, DuitNow or e-wallet.</p>
    <p className="pos-waiting"><span className="live-dot on" /> Waiting for payment… this screen updates by itself.</p>
    <div className="button-row"><a className="button secondary" href={stage.url} target="_blank" rel="noreferrer">Open payment page on this device</a>
      <button className="button danger" onClick={() => void cancel(stage.order)}><X size={16} /> Cancel sale</button></div>
  </div>;
  if (stage.kind === "paid") return <div className="pos pos-pay paid">
    <div className="paid-tick"><Check size={56} /></div><span className="eyebrow">PAID · {stage.order.ref}</span>
    <h1>{money(Number(stage.order.total))}</h1>
    <ul className="plain-list">{stage.order.items.map(i => <li key={i.book_id}>{i.quantity}× {i.title}</li>)}</ul>
    <p>Hand the books to the customer.</p>
    <button className="button primary" onClick={reset}><RotateCcw size={16} /> New sale</button>
  </div>;
  return <div className="pos">
    <div className="pos-books">
      <div className="pos-head"><h1>POS</h1><input type="search" placeholder="Search books" value={search} onChange={e => setSearch(e.target.value)} /><Link href="/admin" className="text-link">Workspace</Link></div>
      {!h.store?.chip_enabled && <p className="form-error">CHIP is switched off. A superadmin must enable it in Payment settings.</p>}
      <div className="pos-grid">{books.map(b => { const inSale = lines.find(l => l.book_id === b.id)?.quantity || 0;
        return <button key={b.id} className="pos-book" disabled={b.stock <= inSale} onClick={() => setQty(b.id, inSale + 1)}>
          <BookCover book={b} small /><b>{b.title}</b><span>{money(b.price)}</span><small>{b.stock - inSale} in stock</small>{inSale > 0 && <em>{inSale}</em>}</button>; })}
        {!books.length && <p>No in-stock books. Add stock in Workspace → Books & stock.</p>}</div>
    </div>
    <aside className="pos-cart">
      <h2>Sale</h2>
      {!lines.length && <p className="fineprint">Tap books to add them.</p>}
      {lines.map(l => { const b = bookOf(l.book_id)!; return <div className="pos-line" key={l.book_id}><span>{b.title}</span>
        <div className="quantity"><button aria-label="Less" onClick={() => setQty(l.book_id, l.quantity - 1)}><Minus size={14} /></button><span>{l.quantity}</span>
          <button aria-label="More" disabled={l.quantity >= b.stock} onClick={() => setQty(l.book_id, l.quantity + 1)}><Plus size={14} /></button></div>
        <b>{money(Number(b.price) * l.quantity)}</b></div>; })}
      <div className="pos-total"><span>Total</span><b>{money(total)}</b></div>
      <details><summary>Buyer details (optional, for the CHIP e-receipt)</summary>
        <label>Name<input value={buyer.name} onChange={e => setBuyer({ ...buyer, name: e.target.value })} /></label>
        <label>Email<input type="email" value={buyer.email} onChange={e => setBuyer({ ...buyer, email: e.target.value })} /></label>
        <label>Phone<input value={buyer.phone} onChange={e => setBuyer({ ...buyer, phone: e.target.value })} /></label></details>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button primary wide" disabled={!lines.length || busy || !h.store?.chip_enabled} onClick={() => void charge()}>{busy ? "Creating payment…" : `Charge ${money(total)}`}</button>
      <button className="text-link" onClick={reset}>Clear</button>
    </aside>
  </div>;
}
