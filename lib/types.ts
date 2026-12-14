export type Permission =
  | "pos.sell" | "pickup.release" | "orders.view" | "orders.fulfil" | "orders.cancel" | "payments.review"
  | "refunds.issue" | "books.manage" | "stock.adjust" | "campaigns.manage" | "announcements.manage"
  | "store.manage" | "reports.view" | "logs.view" | "notifications.receive"
  | "team.manage" | "payments.settings";
export type Role = "customer" | "cashier" | "staff" | "admin" | "superadmin";

export type Book = {
  id: string;
  title: string;
  slug: string;
  author: string;
  category: string;
  price: number;
  stock: number;
  color: string;
  description: string;
  format: "physical" | "ebook";
  cover_image?: string | null;
  back_cover_image?: string | null;
  source_url: string | null;
  provenance?: "public_metadata" | "demo";
  active: boolean;
  sale_mode?: "catalog_only" | "sale" | "preorder";
  page_count?: number | null;
  publication_date?: string | null;
  sort?: number;
};
export type Campaign = {
  id: string;
  book_id: string;
  title: string;
  opens_at: string;
  closes_at: string;
  release_at: string;
  capacity: number;
  reserved: number;
  active: boolean;
  featured?: boolean;
};
export type CartItem = { book_id: string; quantity: number; campaign_id?: string };
export type OrderItem = {
  id?: string;
  book_id: string;
  campaign_id?: string | null;
  sale_mode?: "sale" | "preorder";
  quantity: number;
  unit_price: number;
  title: string;
  format?: string;
};
export type Payment = {
  id: string;
  order_id: string;
  provider?: "chip" | "manual_qr";
  kind?: "book" | "shipping";
  amount: number;
  status: "pending" | "paid" | "verified" | "failed" | "rejected" | "refunded";
  receipt_path?: string | null;
  checkout_url?: string | null;
  chip_purchase_id?: string | null;
  is_test?: boolean | null;
  note: string;
  created_at: string;
  reviewed_by?: string;
  reviewed_at?: string;
  paid_at?: string | null;
  reference?: string | null;
};
export type OrderStatus =
  | "pending_payment" | "payment_review" | "paid" | "preparing" | "ready_for_pickup" | "shipped" | "completed"
  | "cancelled" | "expired" | "refund_requested" | "refunded" | "payment_issue";
export type Order = {
  id: string;
  number?: number;
  ref?: string;
  channel?: "online" | "pos";
  customer_id: string | null;
  created_by?: string;
  customer_name: string;
  created_at: string;
  status: OrderStatus;
  book_total: number;
  shipping_total: number;
  total?: number;
  fulfilment?: "shipping" | "pickup" | "counter";
  payment_method?: "chip" | "manual_qr" | null;
  address: string;
  region?: string;
  tracking_number: string | null;
  items: OrderItem[];
  payments?: Payment[];
  request_id?: string;
  expires_at?: string | null;
  paid_at?: string | null;
  pickup_code?: string;
  picked_up_at?: string | null;
  refund_due?: boolean;
  cancel_reason?: string | null;
  phone?: string;
  email?: string;
};
export type Entitlement = { id: string; customer_id: string; book_id: string; order_id: string; title: string; active: boolean; created_at: string };
export type SavedDelivery = {
  dialCode: string; phone: string; recipient: string; address1: string; address2: string;
  postcode: string; city: string; country: string; region: string;
};
export type Profile = {
  avatar_url?: string;
  delivery?: SavedDelivery;
  id: string;
  email?: string;
  display_name: string;
  role: Role;
  permissions?: Permission[];
  active?: boolean;
  last_seen_at?: string;
  created_at?: string;
};
export type Announcement = {
  id: string; title: string; body: string; kind: "banner" | "popup"; tone: "info" | "success" | "warning";
  link_url?: string | null; link_label?: string | null; starts_at: string; ends_at?: string | null; active: boolean;
};
export type Store = {
  store_open: boolean; store_name: string; support_contact: string; receipt_email?: string;
  shipping_enabled: boolean; postage_west: number; postage_east: number;
  pickup_enabled: boolean; pickup_name: string; pickup_address: string; pickup_hours: string; pickup_instructions: string;
  hold_minutes: number; pos_hold_minutes: number; queue_enabled: boolean; queue_slots: number; queue_minutes: number; max_per_order: number;
  chip_enabled: boolean; manual_qr_enabled: boolean; qr_url: string; payee: string; bank_name: string; account_number: string; payment_instructions: string;
};
export type StaffNotification = { id: number; kind: string; sound: "order" | "cancel" | null; title: string; body: string; order_id: string | null; created_at: string };
export type AuditEntry = {
  id: number; at: string; actor_id: string | null; actor_name: string | null; actor_role: string | null; action: string;
  entity: string | null; entity_id: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null;
  detail: string | null; outcome: "ok" | "denied" | "error"; ip: string | null; user_agent: string | null;
};
export type AccessRecord = { id: string; entitlement_id: string; created_at: string; outcome: string };
export type Data = {
  books: Book[];
  campaigns: Campaign[];
  orders: Order[];
  payments: Payment[];
  entitlements: Entitlement[];
  profiles: Profile[];
  access: AccessRecord[];
  events?: AuditEvent[];
  announcements: Announcement[];
  allAnnouncements: Announcement[];
};
export type AuditEvent = { id: string; actor_id: string; order_id?: string; action: string; detail: string; created_at: string };
