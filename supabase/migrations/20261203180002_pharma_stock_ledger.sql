-- =============================================================
-- Phase 1 (Task 2 / Issue #5): Pharmacy Stock Ledger & Balance View
--
-- Supports batch/expiry tracking and Inward / Auto-Deduct / Return / Adjustment
-- movements per warehouse, plus a SECURITY INVOKER balance summary view.
-- =============================================================

CREATE TABLE IF NOT EXISTS public.pharma_stock_entries (
    entry_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse TEXT NOT NULL DEFAULT 'Manal'
        CHECK (warehouse IN ('Dhuri', 'Manal')),
    operation TEXT NOT NULL
        CHECK (operation IN ('Inward', 'Auto-Deduct', 'Return', 'Adjustment')),
    product_name TEXT NOT NULL,
    expiry DATE,
    quantity_delta INTEGER NOT NULL
        CHECK (quantity_delta <> 0),
    unit_price NUMERIC
        CHECK (unit_price IS NULL OR unit_price >= 0),
    amount NUMERIC
        CHECK (amount IS NULL OR amount >= 0),
    reason_for_return TEXT,
    patient_name TEXT,
    opd_visit_id UUID,
    entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
    recorded_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS pharma_stock_entries_lookup_idx
    ON public.pharma_stock_entries (warehouse, product_name, expiry);

CREATE INDEX IF NOT EXISTS pharma_stock_entries_entry_date_idx
    ON public.pharma_stock_entries (entry_date DESC);

CREATE INDEX IF NOT EXISTS pharma_stock_entries_opd_visit_idx
    ON public.pharma_stock_entries (opd_visit_id)
    WHERE opd_visit_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS pharma_stock_entries_recorded_by_idx
    ON public.pharma_stock_entries (recorded_by);

ALTER TABLE public.pharma_stock_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view pharma stock entries" ON public.pharma_stock_entries;
CREATE POLICY "Staff can view pharma stock entries" ON public.pharma_stock_entries
    FOR SELECT TO authenticated
    USING (
        public.has_role('store_manager')
        OR public.has_role('receptionist')
        OR public.has_role('doctor')
        OR public.has_role('accountant')
    );

DROP POLICY IF EXISTS "Authorized staff can insert pharma stock entries" ON public.pharma_stock_entries;
CREATE POLICY "Authorized staff can insert pharma stock entries" ON public.pharma_stock_entries
    FOR INSERT TO authenticated
    WITH CHECK (
        (public.has_role('store_manager') OR public.has_role('receptionist'))
        AND recorded_by = (SELECT auth.uid())
    );

DROP POLICY IF EXISTS "Admins can update pharma stock entries" ON public.pharma_stock_entries;
CREATE POLICY "Admins can update pharma stock entries" ON public.pharma_stock_entries
    FOR UPDATE TO authenticated
    USING (public.has_role('admin'))
    WITH CHECK (public.has_role('admin'));

DROP POLICY IF EXISTS "Admins can delete pharma stock entries" ON public.pharma_stock_entries;
CREATE POLICY "Admins can delete pharma stock entries" ON public.pharma_stock_entries
    FOR DELETE TO authenticated
    USING (public.has_role('admin'));

CREATE OR REPLACE VIEW public.pharma_stock_balances
WITH (security_invoker = true) AS
SELECT
    warehouse,
    product_name,
    expiry,
    SUM(quantity_delta)::INTEGER AS stock,
    MAX(entry_date) AS last_entry_date
FROM public.pharma_stock_entries
GROUP BY warehouse, product_name, expiry;

-- Harden grants (anon has zero access)
REVOKE ALL ON TABLE public.pharma_stock_entries FROM anon;
REVOKE ALL ON TABLE public.pharma_stock_balances FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pharma_stock_entries TO authenticated;
GRANT SELECT ON TABLE public.pharma_stock_balances TO authenticated;
