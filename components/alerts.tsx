"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bell, BellOff, X } from "lucide-react";
import { useHub } from "./provider";
import { hubCall, accessToken } from "@/lib/live";
import { supabase } from "@/lib/supabase";
import type { Announcement, StaffNotification } from "@/lib/types";

// ------------------------------------------------------------------ SOUNDS
// Synthesised with Web Audio: no files to load, works offline, two clearly different alerts.
let ctx: AudioContext | null = null;
const PREF = "fixihub-sound";
export function soundPrefs(): { muted: boolean; volume: number } {
  try { return { muted: false, volume: 0.8, ...JSON.parse(localStorage.getItem(PREF) || "{}") }; } catch { return { muted: false, volume: 0.8 }; }
}
export function saveSoundPrefs(p: { muted: boolean; volume: number }) { localStorage.setItem(PREF, JSON.stringify(p)); }
export function unlockAudio() {
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AC) return false;
  ctx ||= new AC();
  void ctx.resume();
  return ctx.state !== "closed";
}
export const audioReady = () => !!ctx && ctx.state === "running";
function tone(freq: number, start: number, length: number, type: OscillatorType, volume: number) {
  if (!ctx) return;
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = type; osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(volume, ctx.currentTime + start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(ctx.currentTime + start); osc.stop(ctx.currentTime + start + length + 0.05);
}
/** "order": bright rising chime (ding-DING). "cancel": low falling double buzz (dun-dun, dun-dun). */
export function playSound(kind: "order" | "cancel", force = false) {
  const prefs = soundPrefs();
  if ((prefs.muted && !force) || !ctx) return;
  const v = Math.max(0.02, Math.min(1, prefs.volume)) * 0.5;
  if (kind === "order") {
    tone(1046.5, 0, 0.35, "sine", v); tone(1568, 0.16, 0.6, "sine", v);
    tone(2093, 0.16, 0.45, "triangle", v * 0.25);
  } else {
    for (const offset of [0, 0.55]) { tone(440, offset, 0.22, "triangle", v); tone(311, offset + 0.2, 0.3, "triangle", v); }
  }
}

// ------------------------------------------------------------------ BELL
// Browsers only allow sound after the person interacts with the page, so the
// first tap or key press anywhere switches sound on for this visit.
export function NotificationBell() {
  const h = useHub();
  const allowed = h.can("notifications.receive");
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<StaffNotification[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [live, setLive] = useState(false);
  const lastId = useRef(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!allowed) return;
    setEnabled(audioReady());
    const unlock = () => { if (unlockAudio()) setEnabled(true); };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => { window.removeEventListener("pointerdown", unlock); window.removeEventListener("keydown", unlock); };
  }, [allowed]);
  function receive(list: StaffNotification[], initial = false) {
    const fresh = list.filter(n => n.id > lastId.current).sort((a, b) => a.id - b.id);
    if (!fresh.length) return;
    lastId.current = Math.max(lastId.current, ...fresh.map(n => n.id));
    setItems(old => [...fresh.reverse(), ...old.filter(o => !fresh.some(f => f.id === o.id))].slice(0, 50));
    if (initial) return;
    h.setUnread(u => u + fresh.length);
    const loud = fresh.find(n => n.sound === "cancel") || fresh.find(n => n.sound === "order");
    if (loud?.sound) playSound(loud.sound);
    if (loud && document.visibilityState === "hidden" && "Notification" in window && Notification.permission === "granted")
      new Notification(loud.title, { body: loud.body, tag: "fixihub-" + loud.id });
  }
  async function load(initial = false) {
    try { const r = await hubCall<{ items: StaffNotification[]; unread: number }>("notifications.list"); receive(r.items, initial); if (initial) h.setUnread(r.unread); } catch { /* retry next tick */ }
  }
  useEffect(() => {
    if (!allowed || !supabase) return;
    let alive = true;
    lastId.current = 0; setItems([]);
    void load(true);
    const channel = supabase.channel("hub:staff", { config: { private: true } });
    void (async () => {
      try { await accessToken(); await supabase!.realtime.setAuth(); } catch { /* polling fallback */ }
      if (!alive) return;
      channel.on("broadcast", { event: "notification" }, ({ payload }) => receive([payload as StaffNotification]))
        .subscribe(status => setLive(status === "SUBSCRIBED"));
    })();
    // Backup polling: catches anything missed while offline or if Realtime is blocked.
    const poll = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 20000);
    return () => { alive = false; clearInterval(poll); void supabase!.removeChannel(channel); };
  }, [allowed, h.profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  if (!allowed) return null;
  const muted = soundPrefs().muted;
  return <div className="bell" ref={ref}>
    <button className="icon-button bell-button" aria-label={`Order alerts, ${h.unread} unread`} aria-expanded={open} onClick={() => {
      setOpen(!open);
      if (!open && h.unread) { h.setUnread(0); void hubCall("notifications.read").catch(() => {}); }
    }}>
      {muted ? <BellOff size={19} /> : <Bell size={19} />}
      {h.unread > 0 && <span className="bell-count">{h.unread > 99 ? "99+" : h.unread}</span>}
    </button>
    {open && <div className="bell-panel" role="dialog" aria-label="Order alerts">
      <div className="bell-head"><b>Order alerts</b><span className={live ? "live-dot on" : "live-dot"}>{live ? "Live" : "Checking every 20s"}</span></div>
      <div className="bell-hint"><span>{muted ? "Sounds are off on this device." : enabled ? "🔊 Sounds on." : "Sounds start after your first tap."}</span>
        <Link href="/profile#alerts" onClick={() => setOpen(false)}>Sound settings</Link></div>
      <ul>
        {!items.length && <li className="bell-empty">No alerts yet.</li>}
        {items.map(n => <li key={n.id} className={"bell-item " + (n.sound || "quiet")}>
          <Link href={n.order_id ? `/admin?tab=orders&order=${n.order_id}` : "/admin"} onClick={() => setOpen(false)}>
            <b>{n.title}</b><span>{n.body}</span><small>{new Date(n.created_at).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "short", timeStyle: "short" })}</small>
          </Link></li>)}
      </ul>
    </div>}
  </div>;
}

/** Settings → Alerts & sounds (per device). */
export function SoundSettings() {
  const [prefs, setPrefs] = useState({ muted: false, volume: 0.8 });
  const [perm, setPerm] = useState<string>("unsupported");
  const [ready, setReady] = useState(false);
  useEffect(() => { setPrefs(soundPrefs()); setReady(audioReady()); if ("Notification" in window) setPerm(Notification.permission); }, []);
  const update = (p: typeof prefs) => { setPrefs(p); saveSoundPrefs(p); };
  const test = (kind: "order" | "cancel") => { setReady(unlockAudio()); playSound(kind, true); };
  return <div className="sound-settings">
    <p className="sound-status">{prefs.muted ? "🔇 Sounds are off on this device." : ready ? "🔊 Sounds are on." : "🔊 Sounds start after your first tap on the page."}</p>
    <label className="checkbox"><input type="checkbox" checked={!prefs.muted} onChange={e => update({ ...prefs, muted: !e.target.checked })} /> Play a sound for new orders and cancellations</label>
    <label>Volume<input type="range" min={0.05} max={1} step={0.05} value={prefs.volume} onChange={e => update({ ...prefs, volume: Number(e.target.value) })} /></label>
    <div className="bell-test">
      <button type="button" onClick={() => test("order")}>▶ New order (chime)</button>
      <button type="button" onClick={() => test("cancel")}>▶ Cancellation (buzz)</button>
    </div>
    {perm !== "unsupported" && <div>
      <label className="checkbox"><input type="checkbox" checked={perm === "granted"} disabled={perm !== "default"}
        onChange={() => void Notification.requestPermission().then(setPerm)} /> Show a desktop pop-up when this tab is in the background</label>
      {perm === "denied" && <p className="fineprint">Pop-ups are blocked for this site in your browser settings.</p>}
    </div>}
    <p className="fineprint">These settings are saved on this device only. Set them on each phone or computer you use.</p>
  </div>;
}

// ------------------------------------------------------------------ ANNOUNCEMENTS
export function Announcements() {
  const h = useHub();
  const path = usePathname();
  const workPage = /^\/(admin|pos|pickup|ss)/.test(path || ""); // no marketing pop-ups on work screens
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => { try { setHidden(JSON.parse(sessionStorage.getItem("fixihub-dismissed") || "[]")); } catch {} }, []);
  const dismiss = (id: string) => { const next = [...hidden, id]; setHidden(next); sessionStorage.setItem("fixihub-dismissed", JSON.stringify(next)); };
  const visible = h.data.announcements.filter(a => !hidden.includes(a.id));
  const banner = visible.find(a => a.kind === "banner"), popup = workPage ? undefined : visible.find(a => a.kind === "popup");
  return <>
    {banner && <div className={"announce-banner " + banner.tone} role="status"><Body a={banner} />
      <button aria-label="Dismiss announcement" onClick={() => dismiss(banner.id)}><X size={16} /></button></div>}
    {popup && <div className="announce-backdrop" onClick={e => { if (e.target === e.currentTarget) dismiss(popup.id); }}>
      <div className={"announce-popup " + popup.tone} role="dialog" aria-modal="true" aria-labelledby={"a-" + popup.id}>
        <button className="icon-button" aria-label="Close" onClick={() => dismiss(popup.id)}><X size={18} /></button>
        <h2 id={"a-" + popup.id}>{popup.title}</h2>{popup.body && <p>{popup.body}</p>}
        {popup.link_url && <Link className="button primary" href={popup.link_url} onClick={() => dismiss(popup.id)}>{popup.link_label || "Find out more"}</Link>}
      </div></div>}
  </>;
}
function Body({ a }: { a: Announcement }) {
  return <p><b>{a.title}</b>{a.body && <span> {a.body}</span>}{a.link_url && <> <Link href={a.link_url}>{a.link_label || "Find out more"} →</Link></>}</p>;
}
