"use client";
import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { verifiedGoogleProfile, finishGoogleCallback, hasGoogleCallback } from "@/lib/auth";
import { hubCall, serverCall, submitLiveReceipt, type Snapshot } from "@/lib/live";
import { wakeNotifications } from "@/lib/notification-client";
import { initialData } from "@/lib/seed";
import { withBookCover } from "@/lib/covers";
import { availability, receiptValid } from "@/lib/rules";
import { validateReceiptSignature } from "@/lib/receipt-validation";
import { can as canDo } from "@/lib/preorder";
import type { Book, CartItem, Data, Order, Permission, Profile, SavedDelivery, Store } from "@/lib/types";

const CART = "fixihub-cart-v2:";
const emptyData = (): Data => ({ books: initialData.books.map(b => ({ ...b, sale_mode: "catalog_only" as const })), campaigns: [], orders: [], payments: [],
  profiles: [], events: [], entitlements: [], access: [], announcements: [], allAnnouncements: [] });
export type ServerStatus = { ready: boolean; chip: boolean; chip_mode: "test" | "live" | "off"; telegram: boolean; site: boolean };
export type PlaceOrderInput = { fulfilment: "shipping" | "pickup"; name: string; email: string; phone: string; address?: string; region?: string; country?: string };

type Hub = {
  data: Data;
  profile: Profile | null;
  store: Store | null;
  settings: (Store & { receipt_email: string }) | null;
  server: ServerStatus | null;
  demo: false;
  commerceAvailable: boolean;
  paymentReady: boolean;
  backendReady: boolean;
  ready: boolean;
  error: string;
  toast: string;
  cart: CartItem[];
  unread: number;
  setUnread: React.Dispatch<React.SetStateAction<number>>;
  can: (p: Permission) => boolean;
  notify: (message: string) => void;
  setCart: React.Dispatch<React.SetStateAction<CartItem[]>>;
  add: (book: Book) => void;
  placeOrder: (input: PlaceOrderInput, key: string) => Promise<Order>;
  payChip: (orderId: string) => Promise<void>;
  upload: (order: string, file: File, reference: string) => Promise<void>;
  receipt: (path: string) => Promise<string>;
  act: <T = unknown>(action: string, input: object, message?: string) => Promise<T>;
  transition: (id: string, action: "cancel" | "prepare" | "ready" | "ship" | "complete" | "request_refund" | "refund", note: string, tracking?: string) => Promise<void>;
  logout: () => Promise<void>;
  updateName: (name: string) => Promise<void>;
  saveDelivery: (delivery: SavedDelivery | undefined) => Promise<void>;
  refresh: () => Promise<void>;
};
const Context = createContext<Hub | null>(null);
export function useHub() {
  const hub = useContext(Context);
  if (!hub) throw Error("Missing provider");
  return hub;
}

export function Provider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<Data>(emptyData);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [settings, setSettings] = useState<(Store & { receipt_email: string }) | null>(null);
  const [server, setServer] = useState<ServerStatus | null>(null);
  const [ready, setReady] = useState(false), [error, setError] = useState(""), [toast, notify] = useState("");
  const [backendReady, setBackendReady] = useState(false), [unread, setUnread] = useState(0);
  const [cart, setCart] = useState<CartItem[]>([]);
  const owner = useRef<string | null>(null), generation = useRef(0), alive = useRef(false), cartLoaded = useRef(false), initializing = useRef(true);

  async function refresh(callback = false) {
    const version = ++generation.current;
    try {
      if (callback) await finishGoogleCallback();
      const user = await verifiedGoogleProfile();
      if (!alive.current || version !== generation.current) return;
      if (owner.current !== (user?.id || null) || !cartLoaded.current) {
        owner.current = user?.id || null; cartLoaded.current = true;
        let saved: CartItem[] = [];
        try { const value = JSON.parse(localStorage.getItem(CART + (owner.current || "guest")) || "[]"); if (Array.isArray(value)) saved = value; } catch {}
        setCart(saved); setData(emptyData()); setSettings(null);
      }
      setError("");
      try {
        const [snapshot, status] = await Promise.all([
          hubCall<Snapshot>(user ? "snapshot" : "catalog"),
          fetch("/api/commerce-status", { cache: "no-store" }).then(r => r.json() as Promise<ServerStatus>).catch(() => null),
        ]);
        if (!alive.current || version !== generation.current) return;
        setData({ ...emptyData(), books: snapshot.books.map(withBookCover), campaigns: snapshot.campaigns, orders: snapshot.orders || [],
          announcements: snapshot.announcements || [], allAnnouncements: snapshot.all_announcements || [] });
        setStore(snapshot.store); setSettings(snapshot.settings || null); setServer(status);
        setProfile(snapshot.profile || user); setUnread(snapshot.unread || 0); setBackendReady(true);
        if (snapshot.profile) {
          const key = "fixihub-session-logged:" + snapshot.profile.id;
          if (!sessionStorage.getItem(key)) { sessionStorage.setItem(key, "1"); void hubCall("session.start").catch(() => {}); void wakeNotifications(); }
        }
      } catch {
        if (!alive.current || version !== generation.current) return;
        setProfile(user); setData(emptyData()); setBackendReady(false); setStore(null);
      }
    } catch (e) {
      if (alive.current && version === generation.current) {
        owner.current = null; setProfile(null); setData(emptyData()); setCart([]); setBackendReady(false); setError((e as Error).message);
      }
    } finally { if (alive.current && version === generation.current) setReady(true); }
  }

  useEffect(() => {
    alive.current = true;
    initializing.current = true;
    void refresh(hasGoogleCallback()).finally(() => { if (alive.current) initializing.current = false; });
    const subscription = supabase?.auth.onAuthStateChange(event => {
      if (event === "INITIAL_SESSION" || initializing.current) return;
      if (event === "SIGNED_OUT") {
        ++generation.current; owner.current = null; setProfile(null); setData(emptyData()); setCart([]); setSettings(null); setBackendReady(false); setError("");
      }
      if (event === "TOKEN_REFRESHED") return;
      setTimeout(() => { if (alive.current) void refresh(); }, 0);
    });
    return () => { alive.current = false; ++generation.current; subscription?.data.subscription.unsubscribe(); };
  }, []);
  useEffect(() => { if (ready) { try { localStorage.setItem(CART + (profile?.id || "guest"), JSON.stringify(cart)); } catch {} } }, [cart, ready, profile?.id]);
  useEffect(() => {
    if (!ready) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 30000);
    return () => clearInterval(timer);
  }, [ready, profile?.id]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => notify(""), 6000); return () => clearTimeout(timer); }, [toast]);

  const paymentReady = backendReady && !!store && (store.chip_enabled || store.manual_qr_enabled);
  const commerceAvailable = paymentReady && !!store?.store_open;
  const can = (p: Permission) => canDo(profile, p);

  async function act<T = unknown>(action: string, input: object, message?: string) {
    const result = await hubCall<T>(action, input);
    await refresh();
    if (message) notify(message);
    return result;
  }
  async function logout() {
    if (!supabase) throw Error("Sign-in is not configured.");
    const id = owner.current;
    const result = await supabase.auth.signOut({ scope: "local" });
    if (result.error) throw Error("Could not sign out. Please try again.");
    localStorage.removeItem(CART + (id || "guest"));
    ++generation.current; owner.current = null; setProfile(null); setData(emptyData()); setCart([]); setSettings(null); setBackendReady(false); setError("");
  }
  function add(book: Book) {
    const state = availability(book, data.campaigns, store);
    if (!state.buyable) return notify(state.label + ".");
    const existing = cart.find(i => i.book_id === book.id);
    const next = existing ? cart.map(i => i.book_id === book.id ? { ...i, quantity: i.quantity + 1 } : i) : [...cart, { book_id: book.id, quantity: 1 }];
    const quantity = next.find(i => i.book_id === book.id)!.quantity;
    if (book.sale_mode === "sale" && quantity > book.stock) return notify(`Only ${book.stock} copies left.`);
    if (store && quantity > store.max_per_order) return notify(`Maximum ${store.max_per_order} copies per book.`);
    setCart(next); notify(`${book.title} added to your bag.`);
  }
  async function placeOrder(input: PlaceOrderInput, key: string) {
    if (!profile) throw Error("Sign in with Google first.");
    if (!commerceAvailable) throw Error("Checkout is not open.");
    const order = await hubCall<Order>("order.create", { request_id: key, items: cart.map(i => ({ book_id: i.book_id, quantity: i.quantity })), ...input, country: "MY" });
    setCart([]); localStorage.removeItem(CART + profile.id); await refresh();
    return order;
  }
  async function payChip(orderId: string) {
    const { checkout_url } = await serverCall<{ checkout_url: string }>("/api/pay/chip", { body: { order_id: orderId } });
    if (!checkout_url?.startsWith("https://")) throw Error("The payment page could not be opened.");
    window.location.assign(checkout_url);
  }
  async function upload(id: string, file: File, reference: string) {
    receiptValid(file); validateReceiptSignature(new Uint8Array(await file.slice(0, 8).arrayBuffer()), file.type);
    if (reference.trim().length < 3 || reference.length > 120) throw Error("Enter the transfer reference (3–120 characters).");
    await submitLiveReceipt(id, file, reference); await refresh(); notify("Receipt submitted. We'll verify it against the bank statement.");
  }
  async function receipt(path: string) {
    if (!supabase) throw Error("Sign in first.");
    const result = await supabase.storage.from("fixihub-receipts").createSignedUrl(path, 120);
    if (result.error) throw Error("Receipt access denied or expired. Reopen the receipt.");
    return result.data.signedUrl;
  }
  async function updateName(name: string) {
    if (!profile) throw Error("Sign in first.");
    if (!name.trim() || name.length > 100) throw Error("Enter a name of 1–100 characters.");
    await act("profile.update", { display_name: name.trim() }, "Profile saved.");
  }
  return <Context.Provider value={{
    data, profile, store, settings, server, demo: false, commerceAvailable, paymentReady, backendReady, ready, error, toast, cart, unread, setUnread, can,
    notify, setCart, add, placeOrder, payChip, upload, receipt, act, logout, updateName, refresh: () => refresh(),
    transition: async (id, action, note, tracking) => { await act("order.transition", { id, action, note, tracking }, "Order updated."); },
    saveDelivery: async delivery => { await act("profile.update", { delivery: delivery || null }, delivery ? "Delivery details saved." : "Saved address removed."); },
  }}>{children}</Context.Provider>;
}
