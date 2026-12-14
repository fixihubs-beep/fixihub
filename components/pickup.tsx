"use client";
import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { Camera, CameraOff, Check, ScanLine } from "lucide-react";
import { useHub } from "./provider";
import { Empty } from "./ui";
import { hubCall } from "@/lib/live";
import { money, STATUS_LABEL } from "@/lib/rules";
import { playSound, unlockAudio } from "./alerts";
import type { Order } from "@/lib/types";

type Lookup = { order: Order; released: boolean; can_release: boolean };

export function PickupScanner() {
  const h = useHub();
  const video = useRef<HTMLVideoElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream | null>(null), loop = useRef<number | null>(null), handling = useRef(false);
  const [camera, setCamera] = useState(false), [code, setCode] = useState("");
  const [found, setFound] = useState<Lookup | null>(null), [done, setDone] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const scanned = useRef("");

  function stop() {
    if (loop.current) cancelAnimationFrame(loop.current);
    stream.current?.getTracks().forEach(t => t.stop()); stream.current = null; setCamera(false);
  }
  useEffect(() => stop, []);
  async function lookup(raw: string) {
    if (handling.current) return;
    handling.current = true; scanned.current = raw.trim(); setBusy(true); setError(""); setDone(null);
    try { setFound(await hubCall<Lookup>("pickup.lookup", { code: raw.trim() })); stop(); }
    catch (e) { setError((e as Error).message); setFound(null); }
    finally { setBusy(false); handling.current = false; }
  }
  async function start() {
    unlockAudio(); setError(""); setFound(null); setDone(null);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      const v = video.current!; v.srcObject = stream.current; await v.play(); setCamera(true);
      const tick = () => {
        const c = canvas.current, vid = video.current;
        if (c && vid && vid.readyState === vid.HAVE_ENOUGH_DATA && !handling.current) {
          const w = Math.min(640, vid.videoWidth), hgt = Math.round(vid.videoHeight * (w / vid.videoWidth));
          c.width = w; c.height = hgt;
          const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(vid, 0, 0, w, hgt);
          const result = jsQR(g.getImageData(0, 0, w, hgt).data, w, hgt, { inversionAttempts: "dontInvert" });
          if (result?.data && /^FIXIHUB:/i.test(result.data)) { void lookup(result.data); return; }
        }
        loop.current = requestAnimationFrame(tick);
      };
      loop.current = requestAnimationFrame(tick);
    } catch { setError("Camera not available. Allow camera access, or type the code below."); stop(); }
  }
  async function release() {
    if (!found) return;
    setBusy(true); setError("");
    try {
      const r = await hubCall<{ order: Order }>("pickup.release", { code: scanned.current });
      playSound("order", true); setDone(r.order); setFound(null); setCode(""); void h.refresh();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  if (!h.ready) return <div className="page section">Loading…</div>;
  if (!h.can("pickup.release")) return <Empty title="Pickup access needed" text="Ask a superadmin for the “Release pickups” permission." href="/admin" label="Back to workspace" />;
  const o = found?.order;
  return <div className="page section pickup-page">
    <span className="eyebrow">PICKUP COUNTER</span><h1>Scan pickup QR.</h1>
    <div className="scanner">
      <video ref={video} playsInline muted hidden={!camera} />
      <canvas ref={canvas} hidden />
      {!camera && <ScanLine size={64} aria-hidden="true" />}
    </div>
    <div className="button-row">{camera ? <button className="button secondary" onClick={stop}><CameraOff size={16} /> Stop camera</button>
      : <button className="button primary" onClick={() => void start()}><Camera size={16} /> Start camera</button>}</div>
    <form className="code-entry" onSubmit={e => { e.preventDefault(); void lookup(code); }}>
      <label>Or type the 10-character code<input value={code} onChange={e => setCode(e.target.value.toUpperCase())} maxLength={20} autoCapitalize="characters" placeholder="e.g. 89A433666B" /></label>
      <button className="button secondary" disabled={busy || code.trim().length < 6}>Find order</button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {o && found && <div className={"pickup-result " + (found.can_release ? "go" : "stop")}>
      <span className="eyebrow">{o.ref}</span>
      <h2>{o.customer_name}</h2>
      <p>{o.phone}</p>
      <ul className="plain-list">{o.items.map(i => <li key={i.book_id}><b>{i.quantity}×</b> {i.title}</li>)}</ul>
      <p>Total {money(Number(o.total))} · <b>{STATUS_LABEL[o.status]}</b></p>
      {found.can_release ? <>
        <p>Check the customer's name, then hand over the books.</p>
        <button className="button primary wide" disabled={busy} onClick={() => void release()}><Check size={18} /> Hand over & mark collected</button>
      </> : <p className="form-error">{o.status === "completed" ? "Already collected." : o.fulfilment !== "pickup" ? "This order is not a pickup order." : !found.released ? "Preorder not released yet. Do not hand over." : o.status === "pending_payment" || o.status === "payment_review" ? "Not paid yet. Do not hand over." : "Cannot be collected in this status."}</p>}
      <button className="text-link" onClick={() => { setFound(null); void start(); }}>Scan next</button>
    </div>}
    {done && <div className="pickup-result go"><div className="paid-tick"><Check size={40} /></div><h2>Collected · {done.ref}</h2><p>Logged under your name.</p>
      <button className="button primary" onClick={() => void start()}>Scan next</button></div>}
  </div>;
}
