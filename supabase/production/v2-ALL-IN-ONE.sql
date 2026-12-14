-- ============================================================================
-- FIXIHUB v2 · ALL-IN-ONE INSTALL
-- Paste this whole file into Supabase → SQL Editor → Run. Safe to run again.
--   1. Database, permissions, activity log, notifications, payments, storage
--   2. Copies users/orders from the old KACAU system (if it exists)
--   3. Starter book catalogue (skipped for books that already exist)
--   4. Auto-expiry of unpaid orders every minute (pg_cron)
--   5. Your team: roles are applied when each person first signs in with Google
--   6. Optional: Telegram sender every minute (fill in CRON_SECRET below first)
-- The store installs CLOSED. Open it from Admin → Store & pickup.
-- ============================================================================

-- ============================================================================
-- FIXIHUB v2 — production schema (Supabase / PostgreSQL 15+)
-- Run this whole file in the Supabase SQL Editor. Safe to re-run.
-- Installs CLOSED: the store stays closed until an admin opens it.
--
-- Contents
--  1. Settings, profiles, permissions & role presets
--  2. Append-only activity log (every change, every denied attempt)
--  3. Catalogue: books, stock, preorder campaigns, announcements
--  4. Orders (online + POS), shipping / pickup, pickup QR codes
--  5. Payments: CHIP (primary) + manual DuitNow QR receipts (backup)
--  6. Staff notifications (realtime, with sound type) + Telegram outbox
--  7. Public API  : public.hub_api(action, data)        -> browser (RLS-safe)
--     Server API  : public.hub_server(action, actor, data) -> service role only
--  8. Migration from v1 (fixihub_live) if it exists
-- ============================================================================
begin;
create schema if not exists hub;
revoke all on schema hub from public, anon, authenticated;

-- ---------------------------------------------------------------- 1. SETTINGS
create table if not exists hub.settings (
 id boolean primary key default true check (id),
 store_open boolean not null default false,
 store_name text not null default 'FIXIHUB',
 support_contact text not null default '',
 receipt_email text not null default '',
 shipping_enabled boolean not null default true,
 postage_west numeric(10,2) not null default 5 check (postage_west >= 0),
 postage_east numeric(10,2) not null default 10 check (postage_east >= 0),
 pickup_enabled boolean not null default true,
 pickup_name text not null default '',
 pickup_address text not null default '',
 pickup_hours text not null default '',
 pickup_instructions text not null default '',
 hold_minutes integer not null default 30 check (hold_minutes between 5 and 1440),
 pos_hold_minutes integer not null default 15 check (pos_hold_minutes between 5 and 120),
 queue_enabled boolean not null default false,
 queue_slots integer not null default 50 check (queue_slots between 1 and 1000),
 queue_minutes integer not null default 10 check (queue_minutes between 2 and 60),
 max_per_order integer not null default 10 check (max_per_order between 1 and 1000),
 chip_enabled boolean not null default false,
 manual_qr_enabled boolean not null default false,
 qr_url text not null default '',
 payee text not null default '',
 bank_name text not null default '',
 account_number text not null default '',
 payment_instructions text not null default '',
 telegram_chat_id text not null default '',
 telegram_topics jsonb not null default '{}'::jsonb,
 telegram_off text[] not null default '{}',
 updated_at timestamptz not null default now()
);
insert into hub.settings(id) values (true) on conflict do nothing;
alter table hub.settings add column if not exists telegram_chat_id text not null default '';
alter table hub.settings add column if not exists telegram_topics jsonb not null default '{}'::jsonb;
alter table hub.settings add column if not exists telegram_off text[] not null default '{}';

create or replace function hub.all_permissions() returns text[] language sql immutable as $$
 select array['pos.sell','pickup.release','orders.view','orders.fulfil','orders.cancel','payments.review',
  'refunds.issue','books.manage','stock.adjust','campaigns.manage','announcements.manage','store.manage',
  'reports.view','logs.view','notifications.receive']::text[]
$$;

create table if not exists hub.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null default 'Reader',
 email text not null default '',
 avatar_url text,
 role text not null default 'customer' check (role in ('customer','cashier','staff','admin','superadmin')),
 permissions text[] not null default '{}' check (permissions <@ hub.all_permissions()),
 active boolean not null default true,
 delivery jsonb,
 notif_read_at timestamptz not null default now(),
 last_seen_at timestamptz not null default now(),
 created_at timestamptz not null default now()
);
create index if not exists profiles_email on hub.profiles(lower(email));
create index if not exists profiles_staff on hub.profiles(role) where role <> 'customer';

create table if not exists hub.role_presets (
 role text primary key check (role in ('cashier','staff','admin')),
 permissions text[] not null check (permissions <@ hub.all_permissions())
);
insert into hub.role_presets values
 ('cashier', array['pos.sell','pickup.release','notifications.receive']),
 ('staff',   array['pos.sell','pickup.release','orders.view','orders.fulfil','payments.review','stock.adjust','notifications.receive']),
 ('admin',   array['pos.sell','pickup.release','orders.view','orders.fulfil','orders.cancel','payments.review','refunds.issue',
              'books.manage','stock.adjust','campaigns.manage','announcements.manage','store.manage','reports.view','logs.view','notifications.receive'])
on conflict (role) do nothing;

-- Pre-assigned roles by Google email: applied automatically on that person's first sign-in.
create table if not exists hub.team_invites (
 email text primary key check (email = lower(trim(email)) and email like '%@%'),
 role text not null check (role in ('cashier','staff','admin','superadmin')),
 created_at timestamptz not null default now(),
 used_at timestamptz
);

-- Actor = signed-in user, or the user a trusted server call acts for.
create or replace function hub.actor_id() returns uuid language sql stable as $$
 select coalesce(auth.uid(), nullif(current_setting('hub.actor', true), '')::uuid)
$$;
create or replace function hub.can_user(p_user uuid, p text) returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from hub.profiles where id = p_user and active
  and (role = 'superadmin' or (role <> 'customer' and p = any(permissions))))
$$;
create or replace function hub.can(p text) returns boolean language sql stable security definer set search_path = '' as $$
 select hub.can_user(hub.actor_id(), p)
$$;
create or replace function hub.is_superadmin(p_user uuid default null) returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from hub.profiles where id = coalesce(p_user, hub.actor_id()) and active and role = 'superadmin')
$$;
-- Used by Storage / Realtime policies (evaluated as the signed-in user).
create or replace function public.hub_can(p text) returns boolean language sql stable security definer set search_path = '' as $$
 select hub.can_user(auth.uid(), p)
$$;
create or replace function public.hub_is_superadmin() returns boolean language sql stable security definer set search_path = '' as $$
 select hub.is_superadmin(auth.uid())
$$;
revoke all on function public.hub_can(text), public.hub_is_superadmin() from public, anon;
grant execute on function public.hub_can(text), public.hub_is_superadmin() to authenticated;

-- ------------------------------------------------------------ 2. ACTIVITY LOG
create table if not exists hub.audit_log (
 id bigint generated always as identity primary key,
 at timestamptz not null default clock_timestamp(),
 actor_id uuid, actor_name text, actor_role text,
 action text not null, entity text, entity_id text,
 before jsonb, after jsonb, detail text,
 outcome text not null default 'ok' check (outcome in ('ok','denied','error')),
 ip text, user_agent text
);
create index if not exists audit_at on hub.audit_log(at desc);
create index if not exists audit_actor on hub.audit_log(actor_id, at desc);
create index if not exists audit_entity on hub.audit_log(entity, entity_id);
create or replace function hub.audit_immutable() returns trigger language plpgsql as $$
begin raise exception 'The activity log is append-only.'; end $$;
drop trigger if exists audit_no_change on hub.audit_log;
create trigger audit_no_change before update or delete on hub.audit_log for each row execute function hub.audit_immutable();
drop trigger if exists audit_no_truncate on hub.audit_log;
create trigger audit_no_truncate before truncate on hub.audit_log for each statement execute function hub.audit_immutable();

create or replace function hub.req_header(h text) returns text language plpgsql stable as $$
begin return left(nullif(current_setting('request.headers', true), '')::jsonb ->> h, 300);
exception when others then return null; end $$;

create or replace function hub.log(p_action text, p_entity text default null, p_id text default null,
 p_before jsonb default null, p_after jsonb default null, p_detail text default null, p_outcome text default 'ok')
returns void language plpgsql security definer set search_path = '' as $$
declare a uuid := hub.actor_id(); pr hub.profiles;
begin
 select * into pr from hub.profiles where id = a;
 insert into hub.audit_log(actor_id, actor_name, actor_role, action, entity, entity_id, before, after, detail, outcome, ip, user_agent)
 values (a, coalesce(pr.display_name, case when a is null then 'System' else 'Unknown' end),
  coalesce(pr.role, case when a is null then 'system' end), p_action, p_entity, p_id, p_before, p_after,
  left(p_detail, 2000), p_outcome,
  nullif(trim(split_part(coalesce(hub.req_header('x-forwarded-for'), ''), ',', 1)), ''), hub.req_header('user-agent'));
end $$;

-- Generic row trigger: records only the columns that changed. The calling
-- operation name and reason come from transaction settings hub.action / hub.reason,
-- so direct SQL-editor edits are logged too (as "System").
create or replace function hub.audit_row() returns trigger language plpgsql security definer set search_path = '' as $$
declare o jsonb; n jsonb; b jsonb := '{}'; a jsonb := '{}'; k text;
 ignored text[] := array['updated_at','last_seen_at','notif_read_at','raw'];
begin
 if TG_OP = 'INSERT' then n := to_jsonb(new) - ignored; a := n;
 elsif TG_OP = 'DELETE' then o := to_jsonb(old) - ignored; b := o;
 else
  o := to_jsonb(old); n := to_jsonb(new);
  for k in select key from jsonb_each(n) loop
   if not (k = any(ignored)) and (o -> k) is distinct from (n -> k) then
    b := b || jsonb_build_object(k, o -> k); a := a || jsonb_build_object(k, n -> k);
   end if;
  end loop;
  if a = '{}'::jsonb then return null; end if;
 end if;
 perform hub.log(coalesce(nullif(current_setting('hub.action', true), ''), TG_TABLE_NAME || '.' || lower(TG_OP)),
  TG_TABLE_NAME, coalesce(n ->> 'id', o ->> 'id', n ->> 'role', o ->> 'role'), nullif(b, '{}'), nullif(a, '{}'),
  nullif(current_setting('hub.reason', true), ''));
 return null;
end $$;

-- ---------------------------------------------------------------- 3. CATALOGUE
create table if not exists hub.books (
 id uuid primary key default gen_random_uuid(),
 slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
 title text not null check (length(title) between 1 and 200),
 author text not null default '',
 category text not null default '',
 description text not null default '',
 price numeric(10,2) not null check (price >= 0),
 stock integer not null default 0 check (stock >= 0),
 sale_mode text not null default 'catalog_only' check (sale_mode in ('catalog_only','sale','preorder')),
 format text not null default 'physical' check (format in ('physical')),
 cover_image text, back_cover_image text,
 color text not null default '#19b467' check (color ~ '^#[0-9A-Fa-f]{6}$'),
 page_count integer check (page_count is null or page_count > 0),
 publication_date date,
 source_url text,
 sort integer not null default 100,
 active boolean not null default true,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists hub.campaigns (
 id uuid primary key default gen_random_uuid(),
 book_id uuid not null references hub.books(id),
 title text not null,
 opens_at timestamptz not null, closes_at timestamptz not null, release_at timestamptz not null,
 capacity integer not null check (capacity between 1 and 1000000),
 active boolean not null default false,
 featured boolean not null default false,
 created_at timestamptz not null default now(),
 check (opens_at < closes_at and closes_at <= release_at)
);
create index if not exists campaigns_book on hub.campaigns(book_id);
create table if not exists hub.announcements (
 id uuid primary key default gen_random_uuid(),
 title text not null check (length(title) between 1 and 120),
 body text not null default '' check (length(body) <= 2000),
 kind text not null default 'banner' check (kind in ('banner','popup')),
 tone text not null default 'info' check (tone in ('info','success','warning')),
 link_url text check (link_url is null or link_url ~ '^(https://|/)'),
 link_label text,
 starts_at timestamptz not null default now(),
 ends_at timestamptz,
 active boolean not null default true,
 created_by uuid,
 created_at timestamptz not null default now(),
 check (ends_at is null or ends_at > starts_at)
);

-- -------------------------------------------------------------------- 4. ORDERS
create table if not exists hub.queue (
 user_id uuid primary key references auth.users(id) on delete cascade,
 sequence bigint generated always as identity unique,
 state text not null check (state in ('waiting','active','expired','complete')),
 joined_at timestamptz not null default clock_timestamp(),
 seen_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz
);
create table if not exists hub.orders (
 id uuid primary key default gen_random_uuid(),
 number bigint generated always as identity (start with 1001) unique,
 channel text not null check (channel in ('online','pos')),
 customer_id uuid references hub.profiles(id),
 created_by uuid not null references hub.profiles(id),
 request_id uuid not null,
 customer_name text not null default '',
 email text not null default '',
 phone text not null default '',
 fulfilment text not null check (fulfilment in ('shipping','pickup','counter')),
 address text not null default '',
 country text not null default 'MY',
 region text not null default '',
 status text not null default 'pending_payment' check (status in ('pending_payment','payment_review','paid','preparing',
  'ready_for_pickup','shipped','completed','cancelled','expired','refund_requested','refunded','payment_issue')),
 book_total numeric(12,2) not null default 0 check (book_total >= 0),
 shipping_total numeric(12,2) not null default 0 check (shipping_total >= 0),
 total numeric(12,2) generated always as (book_total + shipping_total) stored,
 payment_method text check (payment_method in ('chip','manual_qr')),
 expires_at timestamptz,
 paid_at timestamptz,
 pickup_code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
 picked_up_at timestamptz, picked_up_by uuid,
 tracking_number text, shipped_at timestamptz,
 refund_due boolean not null default false,
 restocked boolean not null default false,
 cancel_reason text,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 unique (created_by, request_id),
 check (channel = 'pos' or customer_id is not null)
);
create index if not exists orders_customer on hub.orders(customer_id, created_at desc);
create index if not exists orders_status on hub.orders(status, created_at desc);
create index if not exists orders_expiry on hub.orders(expires_at) where status = 'pending_payment';
create table if not exists hub.order_items (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references hub.orders(id) on delete cascade,
 book_id uuid not null references hub.books(id),
 campaign_id uuid references hub.campaigns(id),
 sale_mode text not null check (sale_mode in ('sale','preorder')),
 title text not null,
 unit_price numeric(10,2) not null check (unit_price >= 0),
 quantity integer not null check (quantity between 1 and 1000),
 unique (order_id, book_id)
);
create index if not exists items_campaign on hub.order_items(campaign_id);

-- ------------------------------------------------------------------ 5. PAYMENTS
create table if not exists hub.uploads (
 path text primary key,
 order_id uuid not null references hub.orders(id),
 customer_id uuid not null references auth.users(id),
 mime text not null check (mime in ('image/jpeg','image/png','application/pdf')),
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default clock_timestamp() + interval '15 minutes'
);
create table if not exists hub.payments (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references hub.orders(id),
 provider text not null check (provider in ('chip','manual_qr')),
 status text not null default 'pending' check (status in ('pending','paid','failed','rejected','refunded')),
 amount numeric(12,2) not null check (amount >= 0),
 chip_purchase_id text unique,
 checkout_url text,
 is_test boolean,
 receipt_path text unique,
 reference text,
 note text not null default '',
 reviewed_by uuid, reviewed_at timestamptz,
 paid_at timestamptz,
 raw jsonb,
 created_at timestamptz not null default clock_timestamp()
);
create index if not exists payments_order on hub.payments(order_id);
create unique index if not exists payments_one_open_receipt on hub.payments(order_id) where provider = 'manual_qr' and status = 'pending';
create unique index if not exists payments_reference on hub.payments(lower(trim(reference))) where provider = 'manual_qr' and status <> 'rejected';

-- ------------------------------------------------------------- 6. NOTIFICATIONS
create table if not exists hub.notifications (
 id bigint generated always as identity primary key,
 kind text not null,
 sound text check (sound in ('order','cancel')),
 title text not null,
 body text not null default '',
 order_id uuid,
 created_at timestamptz not null default clock_timestamp()
);
create index if not exists notifications_at on hub.notifications(created_at desc);
create table if not exists hub.outbox (
 id uuid primary key default gen_random_uuid(),
 kind text not null,
 source_id text not null, payload jsonb not null,
 created_at timestamptz not null default now(), attempts integer not null default 0,
 available_at timestamptz not null default now(), lease uuid, sent_at timestamptz, last_error text,
 unique (kind, source_id)
);
create index if not exists outbox_pending on hub.outbox(available_at, created_at) where sent_at is null;
create or replace function hub.telegram_kinds() returns text[] language sql immutable as $$
 select array['LOGIN','RETURNING','PENDING','ORDER','POS','PAYMENT','CANCEL','FULFIL','STOCK','SECURITY','FEEDBACK','SUMMARY']::text[]
$$;
alter table hub.outbox drop constraint if exists outbox_kind_check;
alter table hub.outbox add constraint outbox_kind_check check (kind = any(hub.telegram_kinds()));
-- Queue one Telegram message (deduplicated by kind + source).
create or replace function hub.tg(p_kind text, p_source text, p_payload jsonb) returns void language sql security definer set search_path = '' as $$
 insert into hub.outbox(kind, source_id, payload) values (p_kind, p_source, p_payload) on conflict (kind, source_id) do nothing
$$;
create table if not exists hub.feedback (
 id uuid primary key, user_id uuid not null references auth.users(id),
 category text not null, message text not null, page text not null, created_at timestamptz not null default now()
);

-- Every table is private: no direct API access. Only the functions below.
do $$ declare t text; begin
 foreach t in array array['settings','profiles','role_presets','team_invites','audit_log','books','campaigns','announcements','queue',
  'orders','order_items','uploads','payments','notifications','outbox','feedback'] loop
  execute format('alter table hub.%I enable row level security', t);
 end loop;
end $$;
revoke all on all tables in schema hub from public, anon, authenticated;
revoke all on all sequences in schema hub from public, anon, authenticated;

do $$ declare t text; begin
 foreach t in array array['settings','profiles','role_presets','books','campaigns','announcements','orders','payments'] loop
  execute format('drop trigger if exists audit_row on hub.%I', t);
  execute format('create trigger audit_row after insert or update or delete on hub.%I for each row execute function hub.audit_row()', t);
 end loop;
end $$;
create or replace function hub.touch() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists touch on hub.books;  create trigger touch before update on hub.books  for each row execute function hub.touch();
drop trigger if exists touch on hub.orders; create trigger touch before update on hub.orders for each row execute function hub.touch();
drop trigger if exists touch on hub.settings; create trigger touch before update on hub.settings for each row execute function hub.touch();

-- Staff notification: stored, then pushed live to the private "hub:staff" channel.
create or replace function hub.notify(p_kind text, p_sound text, p_title text, p_body text, p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare n hub.notifications;
begin
 insert into hub.notifications(kind, sound, title, body, order_id) values (p_kind, p_sound, p_title, p_body, p_order) returning * into n;
 begin
  perform realtime.send(to_jsonb(n), 'notification', 'hub:staff', true);
 exception when others then null; -- Realtime is best-effort; the bell also refreshes.
 end;
end $$;

-- Live delivery only to people allowed to receive order notifications.
do $$ begin
 if to_regclass('realtime.messages') is not null then
  execute 'drop policy if exists hub_staff_alerts on realtime.messages';
  execute $p$create policy hub_staff_alerts on realtime.messages for select to authenticated
   using (realtime.topic() = 'hub:staff' and public.hub_can('notifications.receive'))$p$;
 end if;
end $$;

-- --------------------------------------------------------------- HELPERS
create or replace function hub.hold_statuses() returns text[] language sql immutable as $$
 select array['payment_review','paid','preparing','ready_for_pickup','shipped','completed','refund_requested']::text[]
$$;
create or replace function hub.campaign_reserved(p_id uuid) returns integer language sql stable set search_path = '' as $$
 select coalesce(sum(i.quantity), 0)::integer from hub.order_items i join hub.orders o on o.id = i.order_id
 where i.campaign_id = p_id and (o.status = any(hub.hold_statuses()) or (o.status = 'pending_payment' and o.expires_at > clock_timestamp()))
$$;
create or replace function hub.ref(o hub.orders) returns text language sql immutable as $$ select 'FX-' || o.number $$;
create or replace function hub.book_json(b hub.books) returns jsonb language sql stable as $$ select to_jsonb(b) $$;
create or replace function hub.campaign_json(c hub.campaigns) returns jsonb language sql stable set search_path = '' as $$
 select to_jsonb(c) || jsonb_build_object('reserved', hub.campaign_reserved(c.id))
$$;
create or replace function hub.order_json(o hub.orders, p_private boolean default true) returns jsonb language sql stable set search_path = '' as $$
 select (to_jsonb(o) || jsonb_build_object('ref', hub.ref(o),
  'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.title) from hub.order_items i where i.order_id = o.id), '[]'),
  'payments', coalesce((select jsonb_agg(to_jsonb(p) - 'raw' order by p.created_at) from hub.payments p where p.order_id = o.id), '[]')))
  - case when p_private then '' else 'pickup_code' end
$$;
create or replace function hub.store_public(s hub.settings) returns jsonb language sql stable as $$
 select to_jsonb(s) - 'receipt_email' - 'id'
$$;
create or replace function hub.effective_permissions(pr hub.profiles) returns text[] language sql immutable as $$
 select case when pr.role = 'superadmin' then hub.all_permissions() || array['team.manage','payments.settings']
  when pr.role = 'customer' or not pr.active then '{}'::text[] else pr.permissions end
$$;
create or replace function hub.profile_json(pr hub.profiles) returns jsonb language sql stable as $$
 select to_jsonb(pr) || jsonb_build_object('permissions', hub.effective_permissions(pr))
$$;
create or replace function hub.denied(p_action text, p_need text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
 perform hub.log(p_action, null, null, null, null, 'Missing permission: ' || p_need, 'denied');
 return jsonb_build_object('error', 'You do not have permission for this action.', 'denied', true);
end $$;
create or replace function hub.valid_region(r text) returns boolean language sql immutable as $$
 select r = any(array['Johor','Kedah','Kelantan','Kuala Lumpur','Labuan','Melaka','Negeri Sembilan','Pahang','Penang',
  'Perak','Perlis','Putrajaya','Sabah','Sarawak','Selangor','Terengganu'])
$$;

create or replace function hub.restock(p_order uuid) returns void language plpgsql set search_path = '' as $$
begin
 if exists(select 1 from hub.orders where id = p_order and not restocked) then
  update hub.books b set stock = b.stock + i.quantity from hub.order_items i
   where i.order_id = p_order and i.book_id = b.id and i.sale_mode = 'sale';
  update hub.orders set restocked = true where id = p_order;
 end if;
end $$;

-- Re-reserve stock for a payment that arrived after its reservation lapsed.
create or replace function hub.rehold(p_order uuid) returns boolean language plpgsql set search_path = '' as $$
declare i hub.order_items;
begin
 for i in select * from hub.order_items where order_id = p_order loop
  if i.sale_mode = 'sale' and (select stock from hub.books where id = i.book_id for update) < i.quantity then return false; end if;
  if i.sale_mode = 'preorder' and hub.campaign_reserved(i.campaign_id) + i.quantity >
     (select capacity from hub.campaigns where id = i.campaign_id) then return false; end if;
 end loop;
 if (select restocked from hub.orders where id = p_order) then
  update hub.books b set stock = b.stock - i2.quantity from hub.order_items i2
   where i2.order_id = p_order and i2.book_id = b.id and i2.sale_mode = 'sale';
  update hub.orders set restocked = false where id = p_order;
 end if;
 return true;
end $$;

-- Preorder items cannot be handed over / shipped before their release date.
create or replace function hub.released(p_order uuid) returns boolean language sql stable set search_path = '' as $$
 select not exists(select 1 from hub.order_items i join hub.campaigns c on c.id = i.campaign_id
  where i.order_id = p_order and c.release_at > clock_timestamp())
$$;

-- Expire unpaid reservations and advance the waiting room.
create or replace function hub.tick() returns void language plpgsql set search_path = '' as $$
declare r record; s hub.settings; slots integer; prev text := current_setting('hub.action', true);
begin
 select * into s from hub.settings where id;
 perform set_config('hub.action', 'order.expired', true);
 for r in select id from hub.orders where status = 'pending_payment' and expires_at <= clock_timestamp() for update skip locked loop
  update hub.orders set status = 'expired' where id = r.id;
  perform hub.restock(r.id);
 end loop;
 perform set_config('hub.action', coalesce(prev, ''), true);
 update hub.queue set state = 'expired' where (state = 'active' and expires_at <= clock_timestamp())
  or (state = 'waiting' and seen_at < clock_timestamp() - interval '2 minutes');
 if s.queue_enabled and s.store_open then
  select s.queue_slots - count(*) into slots from hub.queue where state = 'active';
  update hub.queue set state = 'active', expires_at = clock_timestamp() + make_interval(mins => s.queue_minutes)
   where user_id in (select user_id from hub.queue where state = 'waiting' order by sequence limit greatest(slots, 0));
 end if;
end $$;

-- Validates every line, reserves stock / preorder capacity, inserts items. Returns book total.
create or replace function hub.add_items(p_order uuid, p_items jsonb, s hub.settings, p_pos boolean)
returns numeric language plpgsql set search_path = '' as $$
declare it jsonb; b hub.books; c hub.campaigns; q integer; total numeric := 0; seen uuid[] := '{}'; bid uuid;
begin
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 20 then
  raise exception 'Your bag is empty or has too many lines.'; end if;
 for it in select value from jsonb_array_elements(p_items) loop
  begin bid := (it ->> 'book_id')::uuid; q := (it ->> 'quantity')::integer;
  exception when others then raise exception 'Invalid bag item.'; end;
  if bid is null or bid = any(seen) then raise exception 'Invalid or duplicate book in bag.'; end if;
  seen := seen || bid;
  if q is null or q < 1 or q > s.max_per_order then raise exception 'Choose 1 to % copies per book.', s.max_per_order; end if;
  select * into b from hub.books where id = bid and active for update;
  if b.id is null then raise exception 'A book in your bag is no longer available.'; end if;
  c := null;
  if b.sale_mode = 'sale' then
   if b.stock < q then raise exception 'Only % copies of % are left.', b.stock, b.title; end if;
   update hub.books set stock = stock - q where id = b.id;
  elsif b.sale_mode = 'preorder' and not p_pos then
   select * into c from hub.campaigns where book_id = b.id and active
    and clock_timestamp() between opens_at and closes_at order by opens_at desc limit 1 for update;
   if c.id is null then raise exception 'Preorders for % are not open.', b.title; end if;
   if hub.campaign_reserved(c.id) + q > c.capacity then raise exception 'Not enough preorder copies of % remain.', b.title; end if;
  else
   raise exception '% is not available for purchase here.', b.title;
  end if;
  insert into hub.order_items(order_id, book_id, campaign_id, sale_mode, title, unit_price, quantity)
   values (p_order, b.id, c.id, b.sale_mode, b.title, b.price, q);
  total := total + b.price * q;
 end loop;
 return total;
end $$;

-- Marks an order paid (CHIP callback or approved receipt). Idempotent.
create or replace function hub.mark_paid(p_order uuid, p_how text) returns text language plpgsql set search_path = '' as $$
declare o hub.orders; next_status text;
begin
 select * into o from hub.orders where id = p_order for update;
 if o.status in ('paid','preparing','ready_for_pickup','shipped','completed') then return o.status; end if;
 if o.status in ('pending_payment','payment_review') then
  next_status := case when o.channel = 'pos' then 'completed' else 'paid' end;
 elsif o.status in ('expired','cancelled') then
  next_status := case when hub.rehold(o.id) then case when o.channel = 'pos' then 'completed' else 'paid' end else 'payment_issue' end;
 else
  next_status := 'payment_issue';
 end if;
 update hub.orders set status = next_status, paid_at = clock_timestamp(), expires_at = null, refund_due = (next_status = 'payment_issue'),
  picked_up_at = case when next_status = 'completed' then clock_timestamp() else picked_up_at end,
  picked_up_by = case when next_status = 'completed' then o.created_by else picked_up_by end
  where id = o.id returning * into o;
 update hub.queue set state = 'complete' where user_id = o.customer_id and state = 'active';
 if next_status = 'payment_issue' then
  perform hub.notify('payment.issue', 'cancel', 'Late payment needs refund · ' || hub.ref(o),
   o.customer_name || ' paid RM' || o.total || ' after the reservation lapsed and stock ran out.', o.id);
 else
  perform hub.notify(case when o.channel = 'pos' then 'pos.sale' else 'order.paid' end, 'order',
   case when o.channel = 'pos' then 'POS sale · ' else 'New paid order · ' end || hub.ref(o),
   o.customer_name || ' · RM' || o.total || ' · ' || (select string_agg(i.quantity || '× ' || i.title, ', ') from hub.order_items i where i.order_id = o.id)
   || ' · ' || case o.fulfilment when 'pickup' then 'Pickup' when 'shipping' then 'Post' else 'Counter' end || ' · ' || p_how, o.id);
 end if;
 perform hub.tg(case when o.channel = 'pos' then 'POS' else 'ORDER' end, o.id::text, hub.order_json(o, false) || jsonb_build_object('paid_via', p_how,
  'by', (select display_name from hub.profiles where id = o.created_by), 'event', next_status));
 return next_status;
end $$;

-- Ensures a profile exists for a Google-authenticated user.
create or replace function hub.ensure_profile(uid uuid) returns hub.profiles language plpgsql set search_path = '' as $$
declare u auth.users; me hub.profiles;
begin
 select * into me from hub.profiles where id = uid;
 if me.id is not null then
  update hub.profiles set last_seen_at = now() where id = uid and last_seen_at < now() - interval '5 minutes';
  return me;
 end if;
 select * into u from auth.users where id = uid;
 if u.id is null or not coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google' then
  raise exception 'Please sign in with Google.'; end if;
 perform set_config('hub.action', 'account.created', true);
 insert into hub.profiles(id, display_name, email, avatar_url)
 values (uid, left(coalesce(nullif(u.raw_user_meta_data ->> 'fixihub_display_name', ''), u.raw_user_meta_data ->> 'full_name',
   u.raw_user_meta_data ->> 'name', 'Reader'), 100), coalesce(u.email, ''),
   coalesce(u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture'))
 returning * into me;
 if exists(select 1 from hub.team_invites where email = lower(me.email) and used_at is null) then
  perform set_config('hub.action', 'team.invite_applied', true);
  update hub.profiles p set role = i.role,
   permissions = case when i.role = 'superadmin' then '{}'::text[] else coalesce((select r.permissions from hub.role_presets r where r.role = i.role), '{}') end
   from hub.team_invites i where p.id = uid and i.email = lower(me.email) returning p.* into me;
  update hub.team_invites set used_at = now() where email = lower(me.email);
 end if;
 insert into hub.outbox(kind, source_id, payload) values ('LOGIN', uid::text, jsonb_build_object('id', uid, 'display_name', me.display_name, 'email', me.email, 'role', me.role))
  on conflict do nothing;
 return me;
end $$;

create or replace function hub.catalog() returns jsonb language sql stable set search_path = '' as $$
 select jsonb_build_object(
  'books', coalesce((select jsonb_agg(hub.book_json(b) order by b.sort, b.title) from hub.books b where b.active), '[]'),
  'campaigns', coalesce((select jsonb_agg(hub.campaign_json(c) order by c.opens_at) from hub.campaigns c
     join hub.books b on b.id = c.book_id where c.active and b.active), '[]'),
  'announcements', coalesce((select jsonb_agg(to_jsonb(a) - 'created_by' order by a.starts_at desc) from hub.announcements a
     where a.active and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())), '[]'),
  'store', (select hub.store_public(s) from hub.settings s where id),
  'server_now', extract(epoch from clock_timestamp()) * 1000)
$$;

-- ============================================================ TELEGRAM EVENTS
-- Orders: unpaid/expired, cancellations/refunds, pickup & delivery. Deferred so items are included.
create or replace function hub.tg_orders() returns trigger language plpgsql security definer set search_path = '' as $$
declare o hub.orders; who text; kind text; ev text := new.status;
begin
 select * into o from hub.orders where id = new.id;
 if o.id is null then return null; end if;
 select display_name into who from hub.profiles where id = hub.actor_id();
 if TG_OP = 'INSERT' then
  if new.channel = 'online' then perform hub.tg('PENDING', new.id || ':new', hub.order_json(o, false) || jsonb_build_object('event', 'new')); end if;
  return null;
 end if;
 if new.status is not distinct from old.status then return null; end if;
 if ev = 'expired' then kind := 'PENDING';
 elsif ev in ('cancelled','refund_requested','refunded','payment_issue') then kind := 'CANCEL';
 elsif ev in ('ready_for_pickup','shipped') or (ev = 'completed' and old.status in ('paid','preparing','ready_for_pickup','shipped')) then kind := 'FULFIL';
 else return null; end if;
 perform hub.tg(kind, new.id || ':' || ev, hub.order_json(o, false) || jsonb_build_object('event', ev, 'from', old.status,
  'by', coalesce(who, 'System'), 'reason', new.cancel_reason, 'refund_due', new.refund_due));
 return null;
end $$;
drop trigger if exists tg_orders on hub.orders;
create constraint trigger tg_orders after insert or update on hub.orders deferrable initially deferred for each row execute function hub.tg_orders();

-- QR receipts approved / rejected.
create or replace function hub.tg_payments() returns trigger language plpgsql security definer set search_path = '' as $$
declare o hub.orders;
begin
 if new.provider = 'manual_qr' and old.status = 'pending' and new.status in ('paid','rejected') then
  select * into o from hub.orders where id = new.order_id;
  perform hub.tg('PAYMENT', new.id || ':' || new.status, (to_jsonb(new) - 'raw') || jsonb_build_object('event', new.status, 'ref', hub.ref(o),
   'customer_name', o.customer_name, 'by', (select display_name from hub.profiles where id = new.reviewed_by)));
 end if;
 return null;
end $$;
drop trigger if exists tg_payments on hub.payments;
create trigger tg_payments after update on hub.payments for each row execute function hub.tg_payments();

-- Stock: low (5 or fewer) and sold out.
create or replace function hub.tg_books() returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if new.sale_mode = 'sale' and new.active and new.stock < old.stock and ((new.stock = 0 and old.stock > 0) or (new.stock <= 5 and old.stock > 5)) then
  perform hub.tg('STOCK', new.id || ':' || extract(epoch from clock_timestamp()), jsonb_build_object('book_id', new.id, 'title', new.title,
   'stock', new.stock, 'event', case when new.stock = 0 then 'sold_out' else 'low' end));
 end if;
 return null;
end $$;
drop trigger if exists tg_books on hub.books;
create trigger tg_books after update of stock on hub.books for each row execute function hub.tg_books();

-- Security: team sign-ins, access changes, blocked attempts, errors, store open/close, payment & Telegram settings, deletions.
create or replace function hub.tg_audit() returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if new.outcome in ('denied','error') or new.action like 'team.%' or new.action like 'presets.%' or new.action like 'bootstrap.%'
  or new.action like 'settings.payment%' or new.action like 'settings.telegram%' or new.action like 'telegram.%'
  or new.action in ('book.delete','announcement.delete') or (new.action = 'settings.store' and new.after ? 'store_open')
  or (new.action = 'auth.login' and coalesce(new.actor_role, 'customer') <> 'customer') then
  perform hub.tg('SECURITY', 'audit:' || new.id, to_jsonb(new) - 'user_agent');
 end if;
 return null;
end $$;
drop trigger if exists tg_audit on hub.audit_log;
create trigger tg_audit after insert on hub.audit_log for each row execute function hub.tg_audit();

-- Daily summary for one Malaysian calendar day.
create or replace function hub.summary_day(d date) returns jsonb language sql stable set search_path = '' as $$
 with r as (select (d::timestamp at time zone 'Asia/Kuala_Lumpur') f, ((d + 1)::timestamp at time zone 'Asia/Kuala_Lumpur') t),
 paid as (select o.* from hub.orders o, r where o.paid_at >= r.f and o.paid_at < r.t and o.status <> 'payment_issue')
 select jsonb_build_object(
  'date', d::text,
  'paid_orders', (select count(*) from paid),
  'paid_total', (select coalesce(sum(total), 0) from paid),
  'online_total', (select coalesce(sum(total), 0) from paid where channel = 'online'),
  'pos_total', (select coalesce(sum(total), 0) from paid where channel = 'pos'),
  'chip_total', (select coalesce(sum(total), 0) from paid where payment_method = 'chip'),
  'qr_total', (select coalesce(sum(total), 0) from paid where payment_method = 'manual_qr'),
  'top_books', coalesce((select jsonb_agg(x) from (select i.title, sum(i.quantity) copies from hub.order_items i join paid p on p.id = i.order_id
     group by i.title order by 2 desc limit 5) x), '[]'),
  'new_customers', (select count(*) from hub.profiles p, r where p.created_at >= r.f and p.created_at < r.t),
  'cancelled', (select count(*) from hub.orders o, r where o.status = 'cancelled' and o.updated_at >= r.f and o.updated_at < r.t),
  'refunded', (select count(*) from hub.orders o, r where o.status = 'refunded' and o.updated_at >= r.f and o.updated_at < r.t),
  'expired', (select count(*) from hub.orders o, r where o.status = 'expired' and o.created_at >= r.f and o.created_at < r.t),
  'collected', (select count(*) from hub.orders o, r where o.channel = 'online' and o.picked_up_at >= r.f and o.picked_up_at < r.t),
  'shipped', (select count(*) from hub.orders o, r where o.shipped_at >= r.f and o.shipped_at < r.t),
  'now_receipts', (select count(*) from hub.orders where status = 'payment_review'),
  'now_to_prepare', (select count(*) from hub.orders where status in ('paid','preparing') and channel = 'online'),
  'now_ready', (select count(*) from hub.orders where status = 'ready_for_pickup'),
  'now_refunds', (select count(*) from hub.orders where status in ('refund_requested','payment_issue') or (status = 'cancelled' and refund_due)),
  'low_stock', coalesce((select jsonb_agg(jsonb_build_object('title', title, 'stock', stock) order by stock) from hub.books
     where active and sale_mode = 'sale' and stock <= 5), '[]'))
 from r
$$;

-- ============================================================ 7. PUBLIC API
create or replace function public.hub_api(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 uid uuid := auth.uid(); me hub.profiles; target hub.profiles; s hub.settings; q hub.queue; o hub.orders; p hub.payments;
 b hub.books; c hub.campaigns; a hub.announcements; result jsonb; v_note text; v_path text; v_mime text; newstatus text;
 v_total numeric; fee numeric; v_role text; v_perms text[]; staff_view boolean; v_limit integer; v_offset integer; v_hold timestamptz;
begin
 p_data := coalesce(p_data, '{}'::jsonb);
 perform set_config('hub.action', p_action, true);
 perform set_config('hub.reason', left(coalesce(p_data ->> 'note', p_data ->> 'reason', ''), 500), true);
 if p_action = 'catalog' then return hub.catalog(); end if;
 if uid is null then raise exception 'Sign in with Google first.'; end if;
 me := hub.ensure_profile(uid);
 if not me.active then raise exception 'Your account is inactive. Contact support.'; end if;
 perform set_config('hub.action', p_action, true);
 -- One small lock serialises stock, queue, payment and permission decisions.
 select * into s from hub.settings where id for update;
 perform hub.tick();
 staff_view := hub.can('orders.view');

 -- ---------------------------------------------------------------- session
 if p_action = 'session.start' then
  perform hub.log('auth.login', 'profiles', uid::text, null, null, 'Signed in');
  if me.role = 'customer' and me.created_at < now() - interval '10 minutes' then
   perform hub.tg('RETURNING', uid::text || ':' || to_char(now() at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'), jsonb_build_object(
    'display_name', me.display_name, 'email', me.email, 'member_since', me.created_at,
    'paid_orders', (select count(*) from hub.orders where customer_id = uid and paid_at is not null and status <> 'refunded'),
    'spent', (select coalesce(sum(total), 0) from hub.orders where customer_id = uid and status = any(hub.hold_statuses()) and status <> 'payment_review'),
    'last_order', (select max(created_at) from hub.orders where customer_id = uid),
    'open_orders', (select count(*) from hub.orders where customer_id = uid and status in ('pending_payment','payment_review','paid','preparing','ready_for_pickup'))));
  end if;
  return jsonb_build_object('ok', true);

 elsif p_action = 'snapshot' then
  result := hub.catalog() || jsonb_build_object('profile', hub.profile_json(me),
   'orders', coalesce((select jsonb_agg(hub.order_json(x, x.customer_id = uid) order by x.created_at desc) from
     (select * from hub.orders x where x.customer_id = uid or (staff_view) order by created_at desc limit 1500) x), '[]'),
   'unread', case when hub.can('notifications.receive') then (select count(*) from hub.notifications where created_at > me.notif_read_at) else 0 end);
  if hub.can('books.manage') or hub.can('stock.adjust') or hub.can('pos.sell') then
   result := result || jsonb_build_object('books', coalesce((select jsonb_agg(hub.book_json(x) order by x.sort, x.title) from hub.books x), '[]')); end if;
  if hub.can('campaigns.manage') then
   result := result || jsonb_build_object('campaigns', coalesce((select jsonb_agg(hub.campaign_json(x) order by x.opens_at desc) from hub.campaigns x), '[]')); end if;
  if hub.can('announcements.manage') then
   result := result || jsonb_build_object('all_announcements', coalesce((select jsonb_agg(to_jsonb(x) order by x.starts_at desc) from hub.announcements x), '[]')); end if;
  if hub.can('store.manage') or hub.is_superadmin() then
   result := result || jsonb_build_object('settings', to_jsonb(s)); end if;
  return result;

 elsif p_action = 'profile.update' then
  if p_data ? 'display_name' then
   if length(trim(coalesce(p_data ->> 'display_name', ''))) not between 1 and 100 then raise exception 'Enter a name of 1–100 characters.'; end if;
   update hub.profiles set display_name = trim(p_data ->> 'display_name') where id = uid;
  end if;
  if p_data ? 'delivery' then
   if p_data -> 'delivery' <> 'null'::jsonb and (jsonb_typeof(p_data -> 'delivery') <> 'object' or length((p_data -> 'delivery')::text) > 2500) then
    raise exception 'Invalid address.'; end if;
   update hub.profiles set delivery = nullif(p_data -> 'delivery', 'null'::jsonb) where id = uid;
  end if;

 -- ---------------------------------------------------------------- queue
 elsif p_action in ('queue.read','queue.join','queue.leave') then
  select * into q from hub.queue where user_id = uid;
  if p_action = 'queue.join' then
   if not s.store_open or not s.queue_enabled then raise exception 'The waiting room is not open.'; end if;
   if q.user_id is null or q.state in ('expired','complete') then
    delete from hub.queue where user_id = uid;
    insert into hub.queue(user_id, state) values (uid, 'waiting');
   end if;
  elsif p_action = 'queue.leave' then
   update hub.queue set state = 'complete' where user_id = uid and state = 'waiting';
  end if;
  update hub.queue set seen_at = clock_timestamp() where user_id = uid;
  perform hub.tick();
  select * into q from hub.queue where user_id = uid;
  return jsonb_build_object('enabled', s.queue_enabled,
   'ticket', case when q.user_id is null then null else jsonb_build_object('id', q.user_id, 'joined', extract(epoch from q.joined_at) * 1000,
     'state', q.state, 'expires', extract(epoch from q.expires_at) * 1000) end,
   'ahead', case when q.state = 'waiting' then (select count(*) from hub.queue where state = 'waiting' and sequence < q.sequence) else 0 end,
   'server_now', extract(epoch from clock_timestamp()) * 1000);

 -- ---------------------------------------------------------------- online order
 elsif p_action = 'order.create' then
  if nullif(p_data ->> 'request_id', '') is null then raise exception 'Refresh the page and try again.'; end if;
  select * into o from hub.orders where created_by = uid and request_id = (p_data ->> 'request_id')::uuid;
  if o.id is not null then return hub.order_json(o); end if;
  if not s.store_open then raise exception 'The store is closed right now.'; end if;
  if not s.chip_enabled and not s.manual_qr_enabled then raise exception 'Payments are not available yet. Please check back shortly.'; end if;
  v_hold := clock_timestamp() + make_interval(mins => s.hold_minutes);
  if s.queue_enabled then
   select * into q from hub.queue where user_id = uid and state = 'active' and expires_at > clock_timestamp();
   if q.user_id is null then raise exception 'Join the waiting room for a checkout turn.'; end if;
  end if;
  if exists(select 1 from hub.orders where customer_id = uid and status = 'pending_payment' and expires_at > clock_timestamp()) then
   raise exception 'You already have an unpaid order. Pay or cancel it first.'; end if;
  if coalesce(p_data ->> 'email', '') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(p_data ->> 'email') > 200
   or coalesce(p_data ->> 'phone', '') !~ '^\+[0-9]{9,15}$' then raise exception 'Check your email and phone number.'; end if;
  if p_data ->> 'fulfilment' = 'pickup' then
   if not s.pickup_enabled then raise exception 'Pickup in store is not available.'; end if;
   fee := 0;
  elsif p_data ->> 'fulfilment' = 'shipping' then
   if not s.shipping_enabled then raise exception 'Delivery by post is not available.'; end if;
   if (p_data ->> 'country') is distinct from 'MY' or not hub.valid_region(p_data ->> 'region') then raise exception 'Choose a Malaysian delivery state.'; end if;
   if length(trim(coalesce(p_data ->> 'address', ''))) < 12 or length(p_data ->> 'address') > 1000 then raise exception 'Enter your full delivery address.'; end if;
   fee := case when p_data ->> 'region' in ('Sabah','Sarawak','Labuan') then s.postage_east else s.postage_west end;
  else raise exception 'Choose pickup or delivery.'; end if;
  insert into hub.orders(channel, customer_id, created_by, request_id, customer_name, email, phone, fulfilment, address, country, region,
   shipping_total, expires_at)
  values ('online', uid, uid, (p_data ->> 'request_id')::uuid, left(coalesce(nullif(trim(p_data ->> 'name'), ''), me.display_name), 100),
   p_data ->> 'email', p_data ->> 'phone', p_data ->> 'fulfilment',
   case when p_data ->> 'fulfilment' = 'shipping' then trim(p_data ->> 'address') else '' end, 'MY',
   case when p_data ->> 'fulfilment' = 'shipping' then p_data ->> 'region' else '' end, fee, v_hold)
  returning * into o;
  v_total := hub.add_items(o.id, p_data -> 'items', s, false);
  if v_total + fee <= 0 then raise exception 'Order total must be above RM0.'; end if;
  update hub.orders set book_total = v_total where id = o.id returning * into o;
  return hub.order_json(o);

 -- ---------------------------------------------------------------- POS
 elsif p_action = 'pos.create' then
  if not hub.can('pos.sell') then return hub.denied(p_action, 'pos.sell'); end if;
  select * into o from hub.orders where created_by = uid and request_id = (p_data ->> 'request_id')::uuid;
  if o.id is not null then return hub.order_json(o); end if;
  if not s.chip_enabled then raise exception 'CHIP is switched off. Ask a superadmin to enable it.'; end if;
  if coalesce(p_data ->> 'email', '') <> '' and p_data ->> 'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'Check the buyer email.'; end if;
  insert into hub.orders(channel, customer_id, created_by, request_id, customer_name, email, phone, fulfilment, expires_at)
  values ('pos', null, uid, (p_data ->> 'request_id')::uuid, left(coalesce(nullif(trim(p_data ->> 'name'), ''), 'Walk-in customer'), 100),
   coalesce(p_data ->> 'email', ''), left(coalesce(p_data ->> 'phone', ''), 20), 'counter',
   clock_timestamp() + make_interval(mins => s.pos_hold_minutes))
  returning * into o;
  v_total := hub.add_items(o.id, p_data -> 'items', s, true);
  if v_total <= 0 then raise exception 'Sale total must be above RM0.'; end if;
  update hub.orders set book_total = v_total where id = o.id returning * into o;
  return hub.order_json(o);

 elsif p_action = 'pos.cancel' then
  select * into o from hub.orders where id = (p_data ->> 'id')::uuid and channel = 'pos' for update;
  if o.id is null or not (o.created_by = uid or hub.can('orders.cancel')) then return hub.denied(p_action, 'pos.sell'); end if;
  if o.status <> 'pending_payment' then raise exception 'Only an unpaid sale can be cancelled.'; end if;
  update hub.orders set status = 'cancelled', cancel_reason = 'POS sale abandoned' where id = o.id;
  perform hub.restock(o.id);

 elsif p_action = 'order.get' then
  select * into o from hub.orders where id = (p_data ->> 'id')::uuid;
  if o.id is null or not (o.customer_id = uid or staff_view or (o.channel = 'pos' and o.created_by = uid)) then raise exception 'Order unavailable.'; end if;
  return hub.order_json(o);

 -- ---------------------------------------------------------------- pickup
 elsif p_action in ('pickup.lookup','pickup.release') then
  if not hub.can('pickup.release') then return hub.denied(p_action, 'pickup.release'); end if;
  select * into o from hub.orders where pickup_code = upper(regexp_replace(coalesce(p_data ->> 'code', ''), '^FIXIHUB:', '', 'i')) for update;
  if o.id is null then
   perform hub.log(p_action, 'orders', null, null, null, 'Unknown pickup code', 'error');
   return jsonb_build_object('error', 'No order matches this pickup code.');
  end if;
  if p_action = 'pickup.lookup' then
   perform hub.log('pickup.scan', 'orders', o.id::text, null, null, hub.ref(o));
   return jsonb_build_object('order', hub.order_json(o, false), 'released', hub.released(o.id),
    'can_release', o.fulfilment = 'pickup' and o.status in ('paid','preparing','ready_for_pickup') and hub.released(o.id));
  end if;
  if o.fulfilment <> 'pickup' then raise exception 'This order is not for store pickup.'; end if;
  if o.status = 'completed' then raise exception 'Already collected on %.', to_char(o.picked_up_at at time zone 'Asia/Kuala_Lumpur', 'DD Mon YYYY HH24:MI'); end if;
  if o.status not in ('paid','preparing','ready_for_pickup') then raise exception 'This order is not paid or cannot be collected (status: %).', o.status; end if;
  if not hub.released(o.id) then raise exception 'This preorder is not released yet.'; end if;
  perform set_config('hub.action', 'pickup.released', true);
  update hub.orders set status = 'completed', picked_up_at = clock_timestamp(), picked_up_by = uid where id = o.id returning * into o;
  return jsonb_build_object('order', hub.order_json(o, false));

 -- ---------------------------------------------------------------- manual QR backup
 elsif p_action = 'upload.reserve' then
  if not s.manual_qr_enabled then raise exception 'Manual QR payment is switched off.'; end if;
  select * into o from hub.orders where id = (p_data ->> 'order_id')::uuid and customer_id = uid;
  if o.id is null or o.status not in ('pending_payment','expired') or o.created_at < clock_timestamp() - interval '7 days' then
   raise exception 'Receipt upload is not available for this order. Contact support.'; end if;
  if (select count(*) from hub.uploads where order_id = o.id and created_at > clock_timestamp() - interval '10 minutes') >= 5 then
   raise exception 'Too many upload attempts. Please wait a few minutes.'; end if;
  v_mime := p_data ->> 'mime';
  if v_mime is null or v_mime not in ('image/jpeg','image/png','application/pdf') then raise exception 'Use JPG, PNG or PDF.'; end if;
  v_path := uid::text || '/' || o.id::text || '/' || gen_random_uuid()::text ||
   case v_mime when 'application/pdf' then '.pdf' when 'image/png' then '.png' else '.jpg' end;
  insert into hub.uploads(path, order_id, customer_id, mime) values (v_path, o.id, uid, v_mime);
  return jsonb_build_object('path', v_path);

 elsif p_action = 'payment.review' then
  if not hub.can('payments.review') then return hub.denied(p_action, 'payments.review'); end if;
  select * into p from hub.payments where id = (p_data ->> 'id')::uuid and provider = 'manual_qr' for update;
  select * into o from hub.orders where id = p.order_id;
  if p.id is null or p.status <> 'pending' then raise exception 'This receipt has already been handled.'; end if;
  if o.customer_id = uid then return hub.denied(p_action, 'not own payment'); end if;
  v_note := trim(coalesce(p_data ->> 'note', ''));
  if length(v_note) < 3 or length(v_note) > 500 then raise exception 'Record what you checked in the bank (3–500 characters).'; end if;
  if coalesce((p_data ->> 'approve')::boolean, false) then
   update hub.payments set status = 'paid', note = v_note, reviewed_by = uid, reviewed_at = clock_timestamp(), paid_at = clock_timestamp() where id = p.id;
   update hub.orders set payment_method = 'manual_qr' where id = o.id;
   perform hub.mark_paid(o.id, 'DuitNow QR (verified by ' || me.display_name || ')');
  else
   update hub.payments set status = 'rejected', note = v_note, reviewed_by = uid, reviewed_at = clock_timestamp() where id = p.id;
   update hub.orders set status = 'pending_payment', expires_at = clock_timestamp() + interval '24 hours' where id = o.id and status = 'payment_review';
   if o.restocked then perform hub.rehold(o.id); end if;
  end if;

 -- ---------------------------------------------------------------- order lifecycle
 elsif p_action = 'order.transition' then
  select * into o from hub.orders where id = (p_data ->> 'id')::uuid for update;
  if o.id is null or not (o.customer_id = uid or staff_view) then raise exception 'Order unavailable.'; end if;
  v_note := trim(coalesce(p_data ->> 'note', ''));
  if length(v_note) < 3 or length(v_note) > 500 then raise exception 'Give a short reason or reference (3–500 characters).'; end if;
  perform set_config('hub.action', 'order.' || coalesce(p_data ->> 'action', ''), true);
  case p_data ->> 'action'
   when 'cancel' then
    if o.customer_id = uid and o.status = 'pending_payment' then
     update hub.orders set status = 'cancelled', cancel_reason = v_note where id = o.id;
     perform hub.restock(o.id);
     perform hub.notify('order.cancelled', null, 'Unpaid order cancelled · ' || hub.ref(o), o.customer_name || ' cancelled before paying.', o.id);
    elsif hub.can('orders.cancel') and o.status in ('pending_payment','payment_review','paid','preparing','ready_for_pickup') then
     update hub.orders set status = 'cancelled', cancel_reason = v_note, refund_due = o.status <> 'pending_payment' where id = o.id;
     perform hub.restock(o.id);
     perform hub.notify('order.cancelled', case when o.status = 'pending_payment' then null else 'cancel' end,
      'Order cancelled · ' || hub.ref(o), me.display_name || ': ' || v_note ||
      case when o.status <> 'pending_payment' then ' · Refund RM' || o.total || ' due' else '' end, o.id);
    elsif o.status = 'pending_payment' or hub.can('orders.cancel') then raise exception 'This order can no longer be cancelled.';
    else return hub.denied('order.cancel', 'orders.cancel'); end if;
   when 'request_refund' then
    if o.customer_id <> uid or o.status not in ('paid','preparing','ready_for_pickup') then raise exception 'Only a paid order that has not been collected or shipped can request a refund.'; end if;
    update hub.orders set status = 'refund_requested', cancel_reason = v_note where id = o.id;
    perform hub.notify('refund.requested', 'cancel', 'Refund requested · ' || hub.ref(o), o.customer_name || ': ' || v_note, o.id);
   when 'prepare' then
    if not hub.can('orders.fulfil') then return hub.denied('order.prepare', 'orders.fulfil'); end if;
    if o.status <> 'paid' then raise exception 'Only paid orders can be prepared.'; end if;
    update hub.orders set status = 'preparing' where id = o.id;
   when 'ready' then
    if not hub.can('orders.fulfil') then return hub.denied('order.ready', 'orders.fulfil'); end if;
    if o.fulfilment <> 'pickup' or o.status not in ('paid','preparing') then raise exception 'Only paid pickup orders can be marked ready.'; end if;
    if not hub.released(o.id) then raise exception 'This preorder is not released yet.'; end if;
    update hub.orders set status = 'ready_for_pickup' where id = o.id;
   when 'ship' then
    if not hub.can('orders.fulfil') then return hub.denied('order.ship', 'orders.fulfil'); end if;
    if o.fulfilment <> 'shipping' or o.status not in ('paid','preparing') then raise exception 'Only paid delivery orders can be shipped.'; end if;
    if not hub.released(o.id) then raise exception 'This preorder is not released yet.'; end if;
    if length(trim(coalesce(p_data ->> 'tracking', ''))) not between 3 and 120 then raise exception 'Enter the tracking number.'; end if;
    update hub.orders set status = 'shipped', tracking_number = trim(p_data ->> 'tracking'), shipped_at = clock_timestamp() where id = o.id;
   when 'complete' then
    if not hub.can('orders.fulfil') then return hub.denied('order.complete', 'orders.fulfil'); end if;
    if o.status <> 'shipped' then raise exception 'Only shipped orders can be marked delivered.'; end if;
    update hub.orders set status = 'completed' where id = o.id;
   when 'refund' then
    if not hub.can('refunds.issue') then return hub.denied('order.refund', 'refunds.issue'); end if;
    if not (o.status in ('refund_requested','payment_issue') or (o.status = 'cancelled' and o.refund_due)) then
     raise exception 'Nothing to refund on this order.'; end if;
    update hub.orders set status = 'refunded', refund_due = false where id = o.id;
    update hub.payments set status = 'refunded' where order_id = o.id and status = 'paid';
    if o.status = 'refund_requested' then perform hub.restock(o.id); end if;
   else raise exception 'Unknown order action.';
  end case;

 -- ---------------------------------------------------------------- catalogue
 elsif p_action = 'book.save' then
  if not hub.can('books.manage') then return hub.denied(p_action, 'books.manage'); end if;
  if length(trim(coalesce(p_data ->> 'title', ''))) = 0 then raise exception 'Title is required.'; end if;
  if coalesce((p_data ->> 'price')::numeric, -1) < 0 then raise exception 'Enter a valid price.'; end if;
  if p_data ->> 'id' is null then
   insert into hub.books(slug, title, author, category, description, price, sale_mode, cover_image, back_cover_image, color,
    page_count, publication_date, source_url, sort, active)
   values (p_data ->> 'slug', trim(p_data ->> 'title'), coalesce(p_data ->> 'author', ''), coalesce(p_data ->> 'category', ''),
    coalesce(p_data ->> 'description', ''), (p_data ->> 'price')::numeric, coalesce(p_data ->> 'sale_mode', 'catalog_only'),
    nullif(p_data ->> 'cover_image', ''), nullif(p_data ->> 'back_cover_image', ''), coalesce(nullif(p_data ->> 'color', ''), '#19b467'),
    nullif(p_data ->> 'page_count', '')::integer, nullif(p_data ->> 'publication_date', '')::date, nullif(p_data ->> 'source_url', ''),
    coalesce(nullif(p_data ->> 'sort', '')::integer, 100), coalesce((p_data ->> 'active')::boolean, false))
   returning * into b;
  else
   update hub.books set slug = p_data ->> 'slug', title = trim(p_data ->> 'title'), author = coalesce(p_data ->> 'author', ''),
    category = coalesce(p_data ->> 'category', ''), description = coalesce(p_data ->> 'description', ''), price = (p_data ->> 'price')::numeric,
    sale_mode = coalesce(p_data ->> 'sale_mode', sale_mode), cover_image = nullif(p_data ->> 'cover_image', ''),
    back_cover_image = nullif(p_data ->> 'back_cover_image', ''), color = coalesce(nullif(p_data ->> 'color', ''), color),
    page_count = nullif(p_data ->> 'page_count', '')::integer, publication_date = nullif(p_data ->> 'publication_date', '')::date,
    source_url = nullif(p_data ->> 'source_url', ''), sort = coalesce(nullif(p_data ->> 'sort', '')::integer, sort),
    active = coalesce((p_data ->> 'active')::boolean, active)
   where id = (p_data ->> 'id')::uuid returning * into b;
   if b.id is null then raise exception 'Book not found.'; end if;
  end if;
  return hub.book_json(b);

 elsif p_action = 'book.delete' then
  if not hub.is_superadmin() then return hub.denied(p_action, 'superadmin'); end if;
  if exists(select 1 from hub.order_items where book_id = (p_data ->> 'id')::uuid) then raise exception 'This book has orders. Hide it instead of deleting.'; end if;
  delete from hub.campaigns where book_id = (p_data ->> 'id')::uuid;
  delete from hub.books where id = (p_data ->> 'id')::uuid;

 elsif p_action = 'stock.adjust' then
  if not hub.can('stock.adjust') then return hub.denied(p_action, 'stock.adjust'); end if;
  if coalesce((p_data ->> 'delta')::integer, 0) = 0 or abs((p_data ->> 'delta')::integer) > 100000 then raise exception 'Enter how many copies to add or remove.'; end if;
  if length(trim(coalesce(p_data ->> 'reason', ''))) < 3 then raise exception 'Give a reason for the stock change.'; end if;
  update hub.books set stock = stock + (p_data ->> 'delta')::integer where id = (p_data ->> 'book_id')::uuid returning * into b;
  if b.id is null then raise exception 'Book not found.'; end if;
  return hub.book_json(b);

 elsif p_action = 'campaign.save' then
  if not hub.can('campaigns.manage') then return hub.denied(p_action, 'campaigns.manage'); end if;
  if coalesce((p_data ->> 'active')::boolean, false) and not s.chip_enabled and not s.manual_qr_enabled then
   raise exception 'Turn on a payment method before launching.'; end if;
  if p_data ->> 'id' is null then
   insert into hub.campaigns(book_id, title, opens_at, closes_at, release_at, capacity, active, featured)
   values ((p_data ->> 'book_id')::uuid, trim(p_data ->> 'title'), (p_data ->> 'opens_at')::timestamptz, (p_data ->> 'closes_at')::timestamptz,
    (p_data ->> 'release_at')::timestamptz, (p_data ->> 'capacity')::integer, coalesce((p_data ->> 'active')::boolean, false),
    coalesce((p_data ->> 'featured')::boolean, false)) returning * into c;
  else
   if (p_data ->> 'capacity')::integer < hub.campaign_reserved((p_data ->> 'id')::uuid) then raise exception 'Capacity cannot be below copies already reserved.'; end if;
   update hub.campaigns set title = trim(p_data ->> 'title'), opens_at = (p_data ->> 'opens_at')::timestamptz,
    closes_at = (p_data ->> 'closes_at')::timestamptz, release_at = (p_data ->> 'release_at')::timestamptz,
    capacity = (p_data ->> 'capacity')::integer, active = coalesce((p_data ->> 'active')::boolean, false),
    featured = coalesce((p_data ->> 'featured')::boolean, false)
   where id = (p_data ->> 'id')::uuid returning * into c;
   if c.id is null then raise exception 'Campaign not found.'; end if;
  end if;
  if c.active then update hub.books set sale_mode = 'preorder', active = true where id = c.book_id and sale_mode <> 'preorder'; end if;
  if c.featured then update hub.campaigns set featured = false where id <> c.id and featured; end if;
  return hub.campaign_json(c);

 elsif p_action = 'announcement.save' then
  if not hub.can('announcements.manage') then return hub.denied(p_action, 'announcements.manage'); end if;
  if p_data ->> 'id' is null then
   insert into hub.announcements(title, body, kind, tone, link_url, link_label, starts_at, ends_at, active, created_by)
   values (trim(p_data ->> 'title'), coalesce(p_data ->> 'body', ''), coalesce(p_data ->> 'kind', 'banner'), coalesce(p_data ->> 'tone', 'info'),
    nullif(p_data ->> 'link_url', ''), nullif(p_data ->> 'link_label', ''), coalesce(nullif(p_data ->> 'starts_at', '')::timestamptz, now()),
    nullif(p_data ->> 'ends_at', '')::timestamptz, coalesce((p_data ->> 'active')::boolean, true), uid) returning * into a;
  else
   update hub.announcements set title = trim(p_data ->> 'title'), body = coalesce(p_data ->> 'body', ''), kind = coalesce(p_data ->> 'kind', kind),
    tone = coalesce(p_data ->> 'tone', tone), link_url = nullif(p_data ->> 'link_url', ''), link_label = nullif(p_data ->> 'link_label', ''),
    starts_at = coalesce(nullif(p_data ->> 'starts_at', '')::timestamptz, starts_at), ends_at = nullif(p_data ->> 'ends_at', '')::timestamptz,
    active = coalesce((p_data ->> 'active')::boolean, active)
   where id = (p_data ->> 'id')::uuid returning * into a;
   if a.id is null then raise exception 'Announcement not found.'; end if;
  end if;
  return to_jsonb(a);

 elsif p_action = 'announcement.delete' then
  if not hub.can('announcements.manage') then return hub.denied(p_action, 'announcements.manage'); end if;
  delete from hub.announcements where id = (p_data ->> 'id')::uuid;

 -- ---------------------------------------------------------------- settings
 elsif p_action = 'settings.store' then
  if not hub.can('store.manage') then return hub.denied(p_action, 'store.manage'); end if;
  if coalesce((p_data ->> 'store_open')::boolean, false) and not s.chip_enabled and not s.manual_qr_enabled then
   raise exception 'Turn on a payment method (superadmin) before opening the store.'; end if;
  if coalesce((p_data ->> 'pickup_enabled')::boolean, false) and length(trim(coalesce(p_data ->> 'pickup_address', ''))) < 10 then
   raise exception 'Enter the pickup address before enabling pickup.'; end if;
  update hub.settings set store_open = coalesce((p_data ->> 'store_open')::boolean, store_open),
   store_name = coalesce(nullif(trim(p_data ->> 'store_name'), ''), store_name), support_contact = coalesce(p_data ->> 'support_contact', support_contact),
   receipt_email = coalesce(p_data ->> 'receipt_email', receipt_email),
   shipping_enabled = coalesce((p_data ->> 'shipping_enabled')::boolean, shipping_enabled),
   postage_west = coalesce((p_data ->> 'postage_west')::numeric, postage_west), postage_east = coalesce((p_data ->> 'postage_east')::numeric, postage_east),
   pickup_enabled = coalesce((p_data ->> 'pickup_enabled')::boolean, pickup_enabled), pickup_name = coalesce(p_data ->> 'pickup_name', pickup_name),
   pickup_address = coalesce(p_data ->> 'pickup_address', pickup_address), pickup_hours = coalesce(p_data ->> 'pickup_hours', pickup_hours),
   pickup_instructions = coalesce(p_data ->> 'pickup_instructions', pickup_instructions),
   hold_minutes = coalesce((p_data ->> 'hold_minutes')::integer, hold_minutes), pos_hold_minutes = coalesce((p_data ->> 'pos_hold_minutes')::integer, pos_hold_minutes),
   queue_enabled = coalesce((p_data ->> 'queue_enabled')::boolean, queue_enabled), queue_slots = coalesce((p_data ->> 'queue_slots')::integer, queue_slots),
   queue_minutes = coalesce((p_data ->> 'queue_minutes')::integer, queue_minutes), max_per_order = coalesce((p_data ->> 'max_per_order')::integer, max_per_order)
  where id;
  select * into s from hub.settings where id;
  return to_jsonb(s);

 elsif p_action = 'settings.payment' then
  if not hub.is_superadmin() then return hub.denied(p_action, 'superadmin'); end if;
  if coalesce((p_data ->> 'manual_qr_enabled')::boolean, false) and (coalesce(nullif(p_data ->> 'qr_path', ''), nullif(s.qr_url, '')) is null
   or length(trim(coalesce(p_data ->> 'payee', ''))) = 0) then raise exception 'Upload the DuitNow QR and payee name before enabling the QR backup.'; end if;
  if coalesce(p_data ->> 'account_number', '') !~ '^[0-9 -]{0,40}$' then raise exception 'Account number may only contain digits, spaces and dashes.'; end if;
  v_path := nullif(p_data ->> 'qr_path', '');
  if v_path is not null and not exists(select 1 from storage.objects where bucket_id = 'hub-public' and name = v_path) then raise exception 'Upload the QR image first.'; end if;
  update hub.settings set chip_enabled = coalesce((p_data ->> 'chip_enabled')::boolean, chip_enabled),
   manual_qr_enabled = coalesce((p_data ->> 'manual_qr_enabled')::boolean, manual_qr_enabled),
   payee = coalesce(trim(p_data ->> 'payee'), payee), bank_name = coalesce(trim(p_data ->> 'bank_name'), bank_name),
   account_number = coalesce(trim(p_data ->> 'account_number'), account_number),
   payment_instructions = coalesce(p_data ->> 'payment_instructions', payment_instructions),
   qr_url = case when v_path is not null then '/storage/v1/object/public/hub-public/' || v_path else qr_url end
  where id;
  select * into s from hub.settings where id;
  return to_jsonb(s);

 elsif p_action = 'settings.telegram' then
  if not hub.is_superadmin() then return hub.denied(p_action, 'superadmin'); end if;
  select coalesce(array_agg(distinct x), '{}') into v_perms from jsonb_array_elements_text(coalesce(p_data -> 'off', '[]')) x;
  if not v_perms <@ hub.telegram_kinds() then raise exception 'Unknown Telegram topic.'; end if;
  update hub.settings set telegram_off = v_perms,
   telegram_chat_id = case when p_data ? 'chat_id' then coalesce(nullif(trim(p_data ->> 'chat_id'), ''), '') else telegram_chat_id end where id;
  if p_data ? 'chat_id' and nullif(trim(p_data ->> 'chat_id'), '') is not null and trim(p_data ->> 'chat_id') !~ '^-?[0-9]{5,20}$' then raise exception 'Telegram chat ID must be a number like -1001234567890.'; end if;
  select * into s from hub.settings where id;
  return to_jsonb(s);

 -- ---------------------------------------------------------------- team & permissions (superadmin)
 elsif p_action = 'team.list' then
  if not hub.is_superadmin() then return hub.denied(p_action, 'superadmin'); end if;
  return jsonb_build_object('presets', (select jsonb_object_agg(role, permissions) from hub.role_presets),
   'all_permissions', to_jsonb(hub.all_permissions()),
   'people', coalesce((select jsonb_agg(hub.profile_json(x) order by (x.role = 'customer'), x.display_name) from
     (select * from hub.profiles x where x.role <> 'customer' or coalesce(p_data ->> 'search', '') <> ''
       and (x.email ilike '%' || (p_data ->> 'search') || '%' or x.display_name ilike '%' || (p_data ->> 'search') || '%') limit 200) x), '[]'));

 elsif p_action = 'team.update' then
  if not hub.is_superadmin() then return hub.denied(p_action, 'superadmin'); end if;
  select * into target from hub.profiles where id = (p_data ->> 'id')::uuid for update;
  v_role := p_data ->> 'role';
  if target.id is null or v_role is null or v_role not in ('customer','cashier','staff','admin','superadmin') then raise exception 'Choose a valid person and role.'; end if;
  if target.id = uid then raise exception 'You cannot change your own access. Ask another superadmin.'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_perms from jsonb_array_elements_text(coalesce(p_data -> 'permissions', '[]')) x;
  if not v_perms <@ hub.all_permissions() then raise exception 'Unknown permission.'; end if;
  if v_role in ('customer','superadmin') then v_perms := '{}'; end if;
  if target.role = 'superadmin' and (v_role <> 'superadmin' or not coalesce((p_data ->> 'active')::boolean, false))
   and (select count(*) from hub.profiles where role = 'superadmin' and active) <= 1 then raise exception 'Keep at least one active superadmin.'; end if;
  update hub.profiles set role = v_role, permissions = v_perms, active = coalesce((p_data ->> 'active')::boolean, false) where id = target.id
   returning * into target;
  return hub.profile_json(target);

 elsif p_action = 'presets.update' then
  if not hub.is_superadmin() then return hub.denied(p_action, 'superadmin'); end if;
  select coalesce(array_agg(distinct x), '{}') into v_perms from jsonb_array_elements_text(coalesce(p_data -> 'permissions', '[]')) x;
  if not v_perms <@ hub.all_permissions() then raise exception 'Unknown permission.'; end if;
  update hub.role_presets set permissions = v_perms where role = p_data ->> 'role';
  if not found then raise exception 'Unknown preset.'; end if;

 -- ---------------------------------------------------------------- logs & notifications
 elsif p_action = 'logs.list' then
  if not hub.can('logs.view') then return hub.denied(p_action, 'logs.view'); end if;
  v_limit := least(greatest(coalesce((p_data ->> 'limit')::integer, 100), 1), 500);
  v_offset := greatest(coalesce((p_data ->> 'offset')::integer, 0), 0);
  return coalesce((select jsonb_agg(to_jsonb(l) order by l.id desc) from (select * from hub.audit_log l where
    (coalesce(p_data ->> 'actor', '') = '' or l.actor_id::text = p_data ->> 'actor')
    and (coalesce(p_data ->> 'action', '') = '' or l.action ilike '%' || (p_data ->> 'action') || '%')
    and (coalesce(p_data ->> 'entity_id', '') = '' or l.entity_id = p_data ->> 'entity_id')
    and (coalesce(p_data ->> 'outcome', '') = '' or l.outcome = p_data ->> 'outcome')
    and (nullif(p_data ->> 'from', '') is null or l.at >= (p_data ->> 'from')::timestamptz)
    and (nullif(p_data ->> 'to', '') is null or l.at < (p_data ->> 'to')::timestamptz)
    and (l.action not like 'team.%' and l.action not like 'presets.%' and l.action not like 'settings.payment%' or hub.is_superadmin())
    order by l.id desc limit v_limit offset v_offset) l), '[]');

 elsif p_action = 'notifications.list' then
  if not hub.can('notifications.receive') then return jsonb_build_object('items', '[]'::jsonb, 'unread', 0); end if;
  return jsonb_build_object('items', coalesce((select jsonb_agg(to_jsonb(n) order by n.id desc) from
     (select * from hub.notifications order by id desc limit 50) n), '[]'),
   'unread', (select count(*) from hub.notifications where created_at > me.notif_read_at), 'read_at', me.notif_read_at);

 elsif p_action = 'notifications.read' then
  update hub.profiles set notif_read_at = clock_timestamp() where id = uid;

 else raise exception 'Unknown operation.';
 end if;
 return jsonb_build_object('ok', true);
end $$;
revoke all on function public.hub_api(text, jsonb) from public;
grant execute on function public.hub_api(text, jsonb) to anon, authenticated;

-- ======================================================= SERVER-ONLY API
-- Called by the Next.js server with the service-role key, after it has
-- verified the user's session (p_actor) or CHIP's signature.
create or replace function public.hub_server(p_action text, p_actor uuid, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s hub.settings; o hub.orders; p hub.payments; u hub.uploads; j hub.outbox; v_status text; v_cents bigint;
begin
 p_data := coalesce(p_data, '{}'::jsonb);
 perform set_config('hub.actor', coalesce(p_actor::text, ''), true);
 perform set_config('hub.action', p_action, true);
 select * into s from hub.settings where id for update;
 perform hub.tick();
 perform set_config('hub.action', p_action, true);

 if p_action = 'tick' then return jsonb_build_object('ok', true);

 elsif p_action = 'chip.prepare' then
  if not s.chip_enabled then raise exception 'Online payment is switched off.'; end if;
  select * into o from hub.orders where id = (p_data ->> 'order_id')::uuid for update;
  if o.id is null or not (o.customer_id = p_actor or (o.channel = 'pos' and hub.can_user(p_actor, 'pos.sell'))) then raise exception 'Order unavailable.'; end if;
  if o.status <> 'pending_payment' or o.expires_at <= clock_timestamp() then raise exception 'This order can no longer be paid. Start a new order.'; end if;
  select * into p from hub.payments where order_id = o.id and provider = 'chip' and status = 'pending' order by created_at desc limit 1;
  return hub.order_json(o, false) || jsonb_build_object('receipt_email', s.receipt_email, 'store_name', s.store_name,
   'existing', case when p.id is null then null else jsonb_build_object('purchase_id', p.chip_purchase_id, 'checkout_url', p.checkout_url) end);

 elsif p_action = 'chip.attach' then
  select * into o from hub.orders where id = (p_data ->> 'order_id')::uuid;
  insert into hub.payments(order_id, provider, amount, chip_purchase_id, checkout_url, is_test)
   values (o.id, 'chip', o.total, p_data ->> 'purchase_id', p_data ->> 'checkout_url', (p_data ->> 'is_test')::boolean)
   on conflict (chip_purchase_id) do nothing;
  update hub.orders set payment_method = 'chip' where id = o.id;
  return jsonb_build_object('ok', true);

 elsif p_action = 'chip.sync' then
  -- Called only after the server re-fetched the purchase from CHIP itself.
  select * into p from hub.payments where chip_purchase_id = p_data ->> 'purchase_id' for update;
  if p.id is null then return jsonb_build_object('ok', false, 'reason', 'unknown purchase'); end if;
  select * into o from hub.orders where id = p.order_id;
  v_status := p_data ->> 'status'; v_cents := (p_data ->> 'total_cents')::bigint;
  if v_status in ('paid','settled','cleared') then
   if p.status = 'paid' then return jsonb_build_object('ok', true, 'status', o.status, 'duplicate', true); end if;
   if v_cents is distinct from round(p.amount * 100)::bigint then
    perform hub.log('chip.amount_mismatch', 'payments', p.id::text, null, p_data, 'Paid amount differs from order total', 'error');
    raise exception 'Amount mismatch';
   end if;
   update hub.payments set status = 'paid', paid_at = clock_timestamp(), raw = p_data -> 'raw' where id = p.id;
   return jsonb_build_object('ok', true, 'status', hub.mark_paid(o.id, 'CHIP'));
  elsif v_status in ('error','cancelled','expired','blocked') and p.status = 'pending' then
   update hub.payments set status = 'failed', raw = p_data -> 'raw' where id = p.id;
  elsif v_status in ('refunded') and p.status = 'paid' then
   update hub.payments set status = 'refunded', raw = p_data -> 'raw' where id = p.id;
  end if;
  return jsonb_build_object('ok', true, 'status', o.status, 'payment', p.status);

 elsif p_action = 'chip.pending' then
  -- Pending CHIP payments for an order the actor may see (status page polling).
  select * into o from hub.orders where id = (p_data ->> 'order_id')::uuid;
  if o.id is null or not (o.customer_id = p_actor or hub.can_user(p_actor, 'orders.view') or (o.channel = 'pos' and hub.can_user(p_actor, 'pos.sell'))) then
   raise exception 'Order unavailable.'; end if;
  return jsonb_build_object('order', hub.order_json(o, o.customer_id = p_actor),
   'pending', coalesce((select jsonb_agg(chip_purchase_id) from hub.payments where order_id = o.id and provider = 'chip' and status = 'pending'), '[]'));

 elsif p_action = 'receipt.finalize' then
  if not s.manual_qr_enabled then raise exception 'Manual QR payment is switched off.'; end if;
  select * into u from hub.uploads where path = p_data ->> 'path' and customer_id = p_actor;
  select * into o from hub.orders where id = u.order_id and customer_id = p_actor for update;
  if exists(select 1 from hub.payments where receipt_path = u.path) then return jsonb_build_object('ok', true, 'order_id', o.id); end if;
  if u.path is null or o.id is null or u.expires_at <= clock_timestamp() or o.status not in ('pending_payment','expired') then
   raise exception 'This upload can no longer be submitted. Refresh the order.'; end if;
  if length(trim(coalesce(p_data ->> 'reference', ''))) < 3 or length(p_data ->> 'reference') > 120 then raise exception 'Enter a transfer reference of 3–120 characters.'; end if;
  if not exists(select 1 from storage.objects where bucket_id = 'fixihub-receipts' and name = u.path) then raise exception 'Receipt file unavailable.'; end if;
  if o.status = 'expired' and not hub.rehold(o.id) then
   insert into hub.payments(order_id, provider, amount, receipt_path, reference) values (o.id, 'manual_qr', o.total, u.path, trim(p_data ->> 'reference'));
   update hub.orders set status = 'payment_issue', refund_due = true, payment_method = 'manual_qr' where id = o.id;
   perform hub.notify('payment.issue', 'cancel', 'Late transfer, no stock · ' || hub.ref(o), o.customer_name || ' uploaded a receipt after the reservation lapsed.', o.id);
  else
   insert into hub.payments(order_id, provider, amount, receipt_path, reference) values (o.id, 'manual_qr', o.total, u.path, trim(p_data ->> 'reference'))
    returning * into p;
   update hub.orders set status = 'payment_review', expires_at = null, payment_method = 'manual_qr' where id = o.id;
   perform hub.notify('payment.review', null, 'Receipt to verify · ' || hub.ref(o), o.customer_name || ' · RM' || o.total || ' · ref ' || trim(p_data ->> 'reference'), o.id);
  end if;
  insert into hub.outbox(kind, source_id, payload) select 'PAYMENT', x.id::text, (to_jsonb(x) - 'raw') || jsonb_build_object('event', 'uploaded',
   'ref', hub.ref(o), 'customer_name', o.customer_name, 'phone', o.phone, 'late', o.status = 'expired') from hub.payments x where x.receipt_path = u.path on conflict do nothing;
  return jsonb_build_object('ok', true, 'order_id', o.id);

 elsif p_action = 'outbox.claim' then
  select * into j from hub.outbox where sent_at is null and available_at <= now() and (p_actor is null or attempts = 0)
   order by created_at, id for update skip locked limit 1;
  if j.id is null then return null; end if;
  update hub.outbox set lease = gen_random_uuid(), available_at = now() + interval '2 minutes', attempts = attempts + 1
   where id = j.id returning * into j;
  return to_jsonb(j);
 elsif p_action = 'outbox.sent' then
  update hub.outbox set sent_at = now(), last_error = null, lease = null where id = (p_data ->> 'id')::uuid and lease = (p_data ->> 'lease')::uuid;
 elsif p_action = 'outbox.retry' then
  update hub.outbox set available_at = now() + make_interval(secs => greatest(30, least(86400, coalesce((p_data ->> 'delay')::integer, 60)))),
   last_error = left(p_data ->> 'error', 120), lease = null where id = (p_data ->> 'id')::uuid and lease = (p_data ->> 'lease')::uuid;

 elsif p_action = 'telegram.config' then
  return jsonb_build_object('chat_id', s.telegram_chat_id, 'topics', s.telegram_topics, 'off', to_jsonb(s.telegram_off),
   'is_superadmin', p_actor is not null and hub.is_superadmin(p_actor));
 elsif p_action = 'telegram.save' then
  if not hub.is_superadmin(p_actor) then raise exception 'Superadmin access required.'; end if;
  if p_data ? 'chat_id' and coalesce(p_data ->> 'chat_id', '') !~ '^(-?[0-9]{5,20})?$' then raise exception 'Invalid chat ID.'; end if;
  perform set_config('hub.action', 'telegram.save', true);
  update hub.settings set telegram_chat_id = case when p_data ? 'chat_id' then coalesce(p_data ->> 'chat_id', '') else telegram_chat_id end,
   telegram_topics = case when p_data ? 'topics' then coalesce(p_data -> 'topics', '{}') else telegram_topics end where id;
  select * into s from hub.settings where id;
  return jsonb_build_object('chat_id', s.telegram_chat_id, 'topics', s.telegram_topics, 'off', to_jsonb(s.telegram_off));
 elsif p_action = 'summary.enqueue' then
  perform hub.tg('SUMMARY', hub.summary_day(coalesce(nullif(p_data ->> 'date', '')::date, (now() at time zone 'Asia/Kuala_Lumpur')::date - 1)) ->> 'date',
   hub.summary_day(coalesce(nullif(p_data ->> 'date', '')::date, (now() at time zone 'Asia/Kuala_Lumpur')::date - 1)));
 elsif p_action = 'feedback' then
  if not exists(select 1 from hub.profiles where id = p_actor and active) then raise exception 'Sign in with Google to send feedback.'; end if;
  if p_data ->> 'category' not in ('Feedback','Order issue','Payment issue','Website issue') or length(trim(coalesce(p_data ->> 'message', ''))) not between 10 and 2000 then
   raise exception 'Choose a category and enter 10–2000 characters.'; end if;
  if (select count(*) from hub.feedback where user_id = p_actor and created_at > now() - interval '10 minutes') >= 3 then raise exception 'Please wait ten minutes before sending more feedback.'; end if;
  insert into hub.feedback values ((p_data ->> 'id')::uuid, p_actor, p_data ->> 'category', trim(p_data ->> 'message'), left(coalesce(p_data ->> 'page', '/'), 200), now())
   on conflict do nothing;
  insert into hub.outbox(kind, source_id, payload) select 'FEEDBACK', f.id::text, to_jsonb(f) || jsonb_build_object('name', pr.display_name, 'email', pr.email)
   from hub.feedback f join hub.profiles pr on pr.id = f.user_id where f.id = (p_data ->> 'id')::uuid on conflict do nothing;
 else raise exception 'Unknown server operation.';
 end if;
 return jsonb_build_object('ok', true);
end $$;
revoke all on function public.hub_server(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.hub_server(text, uuid, jsonb) to service_role;

-- Run in the SQL editor after you have signed in once with Google.
create or replace function hub.make_superadmin(p_email text) returns text language plpgsql security definer set search_path = '' as $$
begin
 perform set_config('hub.action', 'bootstrap.superadmin', true);
 update hub.profiles set role = 'superadmin', permissions = '{}', active = true where lower(email) = lower(trim(p_email));
 if not found then return 'No profile with that email. Sign in on the website first, then run this again.'; end if;
 return 'Done: ' || p_email || ' is now a superadmin.';
end $$;
-- Pre-assign a role by email (SQL editor). Applies now if they already signed in, otherwise on first sign-in.
create or replace function hub.invite(p_email text, p_role text) returns text language plpgsql security definer set search_path = '' as $$
declare e text := lower(trim(p_email));
begin
 if p_role not in ('cashier','staff','admin','superadmin') then return 'Role must be cashier, staff, admin or superadmin.'; end if;
 perform set_config('hub.action', 'team.invite', true);
 insert into hub.team_invites(email, role) values (e, p_role) on conflict (email) do update set role = excluded.role, used_at = null;
 update hub.profiles set role = p_role, active = true,
  permissions = case when p_role = 'superadmin' then '{}'::text[] else coalesce((select r.permissions from hub.role_presets r where r.role = p_role), '{}') end
  where lower(email) = e;
 if found then update hub.team_invites set used_at = now() where email = e; return e || ' is now ' || p_role || '.'; end if;
 return e || ' will become ' || p_role || ' when they first sign in with Google.';
end $$;
revoke all on all functions in schema hub from public, anon, authenticated;

-- ------------------------------------------------------------------ STORAGE
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
 values ('fixihub-receipts', 'fixihub-receipts', false, 10485760, array['image/jpeg','image/png','application/pdf'])
 on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = excluded.allowed_mime_types;
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
 values ('hub-public', 'hub-public', true, 5242880, array['image/jpeg','image/png','image/webp'])
 on conflict (id) do update set public = true, file_size_limit = 5242880, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.hub_receipt_access(p_path text, p_write boolean) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from hub.uploads u join hub.orders o on o.id = u.order_id
  join hub.profiles me on me.id = auth.uid() and me.active
  where u.path = p_path and (
   (p_write and u.customer_id = me.id and u.expires_at > clock_timestamp() and o.status in ('pending_payment','expired')
     and not exists(select 1 from hub.payments p where p.receipt_path = u.path))
   or (not p_write and (u.customer_id = me.id or hub.can_user(me.id, 'payments.review')))))
$$;
revoke all on function public.hub_receipt_access(text, boolean) from public, anon;
grant execute on function public.hub_receipt_access(text, boolean) to authenticated;
drop policy if exists hub_receipt_insert on storage.objects;
create policy hub_receipt_insert on storage.objects for insert to authenticated
 with check (bucket_id = 'fixihub-receipts' and public.hub_receipt_access(name, true));
drop policy if exists hub_receipt_read on storage.objects;
create policy hub_receipt_read on storage.objects for select to authenticated
 using (bucket_id = 'fixihub-receipts' and public.hub_receipt_access(name, false));
-- Retire v1 access paths (v1 tables are kept read-only for reference).
drop policy if exists fixihub_live_receipt_insert on storage.objects;
drop policy if exists fixihub_live_receipt_read on storage.objects;
drop policy if exists fixihub_qr_upload on storage.objects;
do $$ begin
 if to_regprocedure('public.fixihub_live(text,jsonb)') is not null then revoke all on function public.fixihub_live(text,jsonb) from public, anon, authenticated; end if;
 if to_regprocedure('public.fixihub_payment_settings(jsonb)') is not null then revoke all on function public.fixihub_payment_settings(jsonb) from public, anon, authenticated; end if;
 if to_regprocedure('public.fixihub_feedback(uuid,text,text,text)') is not null then revoke all on function public.fixihub_feedback(uuid,text,text,text) from public, anon, authenticated; end if;
end $$;
-- Public images: book covers (books.manage) and the payment QR (superadmin). Immutable names.
drop policy if exists hub_public_upload on storage.objects;
create policy hub_public_upload on storage.objects for insert to authenticated
 with check (bucket_id = 'hub-public' and (
  (name ~ '^covers/[0-9a-f-]{36}\.(png|jpg|webp)$' and public.hub_can('books.manage')) or
  (name ~ '^qr/[0-9a-f-]{36}\.(png|jpg)$' and public.hub_is_superadmin())));
commit;

-- ============================================================ 8. MIGRATE v1
-- Copies users, books and orders from the KACAU-only v1 schema, once.
begin;
do $$
begin
 if to_regclass('fixihub_live.profiles') is null or exists(select 1 from hub.profiles limit 1) then return; end if;
 perform set_config('hub.action', 'migration.v1', true);
 insert into hub.profiles(id, display_name, email, avatar_url, role, permissions, active, delivery)
  select p.id, p.display_name, p.email, p.avatar_url, p.role,
   coalesce((select permissions from hub.role_presets r where r.role = p.role), '{}'), p.active, p.delivery
  from fixihub_live.profiles p on conflict do nothing;
 insert into hub.books(id, slug, title, author, category, description, price, stock, sale_mode, cover_image, back_cover_image, color, page_count,
   publication_date, source_url, active)
  select id, document ->> 'slug', document ->> 'title', coalesce(document ->> 'author', ''), coalesce(document ->> 'category', ''),
   coalesce(document ->> 'description', ''), (document ->> 'price')::numeric, 0,
   case when document ->> 'sale_mode' = 'preorder' then 'preorder' else 'catalog_only' end,
   document ->> 'cover_image', document ->> 'back_cover_image', coalesce(document ->> 'color', '#19b467'),
   nullif(document ->> 'page_count', '')::integer, nullif(document ->> 'publication_date', '')::date, document ->> 'source_url',
   coalesce((document ->> 'active')::boolean, true)
  from fixihub_live.books on conflict do nothing;
 insert into hub.campaigns(id, book_id, title, opens_at, closes_at, release_at, capacity, active, featured)
  select '00000000-0000-4000-8000-000000000200', '00000000-0000-4000-8000-000000000009', 'KACAU Movie Tie-In',
   opens_at, closes_at, release_at, 1000, false, true from fixihub_live.settings
  where exists(select 1 from hub.books where id = '00000000-0000-4000-8000-000000000009') on conflict do nothing;
 insert into hub.orders(id, channel, customer_id, created_by, request_id, customer_name, email, phone, fulfilment, address, country, region,
   status, book_total, shipping_total, payment_method, created_at, tracking_number, restocked)
  overriding system value
  select o.id, 'online', o.customer_id, o.customer_id, o.request_id, o.customer_name, o.email, o.phone, 'shipping', o.address, o.country, o.region,
   case o.status when 'awaiting_payment' then 'expired' when 'confirmed' then 'paid' else o.status end,
   o.book_total, o.shipping_total, 'manual_qr', o.created_at, o.tracking_number, true
  from fixihub_live.orders o on conflict do nothing;
 insert into hub.order_items(order_id, book_id, campaign_id, sale_mode, title, unit_price, quantity)
  select o.id, '00000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-000000000200', 'preorder', 'KACAU: Movie Tie-In', 30, o.quantity
  from fixihub_live.orders o where exists(select 1 from hub.campaigns where id = '00000000-0000-4000-8000-000000000200') on conflict do nothing;
 insert into hub.uploads(path, order_id, customer_id, mime, created_at, expires_at)
  select path, order_id, customer_id, mime, created_at, expires_at from fixihub_live.uploads on conflict do nothing;
 insert into hub.payments(id, order_id, provider, status, amount, receipt_path, reference, note, reviewed_by, reviewed_at, created_at, paid_at)
  select id, order_id, 'manual_qr', case status when 'verified' then 'paid' else status end, amount, receipt_path, reference, note,
   reviewed_by, reviewed_at, created_at, case when status = 'verified' then reviewed_at end
  from fixihub_live.payments on conflict do nothing;
 insert into hub.audit_log(at, actor_id, action, entity, entity_id, detail)
  select created_at, actor_id, 'v1.' || action, 'orders', order_id::text, detail from fixihub_live.events order by created_at;
 -- Old QR lived in the v1 bucket; the superadmin re-uploads it in Payment settings.
 update hub.settings set payee = coalesce(to_jsonb(s1) ->> 'payee', ''), support_contact = coalesce(to_jsonb(s1) ->> 'support', ''),
  bank_name = coalesce(to_jsonb(s1) ->> 'bank_name', ''), account_number = coalesce(to_jsonb(s1) ->> 'account_number', ''),
  payment_instructions = coalesce(to_jsonb(s1) ->> 'instructions', '')
  from fixihub_live.settings s1 where hub.settings.id;
end $$;
commit;

-- ============================================================ 3. STARTER CATALOGUE
-- Optional starter catalogue for a NEW Supabase project (skip if you migrated from v1).
-- Books start as browse-only with 0 stock. Set price/stock/sale mode in Admin → Books & stock.
begin;
select set_config('hub.action','seed.catalogue',true);
insert into hub.books(id,slug,title,author,category,description,price,stock,sale_mode,cover_image,back_cover_image,color,page_count,publication_date,source_url,sort,active) values('00000000-0000-4000-8000-000000000001','jelik','JELIK','Ismi Fa Ismail','Horror','A voice from Malaysia’s contemporary fiction shelf. Public title and author metadata; publisher cover artwork.',25,0,'catalog_only','/covers/jelik.jpg',null,'#b9d559',null,null,'https://shop.cziplee.com/products/jelik-by-ismi-fa-ismail',10,true) on conflict (id) do nothing;
insert into hub.books(id,slug,title,author,category,description,price,stock,sale_mode,cover_image,back_cover_image,color,page_count,publication_date,source_url,sort,active) values('00000000-0000-4000-8000-000000000002','renjana','RENJANA','Qiydenneskala','Fiction','Explore a different voice in Malay-language fiction. Public title and author metadata; demo catalog description.',25,0,'catalog_only','/covers/renjana.jpg',null,'#db8871',null,null,'https://www.gerakbudaya.com/product/renjana',20,true) on conflict (id) do nothing;
insert into hub.books(id,slug,title,author,category,description,price,stock,sale_mode,cover_image,back_cover_image,color,page_count,publication_date,source_url,sort,active) values('00000000-0000-4000-8000-000000000003','amuk','AMUK','Khairi Mohd','Thriller','Discover contemporary Malaysian storytelling. Public title and author metadata; demo genre assignment.',25,0,'catalog_only','/covers/amuk.jpg',null,'#eabc4b',null,null,'https://www.gerakbudaya.com/product/amuk-by-khairi-mohd-buku-fixi-',30,true) on conflict (id) do nothing;
insert into hub.books(id,slug,title,author,category,description,price,stock,sale_mode,cover_image,back_cover_image,color,page_count,publication_date,source_url,sort,active) values('00000000-0000-4000-8000-000000000004','jelaga','JELAGA','Faizal Sulaiman','Fiction','A new addition to your reading stack. Public title and author metadata; publisher cover artwork.',25,0,'catalog_only','/covers/jelaga.jpg',null,'#9fadd2',null,null,'https://www.gerakbudaya.com/product/jelaga',40,true) on conflict (id) do nothing;
insert into hub.books(id,slug,title,author,category,description,price,stock,sale_mode,cover_image,back_cover_image,color,page_count,publication_date,source_url,sort,active) values('00000000-0000-4000-8000-000000000005','gantung-3','GANTUNG:3','Nadia Khan','Thriller','The third Gantung title, listed in the official store. Pricing and stock here are for demonstration.',27,0,'catalog_only','/covers/gantung-3.jpg',null,'#b797bb',null,null,'https://www.gerakbudaya.com/product/gantung-3-nadia-khan-fixi',50,true) on conflict (id) do nothing;
insert into hub.books(id,slug,title,author,category,description,price,stock,sale_mode,cover_image,back_cover_image,color,page_count,publication_date,source_url,sort,active) values('00000000-0000-4000-8000-000000000006','motel','MOTEL','Sahidzan Salleh','Horror','Browse this public FIXI title in our academic catalog. Genre and description are editorial demo data.',25,0,'catalog_only','/covers/motel.jpg',null,'#73aba4',null,null,'https://mphonline.com/products/motel',60,true) on conflict (id) do nothing;
insert into hub.books(id,slug,title,author,category,description,price,stock,sale_mode,cover_image,back_cover_image,color,page_count,publication_date,source_url,sort,active) values('00000000-0000-4000-8000-000000000009','kacau-movie-tie-in','KACAU: Movie Tie-In','Ariff Adly','Movie Tie-In','The limited edition for the upcoming KACAU movie. Only 1,000 copies, with no reprint. Expected publication on 1 November 2026.',30,0,'preorder','/covers/kacau-movie-wrap.png','/covers/kacau-movie-wrap.png','#19b467','328','2026-11-01',null,70,true) on conflict (id) do nothing;
commit;

-- ============================================================ 4. AUTO-EXPIRY (every minute)
do $$
begin
 create extension if not exists pg_cron;
 if exists(select 1 from cron.job where jobname = 'fixihub-tick') then perform cron.unschedule('fixihub-tick'); end if;
 perform cron.schedule('fixihub-tick', '* * * * *', $job$select public.hub_server('tick', null, '{}'::jsonb)$job$);
exception when others then
 raise notice 'pg_cron not available (%). Orders still expire on every visit; enable pg_cron in Database → Extensions and re-run.', sqlerrm;
end $$;

-- ============================================================ 5. TEAM
-- Each person: sign in once with Google → role applied automatically.
-- Change later in Admin → Team & access (superadmin), or run: select hub.invite('email', 'role');
select hub.invite('haziqfarhan174@gmail.com', 'superadmin');
select hub.invite('princesuzuu@gmail.com',    'admin');
select hub.invite('hirahisuzumiya@gmail.com', 'staff');
select hub.invite('seladevs@gmail.com',       'cashier');

-- Check: who is set up, and who still needs to sign in
select i.email, i.role, case when p.id is null then 'waiting for first Google sign-in' else 'active as ' || p.role end as status
from hub.team_invites i left join hub.profiles p on lower(p.email) = i.email order by i.role;

-- ============================================================ 6. OPTIONAL: TELEGRAM EVERY MINUTE
-- Sends waiting Telegram messages, retries, and the 9am daily summary on time (works on Vercel's free plan).
-- Paste the same CRON_SECRET you set in Vercel below, then run this file (again). Leave as is to skip.
do $$
declare site text := 'https://fixihub.seladevs.my';
        secret text := 'PASTE_CRON_SECRET_HERE';
begin
 if secret like 'PASTE%' then raise notice 'Telegram minute sender skipped (no CRON_SECRET filled in).'; return; end if;
 create extension if not exists pg_net;
 if exists(select 1 from cron.job where jobname = 'fixihub-telegram') then perform cron.unschedule('fixihub-telegram'); end if;
 perform cron.schedule('fixihub-telegram', '* * * * *', format($j$select net.http_get(url := %L, headers := jsonb_build_object('Authorization', %L))$j$,
  site || '/api/notifications/dispatch', 'Bearer ' || secret));
exception when others then raise notice 'Telegram minute sender not set up: %. Enable pg_cron and pg_net in Database → Extensions.', sqlerrm;
end $$;
