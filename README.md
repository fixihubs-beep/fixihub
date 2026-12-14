# FIXIHUB

Online bookstore and preorder system for Buku Fixi, by [SelaDevs](https://seladevs.my).
Customers buy in-stock books or preorder new releases, then pay with **CHIP** (FPX, cards, e-wallets, DuitNow) and choose **pickup in store** or **delivery by post**. The team sells at the counter with a **POS**, hands over pickups by **scanning a QR**, and runs everything from one **admin workspace**.

**Stack:** Next.js 16 · TypeScript · Supabase (Postgres, Auth with Google, Storage, Realtime) · CHIP Collect · Vercel · Telegram Bot API

- **Setup guide:** [docs/SETUP.md](docs/SETUP.md) (Supabase → CHIP → Vercel → Telegram → go live)
- **Screenshots of every screen** (desktop + mobile, all roles): open `/ss` on the site

## Features

| Area | What it does |
|---|---|
| Shop | Catalogue with live stock, preorder launches with capacity and release dates, bag and checkout |
| Payment | CHIP as the main gateway (callback signature check + re-check with CHIP). DuitNow QR + receipt upload as backup when CHIP is off or fails |
| Fulfilment | Pickup in store (free, with a pickup QR per order) or post (Semenanjung / East Malaysia rates) |
| POS | Staff build a sale; the screen shows a CHIP QR; the customer pays on their phone; the screen turns PAID by itself |
| Pickup | Camera QR scanner (or type the code); one-tap hand-over, blocked if unpaid or not released yet |
| Admin | Orders, QR receipt review, books and stock, launches, announcements (banner / pop-up), store and pickup settings, reports with CSV, activity log |
| Roles | Customer, Cashier, Staff, Admin, Superadmin. Roles are presets; the superadmin ticks exact permissions per person |
| Activity log | Every change, every blocked attempt, with before → after values. Append-only: nobody can edit or delete it |
| Alerts | In-app bell with live updates and two sounds (new order chime, cancellation buzz) |
| Telegram | One private group with 12 topics (orders, POS, receipts, cancellations, pickup, stock, team & security, daily summary…), set up from Admin |
| Waiting room | Optional queue for big launches, so checkout isn't overwhelmed |

## Roles

| Can do | Customer | Cashier | Staff | Admin | Superadmin |
|---|:-:|:-:|:-:|:-:|:-:|
| Shop, pay, own orders, pickup QR | ✓ | ✓ | ✓ | ✓ | ✓ |
| POS and pickup scanner | | ✓ | ✓ | ✓ | ✓ |
| All orders, fulfilment, QR receipt review, stock | | | ✓ | ✓ | ✓ |
| Cancel/refund, books, launches, announcements, store settings, reports, logs | | | | ✓ | ✓ |
| Team permissions, payment settings, Telegram | | | | | ✓ |

These are the default presets. The superadmin can change any permission per person. Every check is enforced in the database, not only in the UI.

## Database (ERD)

All tables live in the private `hub` schema. Browsers can only call `public.hub_api(action, data)`, which checks permissions for every action. The server (CHIP callbacks, receipts, Telegram) uses `public.hub_server(...)` with the service-role key. Install everything with [`supabase/production/v2-ALL-IN-ONE.sql`](supabase/production/v2-ALL-IN-ONE.sql).

Solid lines are foreign keys. Dotted lines are links filled in by database rules and triggers. `text_array` means Postgres `text[]`.

```mermaid
erDiagram
    AUTH_USERS {
        uuid id PK
        text email
        jsonb raw_user_meta_data
        jsonb raw_app_meta_data "providers: google"
    }

    PROFILES {
        uuid id PK, FK "auth.users.id"
        text display_name
        text email
        text avatar_url
        text role "customer | cashier | staff | admin | superadmin"
        text_array permissions "per-person permission boxes"
        boolean active
        jsonb delivery "saved address"
        timestamptz notif_read_at
        timestamptz last_seen_at
        timestamptz created_at
    }

    ROLE_PRESETS {
        text role PK "cashier | staff | admin"
        text_array permissions
    }

    TEAM_INVITES {
        text email PK
        text role
        timestamptz created_at
        timestamptz used_at "set on first Google sign-in"
    }

    SETTINGS {
        boolean id PK "single row"
        boolean store_open
        text store_name
        text support_contact
        text receipt_email
        boolean shipping_enabled
        numeric postage_west
        numeric postage_east
        boolean pickup_enabled
        text pickup_name
        text pickup_address
        text pickup_hours
        integer hold_minutes
        integer pos_hold_minutes
        boolean queue_enabled
        integer queue_slots
        integer max_per_order
        boolean chip_enabled
        boolean manual_qr_enabled
        text qr_url
        text payee
        text bank_name
        text account_number
        text telegram_chat_id "group ID"
        jsonb telegram_topics "event kind -> topic ID"
        text_array telegram_off "muted topics"
    }

    BOOKS {
        uuid id PK
        text slug UK
        text title
        text author
        text category
        text description
        numeric price
        integer stock
        text sale_mode "catalog_only | sale | preorder"
        text cover_image
        integer page_count
        date publication_date
        integer sort
        boolean active
    }

    CAMPAIGNS {
        uuid id PK
        uuid book_id FK
        text title
        timestamptz opens_at
        timestamptz closes_at
        timestamptz release_at
        integer capacity
        boolean active
        boolean featured
    }

    ANNOUNCEMENTS {
        uuid id PK
        text title
        text body
        text kind "banner | popup"
        text tone "info | success | warning"
        text link_url
        timestamptz starts_at
        timestamptz ends_at
        boolean active
        uuid created_by FK
    }

    QUEUE {
        uuid user_id PK, FK "auth.users.id"
        bigint sequence UK
        text state "waiting | active | expired | complete"
        timestamptz joined_at
        timestamptz expires_at
    }

    ORDERS {
        uuid id PK
        bigint number UK "FX-1001"
        text channel "online | pos"
        uuid customer_id FK "null for POS walk-in"
        uuid created_by FK
        uuid request_id "idempotency key"
        text customer_name
        text email
        text phone
        text fulfilment "shipping | pickup | counter"
        text address
        text region
        text status "pending_payment ... completed"
        numeric book_total
        numeric shipping_total
        numeric total "generated"
        text payment_method "chip | manual_qr"
        timestamptz expires_at
        timestamptz paid_at
        text pickup_code UK "QR code"
        timestamptz picked_up_at
        uuid picked_up_by FK
        text tracking_number
        boolean refund_due
        boolean restocked
        timestamptz created_at
    }

    ORDER_ITEMS {
        uuid id PK
        uuid order_id FK
        uuid book_id FK
        uuid campaign_id FK "preorder only"
        text sale_mode "sale | preorder"
        text title "snapshot"
        numeric unit_price "snapshot"
        integer quantity
    }

    PAYMENTS {
        uuid id PK
        uuid order_id FK
        text provider "chip | manual_qr"
        text status "pending | paid | failed | rejected | refunded"
        numeric amount
        text chip_purchase_id UK
        text checkout_url
        boolean is_test
        text receipt_path UK, FK
        text reference
        text note
        uuid reviewed_by FK
        timestamptz paid_at
        jsonb raw
    }

    UPLOADS {
        text path PK "private receipt file"
        uuid order_id FK
        uuid customer_id FK
        text mime
        timestamptz expires_at
    }

    AUDIT_LOG {
        bigint id PK
        timestamptz at
        uuid actor_id FK
        text actor_name
        text actor_role
        text action
        text entity
        text entity_id
        jsonb before
        jsonb after
        text detail
        text outcome "ok | denied | error"
        text ip
    }

    NOTIFICATIONS {
        bigint id PK
        text kind
        text sound "order | cancel | null"
        text title
        text body
        uuid order_id FK
        timestamptz created_at
    }

    OUTBOX {
        uuid id PK
        text kind "LOGIN | RETURNING | PENDING | ORDER | POS | PAYMENT | CANCEL | FULFIL | STOCK | SECURITY | FEEDBACK | SUMMARY"
        text source_id "UK with kind: sent once"
        jsonb payload "message data"
        integer attempts
        timestamptz available_at "next retry"
        timestamptz sent_at
        text last_error
    }

    FEEDBACK {
        uuid id PK
        uuid user_id FK
        text category
        text message
        text page
        timestamptz created_at
    }

    AUTH_USERS ||--o| PROFILES : "has"
    AUTH_USERS ||--o| QUEUE : "waits in"
    AUTH_USERS ||--o{ FEEDBACK : "sends"
    ROLE_PRESETS |o..o{ PROFILES : "fills permissions"
    TEAM_INVITES |o..o| PROFILES : "assigns role on sign-in"

    PROFILES ||--o{ ORDERS : "places (customer)"
    PROFILES ||--o{ ORDERS : "creates (cashier POS)"
    PROFILES |o--o{ ORDERS : "hands over pickup"
    PROFILES |o--o{ PAYMENTS : "verifies receipt"
    PROFILES |o--o{ ANNOUNCEMENTS : "publishes"
    PROFILES |o--o{ AUDIT_LOG : "performs action"

    BOOKS ||--o{ CAMPAIGNS : "launched in"
    BOOKS ||--o{ ORDER_ITEMS : "sold as"
    CAMPAIGNS |o--o{ ORDER_ITEMS : "reserves"

    ORDERS ||--|{ ORDER_ITEMS : "contains"
    ORDERS ||--o{ PAYMENTS : "paid by"
    ORDERS ||--o{ UPLOADS : "receipt files"
    UPLOADS |o--o| PAYMENTS : "evidence for"
    ORDERS |o--o{ NOTIFICATIONS : "alerts staff"

    ORDERS |o..o{ OUTBOX : "orders, POS, cancellations, pickup, unpaid"
    PAYMENTS |o..o{ OUTBOX : "QR receipt uploaded, approved, rejected"
    PROFILES |o..o{ OUTBOX : "new sign-up, returning customer"
    BOOKS |o..o{ OUTBOX : "low stock, sold out"
    AUDIT_LOG |o..o{ OUTBOX : "security events"
    FEEDBACK |o..o{ OUTBOX : "feedback message"
```

**Order lifecycle:** `pending_payment` → `paid` → `preparing` → `ready_for_pickup` / `shipped` → `completed`. Side paths: `payment_review` (QR receipt), `expired` (unpaid hold ran out, stock released), `cancelled`, `refund_requested`, `refunded`, `payment_issue` (paid after stock ran out).

## Run locally
ccc
Requires Node.js 22+.

```sh
npm install
cp .env.example .env.local   # fill in Supabase, CHIP test keys, Telegram bot token
npm run dev
```

Open http://127.0.0.1:3000. Full production setup: [docs/SETUP.md](docs/SETUP.md).

## Project structure

| Path | What's in it |
|---|---|
| `supabase/production/v2-ALL-IN-ONE.sql` | Whole database in one file: tables, permissions, logs, triggers, migration from v1, starter books, team invites |
| `app/api/pay/*`, `app/api/chip/callback` | CHIP checkout, status check, signed callback |
| `app/api/receipts/submit` | DuitNow QR receipt check (real file type) |
| `app/api/telegram`, `app/api/notifications/*` | Telegram setup, sender, scheduled worker |
| `components/shop.tsx` | Product, preorders, checkout, payment, orders, pickup QR |
| `components/admin.tsx`, `components/admin-manage.tsx` | Admin workspace |
| `components/pos.tsx`, `components/pickup.tsx` | POS and pickup scanner |
| `components/alerts.tsx` | Bell, sounds, announcements |
| `lib/chip.ts`, `lib/telegram.ts`, `lib/server.ts` | Server-only integrations |
| `public/ss/` | Screenshots served at `/ss` |

## Tests

```sh
npm run typecheck
npm test               # rules, permissions, CHIP signatures, Telegram formats/routing
npm run test:hub-db    # full database: permissions, payments, pickup, POS, logs, Telegram events
npm run build
```

`test:hub-db` runs the real SQL in an in-memory Postgres (PGlite). It doesn't replace testing against your real Supabase project and CHIP test mode; see the checklist in [docs/SETUP.md](docs/SETUP.md).

> Older files (`supabase/migrations/001_fixihub.sql`, `supabase/production/commerce.sql`, `npm run test:db`, `npm run test:e2e`, and docs like `PAYMENT-LAUNCH.md`) belong to the v1 KACAU-only preview. They're kept for the BIK11003 report history and are not used by v2.
