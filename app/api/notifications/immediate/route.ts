import { after } from "next/server";
import { dispatchNotifications } from "@/lib/telegram";
import { fail, reply, verifiedUser } from "@/lib/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Sends this user's newest alerts (e.g. "new user") right away; the cron is the backup.
export async function POST(request: Request) {
  try {
    const user = await verifiedUser(request);
    after(async () => { try { await dispatchNotifications(user.id); } catch { /* cron retries */ } });
    return reply({ queued: true }, 202);
  } catch (error) { return fail(error); }
}
