-- Incremental migration: Add bill cancellation status & query indexes to public.invoices
-- Safe to run on an existing Supabase project that already ran 001_initial_schema.sql.

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Completed'
    CHECK (status IN ('Completed', 'Cancelled'));

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS cancelled_at text;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS cancelled_by text;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS cancel_reason text;

CREATE INDEX IF NOT EXISTS invoices_user_date_no_idx
  ON public.invoices(user_id, date DESC, no DESC);

CREATE INDEX IF NOT EXISTS invoices_user_status_idx
  ON public.invoices(user_id, status);

-- Update atomic save_user_workspace RPC to persist invoice status & cancellation audit fields
CREATE OR REPLACE FUNCTION public.save_user_workspace(p_workspace jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_settings jsonb := COALESCE(p_workspace -> 'settings', '{}'::jsonb);
  v_print_size text := COALESCE(v_settings ->> 'printSize', 'a4');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required';
  END IF;

  IF v_print_size NOT IN ('a4', 'a5', 't80') THEN
    v_print_size := 'a4';
  END IF;

  INSERT INTO public.shop_settings (
    user_id, demo, shop, owner, phone, whatsapp, alt, address, pin,
    instagram, prefix, next_invoice_no, terms, print_size, upi_id, upi_name,
    logo_url, logo_public_id, updated_at
  )
  VALUES (
    v_uid,
    COALESCE((p_workspace ->> 'demo')::boolean, false),
    COALESCE(NULLIF(v_settings ->> 'shop', ''), 'Sakthi Digital Flex'),
    COALESCE(NULLIF(v_settings ->> 'owner', ''), 'Admin'),
    COALESCE(v_settings ->> 'phone', ''),
    COALESCE(v_settings ->> 'whatsapp', ''),
    COALESCE(v_settings ->> 'alt', ''),
    COALESCE(v_settings ->> 'address', ''),
    COALESCE(v_settings ->> 'pin', ''),
    COALESCE(v_settings ->> 'instagram', ''),
    COALESCE(NULLIF(v_settings ->> 'prefix', ''), 'S.No'),
    GREATEST(1, COALESCE((v_settings ->> 'next')::integer, 1)),
    COALESCE(v_settings ->> 'terms', ''),
    v_print_size,
    COALESCE(v_settings ->> 'upiId', ''),
    COALESCE(v_settings ->> 'upiName', ''),
    NULLIF(v_settings ->> 'logoUrl', ''),
    NULLIF(v_settings ->> 'logoPublicId', ''),
    now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    demo = EXCLUDED.demo,
    shop = EXCLUDED.shop,
    owner = EXCLUDED.owner,
    phone = EXCLUDED.phone,
    whatsapp = EXCLUDED.whatsapp,
    alt = EXCLUDED.alt,
    address = EXCLUDED.address,
    pin = EXCLUDED.pin,
    instagram = EXCLUDED.instagram,
    prefix = EXCLUDED.prefix,
    next_invoice_no = EXCLUDED.next_invoice_no,
    terms = EXCLUDED.terms,
    print_size = EXCLUDED.print_size,
    upi_id = EXCLUDED.upi_id,
    upi_name = EXCLUDED.upi_name,
    logo_url = EXCLUDED.logo_url,
    logo_public_id = EXCLUDED.logo_public_id,
    updated_at = now();

  DELETE FROM public.customers WHERE user_id = v_uid;
  INSERT INTO public.customers (user_id, sort_order, name, phone, address)
  SELECT
    v_uid,
    (elem.ordinality - 1)::integer,
    COALESCE(elem.val ->> 'name', ''),
    COALESCE(elem.val ->> 'phone', ''),
    COALESCE(elem.val ->> 'address', '')
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'customers', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ordinality);

  DELETE FROM public.products WHERE user_id = v_uid;
  INSERT INTO public.products (user_id, sort_order, name, rate, unit)
  SELECT
    v_uid,
    (elem.ordinality - 1)::integer,
    COALESCE(elem.val ->> 'name', ''),
    GREATEST(0, COALESCE((elem.val ->> 'rate')::double precision, 0)),
    COALESCE(NULLIF(elem.val ->> 'unit', ''), 'Sq.ft')
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'products', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ordinality);

  DELETE FROM public.invoices WHERE user_id = v_uid;
  INSERT INTO public.invoices (
    user_id, invoice_code, no, date, ts, delivery, customer, phone, address,
    items, subtotal, discount, charges, total, advance, paid, balance, method,
    status, cancelled_at, cancelled_by, cancel_reason, edited, disc_adj
  )
  SELECT
    v_uid,
    COALESCE(elem.val ->> 'id', ''),
    GREATEST(0, COALESCE((elem.val ->> 'no')::integer, 0)),
    COALESCE(elem.val ->> 'date', ''),
    COALESCE(elem.val ->> 'ts', now()::text),
    NULLIF(elem.val ->> 'delivery', ''),
    COALESCE(elem.val ->> 'customer', ''),
    COALESCE(elem.val ->> 'phone', ''),
    COALESCE(elem.val ->> 'address', ''),
    COALESCE(elem.val -> 'items', '[]'::jsonb),
    COALESCE((elem.val ->> 'subtotal')::double precision, 0),
    COALESCE((elem.val ->> 'discount')::double precision, 0),
    COALESCE((elem.val ->> 'charges')::double precision, 0),
    COALESCE((elem.val ->> 'total')::double precision, 0),
    CASE WHEN elem.val ? 'advance' AND elem.val ->> 'advance' IS NOT NULL THEN (elem.val ->> 'advance')::double precision ELSE NULL END,
    COALESCE((elem.val ->> 'paid')::double precision, 0),
    COALESCE((elem.val ->> 'balance')::double precision, 0),
    COALESCE(NULLIF(elem.val ->> 'method', ''), 'Cash'),
    CASE WHEN elem.val ->> 'status' = 'Cancelled' THEN 'Cancelled' ELSE 'Completed' END,
    NULLIF(elem.val ->> 'cancelledAt', ''),
    NULLIF(elem.val ->> 'cancelledBy', ''),
    NULLIF(elem.val ->> 'cancelReason', ''),
    NULLIF(elem.val ->> 'edited', ''),
    CASE WHEN elem.val ? 'discAdj' THEN elem.val -> 'discAdj' ELSE NULL END
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'invoices', '[]'::jsonb)) AS elem(val);

  DELETE FROM public.payments WHERE user_id = v_uid;
  INSERT INTO public.payments (user_id, payment_code, date, ts, invoice, customer, amount, method, adv, by)
  SELECT
    v_uid,
    COALESCE(elem.val ->> 'id', ''),
    COALESCE(elem.val ->> 'date', ''),
    COALESCE(elem.val ->> 'ts', now()::text),
    COALESCE(elem.val ->> 'invoice', ''),
    COALESCE(elem.val ->> 'customer', ''),
    GREATEST(0, COALESCE((elem.val ->> 'amount')::double precision, 0)),
    COALESCE(NULLIF(elem.val ->> 'method', ''), 'Cash'),
    COALESCE((elem.val ->> 'adv')::boolean, false),
    NULLIF(elem.val ->> 'by', '')
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'payments', '[]'::jsonb)) AS elem(val);

  DELETE FROM public.job_orders WHERE user_id = v_uid;
  INSERT INTO public.job_orders (user_id, job_code, customer, title, due, priority, description, status, created, upd, invoice)
  SELECT
    v_uid,
    COALESCE(elem.val ->> 'id', ''),
    COALESCE(elem.val ->> 'customer', ''),
    COALESCE(elem.val ->> 'title', ''),
    COALESCE(elem.val ->> 'due', ''),
    COALESCE(NULLIF(elem.val ->> 'priority', ''), 'Normal'),
    COALESCE(elem.val ->> 'description', ''),
    COALESCE(NULLIF(elem.val ->> 'status', ''), 'Pending'),
    COALESCE(elem.val ->> 'created', ''),
    COALESCE(elem.val ->> 'upd', ''),
    NULLIF(elem.val ->> 'invoice', '')
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'jobs', '[]'::jsonb)) AS elem(val);

  DELETE FROM public.quotations WHERE user_id = v_uid;
  INSERT INTO public.quotations (user_id, quote_code, date, customer, amount, description, valid, status)
  SELECT
    v_uid,
    COALESCE(elem.val ->> 'id', ''),
    COALESCE(elem.val ->> 'date', ''),
    COALESCE(elem.val ->> 'customer', ''),
    GREATEST(0, COALESCE((elem.val ->> 'amount')::double precision, 0)),
    COALESCE(elem.val ->> 'description', ''),
    COALESCE(elem.val ->> 'valid', ''),
    COALESCE(NULLIF(elem.val ->> 'status', ''), 'Draft')
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'quotes', '[]'::jsonb)) AS elem(val);

  DELETE FROM public.design_files WHERE user_id = v_uid;
  INSERT INTO public.design_files (
    user_id, client_id, date, name, customer, job, status, notes,
    image_url, public_id, image_width, image_height, image_format, bytes
  )
  SELECT
    v_uid,
    COALESCE((elem.val ->> 'id')::double precision, 0),
    COALESCE(elem.val ->> 'date', ''),
    COALESCE(elem.val ->> 'name', ''),
    COALESCE(elem.val ->> 'customer', ''),
    COALESCE(elem.val ->> 'job', ''),
    COALESCE(NULLIF(elem.val ->> 'status', ''), 'Draft'),
    COALESCE(elem.val ->> 'notes', ''),
    NULLIF(elem.val ->> 'imageUrl', ''),
    NULLIF(elem.val ->> 'publicId', ''),
    CASE WHEN elem.val ? 'imageWidth' AND elem.val ->> 'imageWidth' IS NOT NULL THEN ROUND((elem.val ->> 'imageWidth')::numeric)::integer ELSE NULL END,
    CASE WHEN elem.val ? 'imageHeight' AND elem.val ->> 'imageHeight' IS NOT NULL THEN ROUND((elem.val ->> 'imageHeight')::numeric)::integer ELSE NULL END,
    NULLIF(elem.val ->> 'imageFormat', ''),
    CASE WHEN elem.val ? 'bytes' AND elem.val ->> 'bytes' IS NOT NULL THEN ROUND((elem.val ->> 'bytes')::numeric)::integer ELSE NULL END
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'designs', '[]'::jsonb)) AS elem(val);

  DELETE FROM public.expenses WHERE user_id = v_uid;
  INSERT INTO public.expenses (user_id, client_id, date, category, description, paidto, amount, method)
  SELECT
    v_uid,
    COALESCE((elem.val ->> 'id')::double precision, 0),
    COALESCE(elem.val ->> 'date', ''),
    COALESCE(NULLIF(elem.val ->> 'category', ''), 'Other'),
    COALESCE(elem.val ->> 'description', ''),
    COALESCE(elem.val ->> 'paidto', ''),
    GREATEST(0, COALESCE((elem.val ->> 'amount')::double precision, 0)),
    COALESCE(NULLIF(elem.val ->> 'method', ''), 'Cash')
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'expenses', '[]'::jsonb)) AS elem(val);

  DELETE FROM public.purchases WHERE user_id = v_uid;
  INSERT INTO public.purchases (user_id, client_id, date, supplier, item, qty, unit, rate, paid)
  SELECT
    v_uid,
    COALESCE((elem.val ->> 'id')::double precision, 0),
    COALESCE(elem.val ->> 'date', ''),
    COALESCE(elem.val ->> 'supplier', ''),
    COALESCE(elem.val ->> 'item', ''),
    GREATEST(0, COALESCE((elem.val ->> 'qty')::double precision, 0)),
    COALESCE(NULLIF(elem.val ->> 'unit', ''), 'Pcs'),
    GREATEST(0, COALESCE((elem.val ->> 'rate')::double precision, 0)),
    GREATEST(0, COALESCE((elem.val ->> 'paid')::double precision, 0))
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'purchases', '[]'::jsonb)) AS elem(val);

  DELETE FROM public.stock_items WHERE user_id = v_uid;
  INSERT INTO public.stock_items (user_id, sort_order, name, unit, qty, min)
  SELECT
    v_uid,
    (elem.ordinality - 1)::integer,
    COALESCE(elem.val ->> 'name', ''),
    COALESCE(NULLIF(elem.val ->> 'unit', ''), 'Pcs'),
    GREATEST(0, COALESCE((elem.val ->> 'qty')::double precision, 0)),
    GREATEST(0, COALESCE((elem.val ->> 'min')::double precision, 0))
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'stock', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ordinality);

  DELETE FROM public.staff_members WHERE user_id = v_uid;
  INSERT INTO public.staff_members (user_id, client_id, name, role, phone, salary, joined, login, can_edit, req)
  SELECT
    v_uid,
    COALESCE((elem.val ->> 'id')::double precision, 0),
    COALESCE(elem.val ->> 'name', ''),
    COALESCE(elem.val ->> 'role', ''),
    COALESCE(elem.val ->> 'phone', ''),
    GREATEST(0, COALESCE((elem.val ->> 'salary')::double precision, 0)),
    COALESCE(elem.val ->> 'joined', ''),
    CASE WHEN elem.val ? 'login' THEN elem.val -> 'login' ELSE NULL END,
    COALESCE((elem.val ->> 'canEdit')::boolean, false),
    COALESCE((elem.val ->> 'req')::boolean, false)
  FROM jsonb_array_elements(COALESCE(p_workspace -> 'staff', '[]'::jsonb)) AS elem(val);

  DELETE FROM public.notifications WHERE user_id = v_uid;
  INSERT INTO public.notifications (user_id, client_id, ts, by, text, "to", seen, kind, salary_key)
  SELECT
    v_uid,
    COALESCE((elem.val ->> 'id')::double precision, 0),
    COALESCE(elem.val ->> 'ts', now()::text),
    COALESCE(NULLIF(elem.val ->> 'by', ''), 'System'),
    COALESCE(elem.val ->> 'text', ''),
    COALESCE(NULLIF(elem.val ->> 'to', ''), 'all'),
    COALESCE(elem.val -> 'seen', '{}'::jsonb),
    NULLIF(elem.val ->> 'kind', ''),
    NULLIF(elem.val ->> 'salaryKey', '')
  FROM (
    SELECT val FROM jsonb_array_elements(COALESCE(p_workspace -> 'notifs', '[]'::jsonb)) AS val LIMIT 100
  ) AS elem;

  DELETE FROM public.trash_entries WHERE user_id = v_uid;
  INSERT INTO public.trash_entries (user_id, client_id, ts, by, label, rem, mods, next_no)
  SELECT
    v_uid,
    COALESCE((elem.val ->> 'id')::double precision, 0),
    COALESCE(elem.val ->> 'ts', now()::text),
    COALESCE(NULLIF(elem.val ->> 'by', ''), 'Admin'),
    COALESCE(NULLIF(elem.val ->> 'label', ''), 'Item'),
    COALESCE(elem.val -> 'rem', '{}'::jsonb),
    CASE WHEN elem.val ? 'mods' THEN elem.val -> 'mods' ELSE NULL END,
    CASE WHEN elem.val ? 'next' AND elem.val ->> 'next' IS NOT NULL THEN (elem.val ->> 'next')::integer ELSE NULL END
  FROM (
    SELECT val FROM jsonb_array_elements(COALESCE(p_workspace -> 'trash', '[]'::jsonb)) AS val LIMIT 60
  ) AS elem;
END;
$$;
