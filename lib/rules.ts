import { RECEIPT_LIMIT } from "./receipt-validation";
import type { Book, Campaign, CartItem, Store } from "./types";
export const money = (n: number) =>
  new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" }).format(Number(n) || 0);
export function isOpen(c: Campaign, now = Date.now()) {
  return c.active && Date.parse(c.opens_at) <= now && Date.parse(c.closes_at) >= now;
}
export const EAST = ["Sabah", "Sarawak", "Labuan"];
export function postage(store: Pick<Store, "postage_west" | "postage_east"> | null | undefined, region = "") {
  return Number(EAST.includes(region) ? store?.postage_east ?? 10 : store?.postage_west ?? 5);
}
export function openCampaign(book: Book, campaigns: Campaign[], now = Date.now()) {
  return campaigns.find(c => c.book_id === book.id && isOpen(c, now));
}
/** What a customer can do with a book right now (display only; the database decides). */
export function availability(book: Book, campaigns: Campaign[], store?: Store | null, now = Date.now()) {
  if (!book.active) return { buyable: false, label: "Unavailable" };
  if (book.sale_mode === "sale") {
    if (!store?.store_open) return { buyable: false, label: "Store opening soon" };
    return book.stock > 0 ? { buyable: true, label: book.stock <= 5 ? `Only ${book.stock} left` : "In stock" } : { buyable: false, label: "Sold out" };
  }
  if (book.sale_mode === "preorder") {
    const upcoming = campaigns.filter(c => c.book_id === book.id && c.active).sort((a, b) => Date.parse(a.opens_at) - Date.parse(b.opens_at));
    const open = upcoming.find(c => isOpen(c, now));
    if (!store?.store_open) return { buyable: false, label: "Preorders opening soon", campaign: open || upcoming[0] };
    if (open) return open.reserved >= open.capacity ? { buyable: false, label: "Sold out", campaign: open } : { buyable: true, label: "Preorder open", campaign: open };
    const next = upcoming.find(c => Date.parse(c.opens_at) > now);
    return { buyable: false, label: next ? "Preorder opens soon" : "Preorder closed", campaign: next || upcoming[0] };
  }
  return { buyable: false, label: "Browse only" };
}
export function quote(cart: CartItem[], books: Book[], campaigns: Campaign[], store?: Store | null, now = Date.now(),
  destination?: { fulfilment: "shipping" | "pickup"; region: string }) {
  if (!cart.length) throw Error("Your bag is empty.");
  if (cart.length > 20) throw Error("Too many items.");
  let total = 0;
  const items = cart.map(i => {
    const b = books.find(b => b.id === i.book_id && b.active);
    if (!b) throw Error("A book in your bag is no longer available.");
    const state = availability(b, campaigns, store, now);
    if (!state.buyable) throw Error(`${b.title}: ${state.label.toLowerCase()}.`);
    if (!Number.isSafeInteger(i.quantity) || i.quantity < 1) throw Error("Choose a positive whole number of copies.");
    if (store && i.quantity > store.max_per_order) throw Error(`Maximum ${store.max_per_order} copies per book.`);
    if (b.sale_mode === "sale" && i.quantity > b.stock) throw Error(`Only ${b.stock} copies of ${b.title} left.`);
    total += Number(b.price) * i.quantity;
    return { ...i, title: b.title, unit_price: Number(b.price), book: b };
  });
  const shipping = destination?.fulfilment === "shipping" ? (destination.region ? postage(store, destination.region) : 0) : 0;
  return { items, book_total: total, shipping_total: shipping };
}
export function receiptValid(file: Pick<File, "size" | "type">) {
  if (!["image/jpeg", "image/png", "application/pdf"].includes(file.type)) throw Error("Choose a JPG, PNG or PDF receipt.");
  if (file.size > RECEIPT_LIMIT || file.size === 0) throw Error("Receipt must be between 1 byte and 10 MB.");
}
export const csvCell = (v: unknown) => '"' + String(v ?? "").replace(/^[\t\r\n ]*[=+@-]/, "'$&").replaceAll('"', '""') + '"';
export const STATUS_LABEL: Record<string, string> = {
  pending_payment: "Awaiting payment", payment_review: "Verifying receipt", paid: "Paid", preparing: "Preparing",
  ready_for_pickup: "Ready for pickup", shipped: "Shipped", completed: "Completed", cancelled: "Cancelled", expired: "Expired",
  refund_requested: "Refund requested", refunded: "Refunded", payment_issue: "Payment issue",
};
