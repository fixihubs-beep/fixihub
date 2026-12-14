import type { Metadata } from "next";
import manifest from "@/public/ss/manifest.json";
import { DownloadAll } from "./download-all";

export const metadata: Metadata = { title: "Screenshots · FIXIHUB", robots: { index: false, follow: false } };

type Shot = { id: string; role: string; name: string; caption: string; desktop: string; mobile: string };
const shots = manifest.shots as Shot[];
const ROLES = ["Guest", "Customer", "Cashier", "Staff", "Admin", "Superadmin"];
const ABOUT: Record<string, string> = {
  Guest: "Visitors who haven't signed in.",
  Customer: "Signed-in shoppers: browse, check out with pickup or post, pay, collect.",
  Cashier: "Counter team: POS with CHIP QR, pickup scanner, order alerts.",
  Staff: "Operations: orders, QR receipt checks, stock.",
  Admin: "Manager: books, launches, announcements, store settings, reports, activity log.",
  Superadmin: "Owner: team permissions, payment settings, Telegram, everything else.",
};

export default function ScreenshotsPage() {
  return <div className="page section ss-page">
    <span className="eyebrow">FIXIHUB / SYSTEM SCREENSHOTS</span>
    <h1>Every screen, every role.</h1>
    <p>{shots.length} screens × desktop and mobile = {shots.length * 2} images. Taken {new Date(manifest.taken).toLocaleDateString("en-MY", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kuala_Lumpur" })}.
      All names, orders and receipts shown are sample data.</p>
    <div className="ss-actions">
      <DownloadAll files={shots.flatMap(s => [s.desktop, s.mobile])} />
      <nav aria-label="Jump to role">{ROLES.map(r => <a key={r} href={"#" + r.toLowerCase()}>{r}</a>)}</nav>
    </div>
    {ROLES.map(role => {
      const list = shots.filter(s => s.role === role);
      if (!list.length) return null;
      return <section key={role} id={role.toLowerCase()} className="ss-role">
        <h2>{role} <small>· {list.length} screens</small></h2>
        <p className="fineprint">{ABOUT[role]}</p>
        <div className="ss-grid">{list.map(s => <article key={s.id} className="ss-card">
          <h3>{s.caption}</h3>
          <div className="ss-pair">
            <a className="ss-desktop" href={`/ss/${s.desktop}`} target="_blank" rel="noreferrer"><img src={`/ss/${s.desktop}`} alt={`${s.caption} (desktop)`} loading="lazy" /></a>
            <a className="ss-mobile" href={`/ss/${s.mobile}`} target="_blank" rel="noreferrer"><img src={`/ss/${s.mobile}`} alt={`${s.caption} (mobile)`} loading="lazy" /></a>
          </div>
          <div className="ss-links"><a href={`/ss/${s.desktop}`} download>⬇ Desktop</a><a href={`/ss/${s.mobile}`} download>⬇ Mobile</a></div>
        </article>)}</div>
      </section>;
    })}
  </div>;
}
