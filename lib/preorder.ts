import type { Order, Permission, Profile } from "./types";
export const KACAU_ID = "00000000-0000-4000-8000-000000000009";
export const CAPACITY = 1000;
export const FILM_DATE = "2026-11-12T00:00:00+08:00";

/** UI convenience only. The database re-checks every permission on every action. */
export function can(profile: Profile | null | undefined, permission: Permission) {
  if (!profile || profile.active === false) return false;
  if (profile.role === "superadmin") return true;
  return profile.role !== "customer" && !!profile.permissions?.includes(permission);
}
export const isTeam = (profile: Profile | null | undefined) => !!profile && profile.active !== false && profile.role !== "customer";
export function holdsInventory(order: Order) {
  return !["cancelled", "expired", "refunded", "payment_issue"].includes(order.status);
}

export const PERMISSION_GROUPS: { group: string; items: [Permission, string, string][] }[] = [
  { group: "Selling", items: [
    ["pos.sell", "Use POS", "Sell at the counter and show the CHIP QR"],
    ["pickup.release", "Release pickups", "Scan a customer's order QR and hand over the books"],
  ] },
  { group: "Orders", items: [
    ["orders.view", "See all orders", "Includes customer phone numbers and addresses"],
    ["orders.fulfil", "Fulfil orders", "Preparing, ready for pickup, shipped + tracking"],
    ["orders.cancel", "Cancel orders", "Including paid orders (refund becomes due)"],
    ["payments.review", "Verify QR receipts", "Approve or reject manual DuitNow transfers"],
    ["refunds.issue", "Record refunds", "Mark refunds as completed"],
  ] },
  { group: "Catalogue", items: [
    ["books.manage", "Manage books", "Add and edit books, prices, covers, visibility"],
    ["stock.adjust", "Adjust stock", "Add or remove copies with a reason"],
    ["campaigns.manage", "Launches", "Preorder campaigns: dates, capacity, open/close"],
    ["announcements.manage", "Announcements", "Banners and pop-ups on the website"],
  ] },
  { group: "Settings & insight", items: [
    ["store.manage", "Store settings", "Open/close store, pickup point, postage, queue"],
    ["reports.view", "Reports", "Sales reports and CSV export"],
    ["logs.view", "Activity logs", "See the full activity history"],
    ["notifications.receive", "Order alerts", "Live alerts with sound for new orders and cancellations"],
  ] },
];
export const ROLE_LABEL: Record<string, string> = { customer: "Customer", cashier: "Cashier", staff: "Staff", admin: "Admin", superadmin: "Superadmin" };
