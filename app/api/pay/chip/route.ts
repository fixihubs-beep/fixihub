import { createPurchase, type PayableOrder } from "@/lib/chip";
import { fail, hubServer, readJson, reply, siteUrl, verifiedUser, HttpError } from "@/lib/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Creates (or reuses) a CHIP purchase for an unpaid order and returns its checkout URL.
// Used by online checkout and by the POS screen (which shows the URL as a QR code).
export async function POST(request: Request) {
  try {
    const user = await verifiedUser(request);
    const { order_id } = await readJson(request);
    if (typeof order_id !== "string" || !/^[0-9a-f-]{36}$/.test(order_id)) throw new HttpError(400, "Invalid order.");
    const order = await hubServer<PayableOrder>("chip.prepare", user.id, { order_id });
    if (order.existing?.checkout_url) return reply({ checkout_url: order.existing.checkout_url, purchase_id: order.existing.purchase_id });
    const purchase = await createPurchase(order, siteUrl());
    await hubServer("chip.attach", user.id, { order_id, purchase_id: purchase.id, checkout_url: purchase.checkout_url, is_test: !!purchase.is_test });
    return reply({ checkout_url: purchase.checkout_url, purchase_id: purchase.id, is_test: !!purchase.is_test });
  } catch (error) { return fail(error); }
}
