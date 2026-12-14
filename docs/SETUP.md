# FIXIHUB v2 · Production setup (Supabase + CHIP + Vercel)

Follow these in order. Total time is about 2–3 hours, plus however long CHIP takes to approve live keys.
This guide replaces `PAYMENT-LAUNCH.md`, `DEPLOYMENT.md` and `QUEUE-LAUNCH.md` (v1, KACAU-only).

---

## 0. Security first (5 min)

The old Telegram bot token was committed in `.env.example`, and the GitHub repo is **public**.

1. Telegram → **@BotFather** → `/revoke` → pick the FIXIHUB bot → copy the **new** token. You'll use it in step 3.
2. Optional: GitHub → repo → Settings → change visibility to **Private**.
3. Never commit `.env.local`. It's already in `.gitignore`.

---

## 1. Supabase (30 min)

### 1a. Database: one script
1. Use your existing project (v1 data is migrated automatically) or create a new one. For a new one, pick region **Southeast Asia (Singapore)**.
2. Edit the **TEAM** section at the bottom of `supabase/production/v2-ALL-IN-ONE.sql` if needed.
3. **SQL Editor → New query** → paste the **whole** `supabase/production/v2-ALL-IN-ONE.sql` → **Run**.
   It installs everything: the database, v1 migration, starter books, a job that expires unpaid orders every minute, and team roles. Safe to run again.
4. The last result table shows each team member as *waiting for first Google sign-in*. Their role is applied automatically when they sign in.
   - If you get a notice that pg_cron isn't available: Database → Extensions → enable **pg_cron**, then run the file again.

(`v2-hub.sql` and `v2-seed-catalogue.sql` are the same parts as separate files, for reference.)

### 1b. Google login
1. Google Cloud Console → APIs & Services → Credentials → **Create OAuth client ID** → *Web application*.
   - Authorised redirect URI: `https://<your-project-ref>.supabase.co/auth/v1/callback`
2. Supabase → **Authentication → Sign In / Providers → Google** → enable it and paste the Client ID and Secret.
3. Supabase → **Authentication → URL Configuration**:
   - Site URL: `https://fixihub.seladevs.my`
   - Redirect URLs: `https://fixihub.seladevs.my/auth/callback` and `http://127.0.0.1:3000/auth/callback`

### 1c. Keys you'll need (Project Settings → API)
- Project URL → `NEXT_PUBLIC_SUPABASE_URL`
- `anon` / publishable key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `service_role` secret → `SUPABASE_SERVICE_ROLE_KEY`. **This goes in Vercel only.** Never put it in the browser, chat or git.

### 1d. Backups
- On the **Pro plan**, Supabase takes automatic daily backups. Turn on Point-in-Time Recovery if you can.
- On the **Free plan** there are no backups. Upgrade before taking real money, or run a weekly `pg_dump`.

---

## 2. CHIP (15 min + approval)

1. Register at **chip-in.asia** and complete merchant verification (KYC). Live keys need approval; test keys work right away.
2. CHIP portal → **Developers → Keys**: create a **secret key** (start with **test**).
3. CHIP portal → **Developers → Brands**: copy the **Brand ID**.
4. You **don't need to add a webhook** in the CHIP portal. Each payment tells CHIP to call
   `https://fixihub.seladevs.my/api/chip/callback`. The site checks CHIP's signature, then re-reads the payment from CHIP before marking anything paid.
   The payment page and POS screen also re-check CHIP every few seconds, so a late callback never leaves an order stuck.

---

## 3. Vercel (20 min)

1. vercel.com → **Add New → Project** → import `hzqfarhan/fixihub` → Framework: **Next.js**.
2. **Settings → Environment Variables**. Add these for Production (copy names from `.env.example`):

   | Name | Value |
   |---|---|
   | `SITE_URL` | `https://fixihub.seladevs.my` |
   | `NEXT_PUBLIC_SUPABASE_URL` | from 1c |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | from 1c |
   | `SUPABASE_SERVICE_ROLE_KEY` | from 1c |
   | `CHIP_SECRET_KEY` | test key from step 2 |
   | `CHIP_BRAND_ID` | from step 2 |
   | `CHIP_TEST_MODE` | `true` |
   | `TELEGRAM_BOT_TOKEN` | **new** token from step 0 (group and topics are set up in Admin, see step 5b) |
   | `CRON_SECRET` | any long random string |

3. **Deploy.**
4. **Settings → Domains** → add `fixihub.seladevs.my`. Then at your DNS provider, add a **CNAME** `fixihub` → `cname.vercel-dns.com`.
5. `vercel.json` runs the worker once a day at 9am MYT, the most the Hobby plan allows. For on-time retries and the daily summary,
   fill in `CRON_SECRET` in section 6 of `v2-ALL-IN-ONE.sql` and run it again: Supabase then calls the worker every minute for free.
6. Check `https://fixihub.seladevs.my/api/commerce-status`. It should show `"ready":true,"chip":true,"chip_mode":"test"`.

---

## 4. Team sign-in (2 min)

Everyone listed in the TEAM section signs in to the site with Google once. Their role is applied automatically, and the **Admin** menu appears after a refresh.
To add someone later: Admin → Team & access, or in SQL: `select hub.invite('email@gmail.com', 'staff');`

---

## 5. Set up the store in Admin (30 min)

Do these in order. Every change is saved in **Activity log**.

1. **Payment settings** (superadmin only)
   - Tick **Accept payments through CHIP**.
   - For the backup: upload your **DuitNow QR**, fill in payee, bank and account number, then tick **Offer DuitNow QR**. Scan the QR with your own banking app first to confirm the name.
2. **Store & pickup**
   - Pickup point name, address, hours and instructions. Tick **Offer free pickup**.
   - Postage rates (Semenanjung / East Malaysia). Turn delivery on or off.
   - **Receipt email**: CHIP needs an email for POS sales where the buyer gives none.
   - Hold time for unpaid orders (default 30 min). Turn on the waiting room only for big launches.
3. **Books & stock**: for each book set the price and **Selling as** (In-stock sale / Preorder / Browse only), upload covers, tick **Visible**, then **Stock → +N** with a reason.
4. **Launches** (preorders only): choose the book, open/close/release dates (Malaysia time) and the number of copies. Tick **Active**.
5. **Announcements**: add a banner or pop-up with optional start and end times, e.g. "Preorder opens Friday 8pm".
6. **Team & access**
   - Ask each team member to sign in with Google once.
   - Search their email → **Edit access** → pick **Cashier / Staff / Admin**. The boxes fill from the preset; adjust any box → **Save**.
   - To block someone immediately, untick **Account active**.
7. **Store & pickup → Open store** when ready.

---

## 5b. Telegram control room (10 min)

One private group with a topic per kind of event:

| Topic | What arrives |
|---|---|
| 🛒 Online orders | Paid online orders (items, total, pickup/post, phone, link to the order in Admin) |
| 🧾 POS sales | Paid counter sales, with the cashier's name |
| 📎 QR receipts | Receipt uploaded (with the file), approved or rejected and by whom |
| ❌ Cancellations & refunds | Customer/staff cancellations, refund requests, refunds done, late payments |
| 📦 Pickup & delivery | Ready for pickup, collected, shipped + tracking, delivered |
| ⏳ Unpaid & expired | New unpaid reservations and lapsed ones |
| 🆕 New sign-ups | First-ever Google sign-in (and the team role, if invited) |
| 👋 Returning customers | Customer signs in again, once a day each: paid orders, total spent, open orders |
| 📉 Stock alerts | 5 or fewer copies left, and sold out |
| 🔐 Team & security | Team sign-ins, access changes, blocked attempts, errors, store opened/closed, payment/Telegram setting changes |
| 💬 Feedback & support | Feedback form messages |
| 📊 Daily summary | 9am: yesterday's sales (online/POS, CHIP/QR), top books, new customers, cancellations, plus what's waiting now |

Setup:
1. Telegram → **New Group** (just your team) → group settings → **Topics: on**. Telegram turns it into a supergroup.
2. Add your bot to the group → make it **admin** with **Manage topics** turned on.
3. Send any message in the group, e.g. `/start`.
4. Site → **Admin → Telegram** → **Find my group** → **Use this group** → **Create all topics** → **Send test to every topic**.
5. Untick any topic you don't want; it stops sending immediately.

Messages go out a few seconds after each action. Anything that fails is retried. Messages are sent with "protect content" on, so they can't be forwarded or saved. Keep the group private, because it contains customer phone numbers and addresses.

---

## 6. Test everything in CHIP test mode (45 min)

Use two phones or laptops: one as a customer, one as staff with the Admin page open.

- [ ] Staff device: click **Enable order sounds**, then play both test sounds in the bell panel.
- [ ] Customer: add a book → **Pickup in store** → Place order → CHIP test page → pay with test FPX.
      You should land on "Payment received", and the staff device should play the **new-order chime**.
- [ ] Customer: My orders shows the **pickup QR**.
- [ ] Staff: Orders → open the order → **Ready for pickup**.
- [ ] Cashier: **Pickup scanner** → scan the customer's QR → **Hand over**. Scanning it again must say "Already collected".
- [ ] Cashier: **POS** → tap books → **Charge** → scan the QR with a phone → pay. The POS screen should turn **PAID** by itself.
- [ ] Post order to Sabah: postage = East Malaysia rate. Staff: **Mark shipped** with tracking.
- [ ] Admin: cancel a paid order → **cancellation sound** on staff devices → "Refund due" → **Refund done**.
- [ ] QR backup: Payment settings → untick CHIP → place an order → pay by QR → upload a receipt → staff approve in **QR receipts**. Tick CHIP back on.
- [ ] Let an unpaid order sit past the hold time: it should expire and the stock should come back.
- [ ] Log in as a cashier and open `/admin`: only POS and Pickup should show. **Activity log** should show the blocked attempts as DENIED.
- [ ] Check that each Telegram topic received its messages (paid, POS, receipt, cancel, pickup, stock, team sign-in).

---

## 7. Go live

1. CHIP portal → create the **live** secret key once your account is approved.
2. Vercel → set `CHIP_SECRET_KEY` to the live key and `CHIP_TEST_MODE` to `false` → **Redeploy**.
3. Do one real **RM1** purchase. Make a hidden RM1 book and tick Visible for the test only. Then refund it in the CHIP portal and press **Refund done** in Admin.
4. Hide the RM1 book. Post your launch announcement.

---

## Daily operations

| Who | What |
|---|---|
| Cashier | `/pos` to sell, `/pickup` to hand over collections. Keep the Admin tab open for sounds. |
| Staff | Orders → *Needs attention*: prepare, mark Ready for pickup / Shipped. Verify **QR receipts** against the bank statement. |
| Admin | Stock, launches, announcements, reports and CSV, refunds. |
| Superadmin | Team access, payment settings, reviewing the activity log. |

**Refunds:** refund the money first (CHIP portal → Purchases → Refund, or a bank transfer). Then press **Refund done** in the order, with the reference.
**Something wrong with an order?** Open it: the **History** section shows every change and who made it.

## Files

- `supabase/production/v2-hub.sql`: the entire database: tables, permissions, logs, notifications, all actions
- `supabase/production/v2-seed-catalogue.sql`: optional starter books
- `lib/chip.ts`, `app/api/pay/*`, `app/api/chip/callback`: CHIP
- `components/admin.tsx`, `components/admin-manage.tsx`: workspace
- `components/pos.tsx`, `components/pickup.tsx`, `components/alerts.tsx`: POS, scanner, bell and sounds
- `tests/hub-database.ts` (`npm run test:hub-db`): database tests covering permissions, payments, pickup, POS and logs
