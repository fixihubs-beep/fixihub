import { after } from "next/server";
import { syncPurchase } from "@/lib/chip";
import { dispatchNotifications } from "@/lib/telegram";
import { fail, hubServer, reply, verifiedUser, HttpError } from "@/lib/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Payment status for the customer return page and the POS screen.
// Also reconciles with CHIP directly, so a delayed callback never leaves an order stuck.
export async function GET(request: Request) {
  try {
    const user = await verifiedUser(request);
    const order_id = new URL(request.url).searchParams.get("order") || "";
    if (!/^[0-9a-f-]{36}$/.test(order_id)) throw new HttpError(400, "Invalid order.");
    let state = await hubServer<{ order: Record<string, unknown>; pending: string[] }>("chip.pending", user.id, { order_id });
    if (state.pending.length && process.env.CHIP_SECRET_KEY) {
      let changed = false;
      for (const id of state.pending.slice(0, 3)) {
        try { const r = await syncPurchase(id); changed ||= !!r.status && r.status !== "pending_payment"; } catch { /* keep polling */ }
      }
      if (changed) {
        state = await hubServer("chip.pending", user.id, { order_id });
        after(async () => { try { await dispatchNotifications(); } catch { /* cron retries */ } });
      }
    }
    return reply(state.order);
  } catch (error) { return fail(error); }
}
