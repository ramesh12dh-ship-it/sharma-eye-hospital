-- =============================================================
-- Phase 1 (Task 3 / Issue #6): Patient OPD Visits & Atomic Submission RPC
--
-- Reuses public.patients (adds gender), creates public.opd_visits, links
-- pharma_stock_entries.opd_visit_id, and provides submit_opd_visit(JSONB).
-- =============================================================

-- 1. Add optional gender column to patients & allow doctors to view patients
ALTER TABLE public.patients
    ADD COLUMN IF NOT EXISTS gender TEXT;

ALTER TABLE public.patients
    DROP CONSTRAINT IF EXISTS patients_gender_check;

ALTER TABLE public.patients
    ADD CONSTRAINT patients_gender_check
    CHECK (gender IS NULL OR gender IN ('Male', 'Female', 'Other'));

DROP POLICY IF EXISTS "All staff can view patients" ON public.patients;
CREATE POLICY "All staff can view patients" ON public.patients
    FOR SELECT TO authenticated
    USING (
        public.has_role('receptionist')
        OR public.has_role('store_manager')
        OR public.has_role('optician')
        OR public.has_role('accountant')
        OR public.has_role('doctor')
    );

-- 2. Create OPD visits table
CREATE TABLE IF NOT EXISTS public.opd_visits (
    visit_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL REFERENCES public.patients(patient_id),
    warehouse TEXT NOT NULL DEFAULT 'Manal'
        CHECK (warehouse IN ('Dhuri', 'Manal')),
    visit_date TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    diagnosis TEXT,
    consultation_fee NUMERIC NOT NULL DEFAULT 0
        CHECK (consultation_fee >= 0),
    medicine_total NUMERIC NOT NULL DEFAULT 0
        CHECK (medicine_total >= 0),
    optical_total NUMERIC NOT NULL DEFAULT 0
        CHECK (optical_total >= 0),
    ot_billing NUMERIC NOT NULL DEFAULT 0
        CHECK (ot_billing >= 0),
    total_billing NUMERIC NOT NULL DEFAULT 0
        CHECK (total_billing >= 0),
    followup_required BOOLEAN NOT NULL DEFAULT FALSE,
    followup_date DATE,
    ot_required BOOLEAN NOT NULL DEFAULT FALSE,
    ot_procedure TEXT,
    which_eye TEXT,
    next_of_kin_name TEXT,
    next_of_kin_mobile TEXT,
    medicine_items JSONB NOT NULL DEFAULT '[]'::jsonb,
    optical_items JSONB NOT NULL DEFAULT '[]'::jsonb,
    transaction_id UUID,
    recorded_by UUID NOT NULL REFERENCES auth.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Link pharma_stock_entries.opd_visit_id now that opd_visits exists
ALTER TABLE public.pharma_stock_entries
    DROP CONSTRAINT IF EXISTS pharma_stock_entries_opd_visit_id_fkey;

ALTER TABLE public.pharma_stock_entries
    ADD CONSTRAINT pharma_stock_entries_opd_visit_id_fkey
    FOREIGN KEY (opd_visit_id) REFERENCES public.opd_visits(visit_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS opd_visits_patient_date_idx
    ON public.opd_visits (patient_id, visit_date DESC);

CREATE INDEX IF NOT EXISTS opd_visits_warehouse_date_idx
    ON public.opd_visits (warehouse, visit_date DESC);

CREATE INDEX IF NOT EXISTS opd_visits_recorded_by_idx
    ON public.opd_visits (recorded_by);

CREATE INDEX IF NOT EXISTS opd_visits_followup_date_idx
    ON public.opd_visits (followup_date)
    WHERE followup_required = TRUE;

-- 3. RLS on opd_visits
ALTER TABLE public.opd_visits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clinical staff can view opd visits" ON public.opd_visits;
CREATE POLICY "Clinical staff can view opd visits" ON public.opd_visits
    FOR SELECT TO authenticated
    USING (
        public.has_role('receptionist')
        OR public.has_role('doctor')
        OR public.has_role('store_manager')
        OR public.has_role('accountant')
    );

DROP POLICY IF EXISTS "Authorized staff can insert opd visits" ON public.opd_visits;
CREATE POLICY "Authorized staff can insert opd visits" ON public.opd_visits
    FOR INSERT TO authenticated
    WITH CHECK (
        (
            public.has_role('receptionist')
            OR public.has_role('doctor')
            OR public.has_role('store_manager')
        )
        AND recorded_by = (SELECT auth.uid())
    );

DROP POLICY IF EXISTS "Authorized staff can update opd visits" ON public.opd_visits;
CREATE POLICY "Authorized staff can update opd visits" ON public.opd_visits
    FOR UPDATE TO authenticated
    USING (
        public.has_role('receptionist')
        OR public.has_role('doctor')
        OR public.has_role('store_manager')
    )
    WITH CHECK (
        public.has_role('receptionist')
        OR public.has_role('doctor')
        OR public.has_role('store_manager')
    );

DROP POLICY IF EXISTS "Admins can delete opd visits" ON public.opd_visits;
CREATE POLICY "Admins can delete opd visits" ON public.opd_visits
    FOR DELETE TO authenticated
    USING (public.has_role('admin'));

-- 4. Atomic OPD visit + pharma + optical deduction RPC
-- Expected payload JSONB shape:
-- {
--   "warehouse": "Manal" | "Dhuri",
--   "patient": { "name": "...", "phone": "...", "age": 33, "gender": "Male", "address": "..." },
--   "diagnosis": "...",
--   "consultation_fee": 200,
--   "followup_required": false,
--   "followup_date": "2026-12-10" | null,
--   "ot_required": false,
--   "ot_procedure": "..." | null,
--   "which_eye": "..." | null,
--   "ot_billing": 0,
--   "next_of_kin_name": "..." | null,
--   "next_of_kin_mobile": "..." | null,
--   "payment_mode": "Cash" | "UPI",
--   "medicines": [{ "name": "...", "qty": 1, "expiry": "2027-02-28" | null, "unit_price": 60, "line_total": 60 }],
--   "opticals": [{ "product_code": "...", "qty": 1, "sale_amount": 500, "tax_rate": 5 }]
-- }
CREATE OR REPLACE FUNCTION public.submit_opd_visit(payload JSONB)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_user_id UUID;
    v_warehouse TEXT;
    v_patient_name TEXT;
    v_patient_phone TEXT;
    v_patient_age INTEGER;
    v_patient_gender TEXT;
    v_patient_address TEXT;
    v_patient_id UUID;
    v_diagnosis TEXT;
    v_consultation_fee NUMERIC;
    v_ot_billing NUMERIC;
    v_medicine_total NUMERIC := 0;
    v_optical_total NUMERIC := 0;
    v_total_billing NUMERIC := 0;
    v_followup_required BOOLEAN;
    v_followup_date DATE;
    v_ot_required BOOLEAN;
    v_ot_procedure TEXT;
    v_which_eye TEXT;
    v_next_of_kin_name TEXT;
    v_next_of_kin_mobile TEXT;
    v_payment_mode TEXT;
    v_medicines JSONB;
    v_opticals JSONB;
    v_transaction_id UUID;
    v_visit_id UUID;
    v_med JSONB;
    v_med_name TEXT;
    v_med_qty INTEGER;
    v_med_expiry DATE;
    v_med_unit_price NUMERIC;
    v_med_line_total NUMERIC;
    v_opt JSONB;
    v_opt_code TEXT;
    v_opt_qty INTEGER;
    v_opt_amount NUMERIC;
    v_opt_tax NUMERIC;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF NOT (
        public.has_role('receptionist')
        OR public.has_role('doctor')
        OR public.has_role('store_manager')
    ) THEN
        RAISE EXCEPTION 'Not authorized to submit OPD visits';
    END IF;

    v_warehouse := COALESCE(NULLIF(TRIM(payload->>'warehouse'), ''), 'Manal');
    IF v_warehouse NOT IN ('Dhuri', 'Manal') THEN
        RAISE EXCEPTION 'Invalid warehouse: %', v_warehouse;
    END IF;

    v_patient_name := NULLIF(TRIM(payload->'patient'->>'name'), '');
    v_patient_phone := NULLIF(TRIM(payload->'patient'->>'phone'), '');
    IF v_patient_name IS NULL OR v_patient_phone IS NULL THEN
        RAISE EXCEPTION 'Patient name and phone are required';
    END IF;

    v_patient_age := NULLIF(TRIM(payload->'patient'->>'age'), '')::INTEGER;
    v_patient_gender := NULLIF(TRIM(payload->'patient'->>'gender'), '');
    v_patient_address := NULLIF(TRIM(payload->'patient'->>'address'), '');

    v_diagnosis := NULLIF(TRIM(payload->>'diagnosis'), '');
    v_consultation_fee := COALESCE(NULLIF(TRIM(payload->>'consultation_fee'), '')::NUMERIC, 0);
    v_ot_required := COALESCE((payload->>'ot_required')::BOOLEAN, FALSE);
    v_ot_billing := CASE
        WHEN v_ot_required THEN COALESCE(NULLIF(TRIM(payload->>'ot_billing'), '')::NUMERIC, 0)
        ELSE 0
    END;

    IF v_consultation_fee < 0 OR v_ot_billing < 0 THEN
        RAISE EXCEPTION 'Billing amounts cannot be negative';
    END IF;

    v_followup_required := COALESCE((payload->>'followup_required')::BOOLEAN, FALSE);
    v_followup_date := CASE
        WHEN v_followup_required THEN NULLIF(TRIM(payload->>'followup_date'), '')::DATE
        ELSE NULL
    END;

    v_ot_procedure := CASE WHEN v_ot_required THEN NULLIF(TRIM(payload->>'ot_procedure'), '') ELSE NULL END;
    v_which_eye := CASE WHEN v_ot_required THEN NULLIF(TRIM(payload->>'which_eye'), '') ELSE NULL END;
    v_next_of_kin_name := CASE WHEN v_ot_required THEN NULLIF(TRIM(payload->>'next_of_kin_name'), '') ELSE NULL END;
    v_next_of_kin_mobile := CASE WHEN v_ot_required THEN NULLIF(TRIM(payload->>'next_of_kin_mobile'), '') ELSE NULL END;

    v_payment_mode := COALESCE(NULLIF(TRIM(payload->>'payment_mode'), ''), 'Cash');
    IF v_payment_mode NOT IN ('Cash', 'UPI') THEN
        RAISE EXCEPTION 'Invalid payment mode: %', v_payment_mode;
    END IF;

    v_medicines := COALESCE(payload->'medicines', '[]'::jsonb);
    v_opticals := COALESCE(payload->'opticals', '[]'::jsonb);
    IF jsonb_typeof(v_medicines) <> 'array' OR jsonb_typeof(v_opticals) <> 'array' THEN
        RAISE EXCEPTION 'medicines and opticals must be JSON arrays';
    END IF;

    -- Upsert patient by unique phone
    INSERT INTO public.patients (name, phone, age, gender, address)
    VALUES (v_patient_name, v_patient_phone, v_patient_age, v_patient_gender, v_patient_address)
    ON CONFLICT (phone) DO UPDATE SET
        name = EXCLUDED.name,
        age = COALESCE(EXCLUDED.age, public.patients.age),
        gender = COALESCE(EXCLUDED.gender, public.patients.gender),
        address = COALESCE(EXCLUDED.address, public.patients.address)
    RETURNING patient_id INTO v_patient_id;

    -- Pre-compute server-side totals from line items
    FOR v_med IN SELECT * FROM jsonb_array_elements(v_medicines) LOOP
        v_med_name := NULLIF(TRIM(v_med->>'name'), '');
        v_med_qty := COALESCE(NULLIF(TRIM(v_med->>'qty'), '')::INTEGER, 0);
        IF v_med_name IS NULL OR v_med_qty <= 0 THEN
            RAISE EXCEPTION 'Each medicine must have a name and positive quantity';
        END IF;
        v_med_unit_price := COALESCE(NULLIF(TRIM(v_med->>'unit_price'), '')::NUMERIC, 0);
        v_med_line_total := COALESCE(
            NULLIF(TRIM(v_med->>'line_total'), '')::NUMERIC,
            v_med_qty * v_med_unit_price
        );
        IF v_med_unit_price < 0 OR v_med_line_total < 0 THEN
            RAISE EXCEPTION 'Medicine prices cannot be negative';
        END IF;
        v_medicine_total := v_medicine_total + v_med_line_total;
    END LOOP;

    FOR v_opt IN SELECT * FROM jsonb_array_elements(v_opticals) LOOP
        v_opt_code := NULLIF(TRIM(v_opt->>'product_code'), '');
        v_opt_qty := COALESCE(NULLIF(TRIM(v_opt->>'qty'), '')::INTEGER, 0);
        v_opt_amount := COALESCE(NULLIF(TRIM(v_opt->>'sale_amount'), '')::NUMERIC, 0);
        v_opt_tax := COALESCE(NULLIF(TRIM(v_opt->>'tax_rate'), '')::NUMERIC, 5);
        IF v_opt_code IS NULL OR v_opt_qty <= 0 OR v_opt_amount < 0 OR v_opt_tax NOT IN (5, 12) THEN
            RAISE EXCEPTION 'Invalid optical line item for %', COALESCE(v_opt_code, 'unknown SKU');
        END IF;
        v_optical_total := v_optical_total + v_opt_amount;
    END LOOP;

    IF jsonb_array_length(v_opticals) > 0 THEN
        v_transaction_id := gen_random_uuid();
    END IF;

    v_total_billing := v_consultation_fee + v_medicine_total + v_optical_total + v_ot_billing;

    INSERT INTO public.opd_visits (
        patient_id,
        warehouse,
        diagnosis,
        consultation_fee,
        medicine_total,
        optical_total,
        ot_billing,
        total_billing,
        followup_required,
        followup_date,
        ot_required,
        ot_procedure,
        which_eye,
        next_of_kin_name,
        next_of_kin_mobile,
        medicine_items,
        optical_items,
        transaction_id,
        recorded_by
    ) VALUES (
        v_patient_id,
        v_warehouse,
        v_diagnosis,
        v_consultation_fee,
        v_medicine_total,
        v_optical_total,
        v_ot_billing,
        v_total_billing,
        v_followup_required,
        v_followup_date,
        v_ot_required,
        v_ot_procedure,
        v_which_eye,
        v_next_of_kin_name,
        v_next_of_kin_mobile,
        v_medicines,
        v_opticals,
        v_transaction_id,
        v_user_id
    )
    RETURNING visit_id INTO v_visit_id;

    -- Record pharmacy deductions
    FOR v_med IN SELECT * FROM jsonb_array_elements(v_medicines) LOOP
        v_med_name := TRIM(v_med->>'name');
        v_med_qty := (v_med->>'qty')::INTEGER;
        v_med_expiry := NULLIF(TRIM(v_med->>'expiry'), '')::DATE;
        v_med_unit_price := NULLIF(TRIM(v_med->>'unit_price'), '')::NUMERIC;
        v_med_line_total := COALESCE(
            NULLIF(TRIM(v_med->>'line_total'), '')::NUMERIC,
            CASE WHEN v_med_unit_price IS NOT NULL THEN v_med_qty * v_med_unit_price ELSE NULL END
        );

        INSERT INTO public.pharma_stock_entries (
            warehouse,
            operation,
            product_name,
            expiry,
            quantity_delta,
            unit_price,
            amount,
            patient_name,
            opd_visit_id,
            recorded_by
        ) VALUES (
            v_warehouse,
            'Auto-Deduct',
            v_med_name,
            v_med_expiry,
            -ABS(v_med_qty),
            v_med_unit_price,
            v_med_line_total,
            v_patient_name,
            v_visit_id,
            v_user_id
        );
    END LOOP;

    -- Record optical sales (on_sale_insert trigger deducts stock from products for (product_code, warehouse))
    FOR v_opt IN SELECT * FROM jsonb_array_elements(v_opticals) LOOP
        v_opt_code := TRIM(v_opt->>'product_code');
        v_opt_qty := (v_opt->>'qty')::INTEGER;
        v_opt_amount := COALESCE(NULLIF(TRIM(v_opt->>'sale_amount'), '')::NUMERIC, 0);
        v_opt_tax := COALESCE(NULLIF(TRIM(v_opt->>'tax_rate'), '')::NUMERIC, 5);

        INSERT INTO public.sales (
            product_code,
            warehouse,
            quantity,
            payment_mode,
            sale_amount,
            tax_rate,
            recorded_by,
            patient_id,
            transaction_id
        ) VALUES (
            v_opt_code,
            v_warehouse,
            v_opt_qty,
            v_payment_mode,
            v_opt_amount,
            v_opt_tax,
            v_user_id,
            v_patient_id,
            v_transaction_id
        );
    END LOOP;

    RETURN v_visit_id;
END;
$$;

-- 5. Harden grants (anon has zero access)
REVOKE ALL ON TABLE public.opd_visits FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.opd_visits TO authenticated;

REVOKE EXECUTE ON FUNCTION public.submit_opd_visit(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_opd_visit(JSONB) TO authenticated;
