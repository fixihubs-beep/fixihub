// CHIP Collect (https://docs.chip-in.asia). Server-only.
// Amounts are integer cents. Purchases are always re-fetched from CHIP before
// an order is marked paid, so a forged callback can never confirm a payment.
import { createVerify } from "node:crypto";
import { HttpError, hubServer } from "./server";

const BASE = process.env.CHIP_API_URL || "https://gate.chip-in.asia/api/v1";

function credentials() {
  const key = process.env.CHIP_SECRET_KEY, brand = process.env.CHIP_BRAND_ID;
  if (!key || !brand) throw new HttpError(503, "Online payment is not configured yet.");
  return { key, brand };
}

async function chip<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { key } = credentials();
  const response = await fetch(BASE + path, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers || {}) },
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  const text = await response.text();
  if (!response.ok) {
    console.error("CHIP API error", response.status, text.slice(0, 500));
    throw new HttpError(502, "The payment gateway is unavailable. Please try again, or use the QR backup if shown.");
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export type ChipPurchase = {
  id: string;
  status: string;
  checkout_url: string;
  is_test?: boolean;
  reference?: string;
  purchase?: { total?: number; currency?: string };
  transaction_data?: { payment_method?: string };
};

export type PayableOrder = {
  id: string; ref: string; channel: "online" | "pos"; email: string; customer_name: string; phone: string;
  shipping_total: number; total: number; expires_at: string; receipt_email: string; store_name: string;
  items: { title: string; unit_price: number; quantity: number }[];
  existing: { purchase_id: string; checkout_url: string } | null;
};

export async function createPurchase(order: PayableOrder, site: string) {
  const { brand } = credentials();
  const email = order.email || order.receipt_email;
  if (!email) throw new HttpError(400, "A buyer email (or the store receipt email in Store settings) is required for CHIP.");
  const products = order.items.map(i => ({ name: i.title.slice(0, 256), price: Math.round(Number(i.unit_price) * 100), quantity: i.quantity }));
  if (Number(order.shipping_total) > 0) products.push({ name: "Postage", price: Math.round(Number(order.shipping_total) * 100), quantity: 1 });
  const returnUrl = order.channel === "pos" ? `${site}/pay/done?ref=${encodeURIComponent(order.ref)}` : `${site}/pay/${order.id}`;
  return chip<ChipPurchase>("/purchases/", {
    method: "POST",
    body: JSON.stringify({
      brand_id: brand,
      reference: order.ref,
      platform: "web",
      send_receipt: !!order.email,
      due: Math.floor(Date.parse(order.expires_at) / 1000),
      due_strict: true,
      client: { email, full_name: order.customer_name.slice(0, 128), ...(order.phone ? { phone: order.phone } : {}) },
      purchase: { currency: "MYR", products, notes: `${order.store_name} order ${order.ref}` },
      success_redirect: returnUrl,
      failure_redirect: returnUrl,
      cancel_redirect: returnUrl,
      success_callback: `${site}/api/chip/callback`,
    }),
  });
}

export const getPurchase = (id: string) => chip<ChipPurchase>(`/purchases/${encodeURIComponent(id)}/`);

let cachedKey: string | null = null;
async function publicKey() {
  if (process.env.CHIP_PUBLIC_KEY) return process.env.CHIP_PUBLIC_KEY.replace(/\\n/g, "\n");
  if (cachedKey) return cachedKey;
  const value = await chip<string | { public_key?: string }>("/public_key/");
  cachedKey = typeof value === "string" ? value : value.public_key || "";
  return cachedKey;
}

/** X-Signature = base64 RSA PKCS#1 v1.5 signature over SHA-256 of the raw body. */
export async function signatureValid(rawBody: string, signature: string | null) {
  if (!signature) return false;
  try {
    const verifier = createVerify("RSA-SHA256");
    verifier.update(rawBody);
    return verifier.verify(await publicKey(), Buffer.from(signature, "base64"));
  } catch { return false; }
}

/** Fetch the purchase from CHIP and record its real status in the database. */
export async function syncPurchase(id: string) {
  const p = await getPurchase(id);
  return hubServer<{ ok: boolean; status?: string }>("chip.sync", null, {
    purchase_id: p.id,
    status: p.status,
    total_cents: p.purchase?.total,
    raw: { id: p.id, status: p.status, is_test: p.is_test, reference: p.reference, method: p.transaction_data?.payment_method || null },
  });
}
