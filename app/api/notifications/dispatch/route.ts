import { timingSafeEqual } from "node:crypto";
import { dispatchNotifications } from "@/lib/telegram";
import { hubServer, reply } from "@/lib/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Scheduled worker (Vercel Cron daily 9am MYT, or Supabase pg_cron + pg_net every minute):
// expires unpaid reservations, queues yesterday's summary once, and sends/retries Telegram messages.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const actual = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return reply({ error: "Unauthorized" }, 401);
  try {
    await hubServer("tick", null);
    const hourMyt = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Kuala_Lumpur", hour: "2-digit", hour12: false }));
    if (hourMyt >= 9) await hubServer("summary.enqueue", null);
    return reply(await dispatchNotifications());
  } catch { return reply({ error: "Worker unavailable" }, 503); }
}
