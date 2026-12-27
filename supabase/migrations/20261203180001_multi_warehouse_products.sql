-- =============================================================
-- Phase 1 (Task 1 / Issue #4): Multi-Warehouse Support ('Dhuri' | 'Manal')
--
-- Keeps public.products.location for shelf/rack codes (e.g. C7-1) and adds
-- a dedicated warehouse dimension across products, sales, triggers, and void_sale.
-- =============================================================

-- 1. Add warehouse to products (existing rows default to 'Dhuri')
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS warehouse TEXT NOT NULL DEFAULT 'Dhuri';

ALTER TABLE public.products
    DROP CONSTRAINT IF EXISTS products_warehouse_check;

ALTER TABLE public.products
    ADD CONSTRAINT products_warehouse_check CHECK (warehouse IN ('Dhuri', 'Manal'));

-- 2. Add warehouse and quantity to sales (existing rows default to 'Dhuri' / 1)
ALTER TABLE public.sales
    ADD COLUMN IF NOT EXISTS warehouse TEXT NOT NULL DEFAULT 'Dhuri',
    ADD COLUMN IF NOT EXISTS quantity INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.sales
    DROP CONSTRAINT IF EXISTS sales_warehouse_check,
    DROP CONSTRAINT IF EXISTS sales_quantity_positive;

ALTER TABLE public.sales
    ADD CONSTRAINT sales_warehouse_check CHECK (warehouse IN ('Dhuri', 'Manal')),
    ADD CONSTRAINT sales_quantity_positive CHECK (quantity > 0);

-- 3. Switch products PK to (product_code, warehouse) and sales FK to match
ALTER TABLE public.sales
    DROP CONSTRAINT IF EXISTS sales_product_code_fkey,
    DROP CONSTRAINT IF EXISTS sales_product_warehouse_fkey;

ALTER TABLE public.products
    DROP CONSTRAINT IF EXISTS products_pkey;

ALTER TABLE public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (product_code, warehouse);

ALTER TABLE public.sales
    ADD CONSTRAINT sales_product_warehouse_fkey
    FOREIGN KEY (product_code, warehouse)
    REFERENCES public.products(product_code, warehouse);

-- 4. Indexes for warehouse filtering and composite FK lookups
CREATE INDEX IF NOT EXISTS products_warehouse_idx
    ON public.products (warehouse);

CREATE INDEX IF NOT EXISTS sales_product_warehouse_idx
    ON public.sales (product_code, warehouse);

-- 5. Update stock triggers and void_sale RPC to respect warehouse and quantity
CREATE OR REPLACE FUNCTION public.deduct_inventory_on_sale()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
    UPDATE public.products
    SET stock = stock - NEW.quantity
    WHERE product_code = NEW.product_code
      AND warehouse = NEW.warehouse;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Product % not found in warehouse %', NEW.product_code, NEW.warehouse;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_inventory_on_sale_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
    IF OLD.is_voided = FALSE THEN
        UPDATE public.products
        SET stock = stock + OLD.quantity
        WHERE product_code = OLD.product_code
          AND warehouse = OLD.warehouse;
    END IF;
    RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.void_sale(target_sale_id UUID, admin_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_product_code TEXT;
    v_warehouse TEXT;
    v_quantity INTEGER;
    v_is_already_voided BOOLEAN;
BEGIN
    IF NOT public.has_role('store_manager') THEN
        RAISE EXCEPTION 'Not authorized to void sales';
    END IF;

    SELECT product_code, warehouse, quantity, is_voided
    INTO v_product_code, v_warehouse, v_quantity, v_is_already_voided
    FROM public.sales
    WHERE sale_id = target_sale_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sale not found';
    END IF;

    IF v_is_already_voided THEN
        RAISE EXCEPTION 'Sale is already voided';
    END IF;

    UPDATE public.sales
    SET is_voided = TRUE,
        voided_at = now(),
        voided_by = admin_user_id
    WHERE sale_id = target_sale_id;

    UPDATE public.products
    SET stock = stock + v_quantity
    WHERE product_code = v_product_code
      AND warehouse = v_warehouse;
END;
$$;

-- Preserve hardened grants (anon has zero access; trigger functions not directly callable)
REVOKE EXECUTE ON FUNCTION public.deduct_inventory_on_sale() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.restore_inventory_on_sale_delete() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.void_sale(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_sale(UUID, UUID) TO authenticated;
