# Architecture & Migration Plan: Google Sheets + Apps Script → Internal Console (`internal.sharmaeye.com`)

**Source System:** Google Sheet `Hospital Inventory and Patient System` (`18KzBSaS0JS5cHqteeYbapdBaVOc9pTX_HeAsSbUFjjs`) + bound Apps Script project `Hospital auto deduct stock` (`Code.gs`, `form_with_followup.html`, 0 triggers) + Google Forms (`Pharma Stock Manal`, `Optical Stock Manal`).  
**Target System:** Next.js 16 (`src/app/dashboard/*`) + Supabase (`uijhvndsebxscoijfqdl`) deployed on `internal.sharmaeye.com` via Vercel.

---

## 1. Architectural Decisions & Constraints

1. **No Drive/Storage PDF Archival**
   - Replacing `createPatientPDF` / `savePDFtoDrive` with a **browser-printable OPD Summary view** (`@media print`, matching `src/app/invoice/[transaction_id]/page.tsx`). No Google Drive or Supabase Storage PDF persistence is needed.
2. **Unified Optical Products with Warehouse Separation (`Dhuri` vs `Manal`)**
   - Manal's optical inventory (`Optical Stock`, `Optical Stock Entries`, `Optical Stock Manal Responses`) merges into `public.products` rather than creating a separate optical catalogue table.
   - **Important schema note:** `public.products.location` currently holds **shelf/rack codes** (`C7-1`, `D11-1`, `DS2-1`, `NA`) and **must remain shelf location**. Clinic branch/warehouse must be a dedicated `warehouse` column (`'Dhuri' | 'Manal'`, default `'Dhuri'`).
   - Because `products.product_code` is currently the sole primary key and `sales.product_code` references it, migrating Manal frames/lenses requires either:
     - **Recommended:** Composite primary key `(product_code, warehouse)` on `products`, adding `warehouse` to `sales` with composite FK `(product_code, warehouse) -> products(product_code, warehouse)`, and updating `deduct_inventory_on_sale()`, `restore_inventory_on_sale_delete()`, `void_sale()`, `InventoryTable.tsx`, `inventoryCsv.ts`, and `PosForm.tsx`.
     - **Alternative:** Keep `product_code` PK and enforce `MNL-` prefixed SKUs for Manal items while still storing `warehouse = 'Manal'`.
   - Also note `deduct_inventory_on_sale` currently subtracts `1` per `sales` row, whereas Manal's form supports `qty > 1`. Adding `quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0)` to `sales` (or inserting per-unit rows) must be handled consistently.
3. **Separate Pharmacy Stock Ledger (`pharma_stock_entries`)**
   - Pharmacy items require **batch/expiry tracking** (`Product Name` + `Expiry`), **Inward / Auto-Deduct / Return** operations, and **Reason for Return**—which do not fit the optical `products` schema (`lens_width`, `sale_price_s`, `sale_price_a`, 5%/12% GST).
   - Store pharmacy movements in an append-only ledger table `public.pharma_stock_entries` and expose live balances via a `SECURITY INVOKER` SQL view (`pharma_stock_balances`) grouping by `(warehouse, product_name, expiry)`.
4. **OPD Visits Linked to `public.patients`**
   - Reuse `public.patients` (`UNIQUE(phone)`), adding nullable `gender TEXT`, and upsert by `phone` on OPD submission.
   - Store each visit in `public.opd_visits` (diagnosis, consultation/medicine/optical/OT billing, follow-up, OT procedure/eye/next-of-kin) and execute OPD save + pharma deduction + optical sale/deduction inside a single Postgres RPC transaction so stock never drifts on partial failure.
5. **Bugs Fixed From Legacy Apps Script**
   - `form_with_followup.html` sent `data.billing = { consultation, total }`, whereas `Code.gs` read `data.consultation_fee`, `data.billing?.medicine`, `data.billing?.optical`, and `data.total_billing` (all `undefined`). The new OPD submission computes and persists `consultation_fee`, `medicine_total`, `optical_total`, `ot_billing`, and `total_billing` server-side.
   - Medicine list in `form_with_followup.html` (`21` hardcoded options + `Others`) will be backed by DB-driven autocomplete from `pharma_stock_balances` / `pharma_catalog` to prevent spelling drift (`ARODOR-T` vs `ARODORT-T`).

---

## 2. Source-to-Target Data Mapping

| Google Sheet Tab / Script Artifact | Target in Repo / Supabase |
|---|---|
| `Optical Stock` + `Optical Stock Entries` + `Optical Stock Manal Responses` | `public.products` (`warehouse = 'Manal'`) + `public.sales` / stock adjustments |
| `Pharma Stock` (Pivot: `Product Name`, `Expiry`, `SUM of Quantity`) | `public.pharma_stock_balances` (`SECURITY INVOKER` view over `pharma_stock_entries`) |
| `Pharma Stock Entries` + `Pharma Stock Manal Responses` | `public.pharma_stock_entries` (`operation`: `Inward`, `Auto-Deduct`, `Return`, `Adjustment`) |
| `Patient OPD Manal Responses` (`Form_Responses3`, 21 cols) | `public.patients` (deduped by phone) + `public.opd_visits` + line items |
| `Code.gs` (`doGet`, `submitForm`) + `form_with_followup.html` | `/dashboard/opd` page + Server Actions + Postgres atomic RPC `submit_opd_visit(...)` |
| `createPatientPDF` / `savePDFtoDrive` | Printable browser OPD Summary route (`/dashboard/opd/[visit_id]/print`) |
| `Pharma Stock Manal` & `Optical Stock Manal` Google Forms | Inward / Return stock UI in `/dashboard/pharma` and `/dashboard/inventory` |

---

## 3. Target Module & Role Architecture

- **Next.js 16 Compliance:** Read `node_modules/next/dist/docs/` before implementing App Router pages/actions (per `AGENTS.md`).
- **Domain Isolation:** All new routes live under `/dashboard/*` and are automatically restricted to `internal.sharmaeye.com` by `src/proxy.ts`.
- **Security Rules:**
  - RLS enabled on all new tables; `TO authenticated` + `public.has_role(...)` policies.
  - Revoke all `anon` privileges on new tables/views/functions (matching `20260506144606_harden_internal_grants.sql`).
  - Any `SECURITY DEFINER` RPC must set `SET search_path = public` and verify `auth.uid()` + `public.has_role(...)` inside the body.
  - Use `WITH (security_invoker = true)` on SQL views (`pharma_stock_balances`).
- **Role Access (`src/utils/roles.ts` & `src/components/nav/SidebarNav.tsx`):**
  - `/dashboard/opd` (OPD Form & Visits): `receptionist`, `doctor`, `store_manager`, `admin`
  - `/dashboard/pharma` (Pharma Stock & Inward/Return): `store_manager`, `receptionist`, `doctor` (read), `admin`
  - `/dashboard/inventory` (Dhuri + Manal Optical Stock): `store_manager`, `admin` (existing, extended with warehouse filter)
  - `/dashboard/reports` (Revenue & Billing): `accountant`, `admin`

---

## 4. Breakdown of Tasks (Execution Order)

1. **Task 1 — Multi-Warehouse Optical Inventory (`Dhuri` & `Manal`)**
   - DB migration adding `warehouse` to `products` & `sales`, updating triggers/RPCs, and updating `/dashboard/inventory` + `/dashboard/pos` + CSV import/export.
2. **Task 2 — Pharmacy Stock Ledger & Balance View Schema**
   - DB migration creating `pharma_stock_entries`, `pharma_stock_balances` view, RLS policies, and `anon` grant revocations.
3. **Task 3 — Patient OPD Visits Schema & Atomic Submission RPC**
   - DB migration adding `patients.gender`, creating `opd_visits` (and line items), RLS policies, and `submit_opd_visit(...)` RPC.
4. **Task 4 — Pharmacy Inventory & Inward/Return UI (`/dashboard/pharma`)**
   - Dashboard page for live pharma stock by expiry, low-stock/expiring-soon filters, Inward & Return forms, and movement ledger.
5. **Task 5 — OPD Intake Form, Visit History & Printable Summary (`/dashboard/opd`)**
   - Replaces `form_with_followup.html` with patient phone lookup/upsert, medicine & Manal optical pickers, OT/follow-up sections, fixed server-side billing math, and `@media print` summary.
6. **Task 6 — Historical Data Cleanup & One-Time Import from Google Sheets**
   - Script/ETL normalizing trailing whitespace, merged `age/gender`, missing row-1 headers in `Patient OPD Manal Responses`, and seeding `products (Manal)`, `pharma_stock_entries`, `patients`, and `opd_visits`.
7. **Task 7 — Verification, Security Advisors, Quality Gates & Cutover**
   - `supabase db lint --linked`, `get_advisors`, `npm run lint`, `npm run build`, `npm run test:workflows`, `npm run test:domain`, Vercel deploy to `internal.sharmaeye.com`, and archiving/locking the legacy Google Sheet & Forms.
