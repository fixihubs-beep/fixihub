import { after } from "next/server";
import { signatureValid, syncPurchase } from "@/lib/chip";
import { dispatchNotifications } from "@/lib/telegram";
import { reply } from "@/lib/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// CHIP success_callback and webhook target. CHIP retries on non-2xx responses.
export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > 200_000) return reply({ error: "Too large" }, 413);
  if (!(await signatureValid(raw, request.headers.get("x-signature")))) {
    console.warn("CHIP callback rejected: bad signature");
    return reply({ error: "Invalid signature" }, 401);
  }
  let id: unknown;
  try { const body = JSON.parse(raw); id = body?.id ?? body?.purchase?.id; } catch { return reply({ error: "Invalid body" }, 400); }
  if (typeof id !== "string" || !id) return reply({ error: "Missing purchase id" }, 400);
  try {
    // Source of truth: re-read the purchase from CHIP, then record it (idempotent).
    const result = await syncPurchase(id);
    after(async () => { try { await dispatchNotifications(); } catch { /* cron retries */ } });
    return reply({ received: true, status: result.status });
  } catch (error) {
    console.error("CHIP callback processing failed", error);
    return reply({ error: "Retry later" }, 503);
  }
}
