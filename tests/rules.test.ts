import test from "node:test";
import assert from "node:assert/strict";
import { availability, postage, quote, csvCell } from "../lib/rules";
import { can } from "../lib/preorder";
import type { Book, Campaign, Store } from "../lib/types";
const store = { store_open: true, postage_west: 5, postage_east: 10, max_per_order: 10, chip_enabled: true, manual_qr_enabled: false } as Store;
const book = (x: Partial<Book>): Book => ({ id: "b", title: "T", slug: "t", author: "A", category: "", price: 25, stock: 3, color: "#000000", description: "", format: "physical", source_url: null, active: true, sale_mode: "sale", ...x });
const camp = (x: Partial<Campaign>): Campaign => ({ id: "c", book_id: "p", title: "L", opens_at: new Date(Date.now() - 1e6).toISOString(), closes_at: new Date(Date.now() + 1e6).toISOString(), release_at: new Date(Date.now() + 2e6).toISOString(), capacity: 5, reserved: 0, active: true, ...x });
test("availability follows store state, stock and campaign windows", () => {
  assert.equal(availability(book({}), [], store).buyable, true);
  assert.equal(availability(book({ stock: 0 }), [], store).label, "Sold out");
  assert.equal(availability(book({}), [], { ...store, store_open: false }).buyable, false);
  assert.equal(availability(book({ id: "p", sale_mode: "preorder" }), [camp({})], store).buyable, true);
  assert.equal(availability(book({ id: "p", sale_mode: "preorder" }), [camp({ reserved: 5 })], store).label, "Sold out");
  assert.equal(availability(book({ id: "p", sale_mode: "preorder" }), [camp({ opens_at: new Date(Date.now() + 1e5).toISOString() })], store).label, "Preorder opens soon");
  assert.equal(availability(book({ sale_mode: "catalog_only" }), [], store).buyable, false);
});
test("quote uses store postage and pickup is free", () => {
  const books = [book({})];
  assert.equal(quote([{ book_id: "b", quantity: 2 }], books, [], store, Date.now(), { fulfilment: "pickup", region: "" }).shipping_total, 0);
  assert.equal(quote([{ book_id: "b", quantity: 2 }], books, [], store, Date.now(), { fulfilment: "shipping", region: "Sabah" }).shipping_total, 10);
  assert.equal(quote([{ book_id: "b", quantity: 2 }], books, [], store).book_total, 50);
  assert.throws(() => quote([{ book_id: "b", quantity: 4 }], books, [], store), /Only 3/);
  assert.equal(postage(store, "Selangor"), 5);
});
test("permissions: superadmin has all, customers none, staff only what was ticked", () => {
  assert.equal(can({ id: "1", display_name: "S", role: "superadmin" }, "refunds.issue"), true);
  assert.equal(can({ id: "1", display_name: "C", role: "customer", permissions: ["pos.sell"] }, "pos.sell"), false);
  assert.equal(can({ id: "1", display_name: "K", role: "cashier", permissions: ["pos.sell"] }, "pos.sell"), true);
  assert.equal(can({ id: "1", display_name: "K", role: "cashier", permissions: ["pos.sell"] }, "orders.view"), false);
  assert.equal(can({ id: "1", display_name: "K", role: "staff", permissions: ["pos.sell"], active: false }, "pos.sell"), false);
});
test("CSV cells neutralise spreadsheet formulas", () => { assert.equal(csvCell("=HYPERLINK()"), `"'=HYPERLINK()"`); });
