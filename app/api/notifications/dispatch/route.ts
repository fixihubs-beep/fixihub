import { timingSafeEqual } from "node:crypto";
import { dispatchNotifications } from "@/lib/telegram";
import { hubServer, reply } from "@/lib/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Scheduled worker (Vercel Cron): expires unpaid reservations and retries Telegram alerts.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const actual = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return reply({ error: "Unauthorized" }, 401);
  try {
    await hubServer("tick", null);
    return reply(await dispatchNotifications());
  } catch { return reply({ error: "Worker unavailable" }, 503); }
}
