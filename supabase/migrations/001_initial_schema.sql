-- Sakthi Digital Flex — Complete Supabase PostgreSQL Schema & Row Level Security (RLS)
-- Run this migration in your Supabase SQL Editor or via `supabase db push`.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. User Profiles (linked 1:1 to auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL DEFAULT '',
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Shop Settings (1 row per authenticated shop account)
CREATE TABLE IF NOT EXISTS public.shop_settings (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  demo boolean NOT NULL DEFAULT true,
  shop text NOT NULL DEFAULT 'Sakthi Digital Flex',
  owner text NOT NULL DEFAULT 'Admin',
  phone text NOT NULL DEFAULT '',
  whatsapp text NOT NULL DEFAULT '',
  alt text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  pin text NOT NULL DEFAULT '',
  instagram text NOT NULL DEFAULT '',
  prefix text NOT NULL DEFAULT 'S.No',
  next_invoice_no integer NOT NULL DEFAULT 1 CHECK (next_invoice_no >= 1),
  terms text NOT NULL DEFAULT '',
  print_size text NOT NULL DEFAULT 'a4' CHECK (print_size IN ('a4', 'a5', 't80')),
  upi_id text NOT NULL DEFAULT '',
  upi_name text NOT NULL DEFAULT '',
  logo_url text,
  logo_public_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Customers
CREATE TABLE IF NOT EXISTS public.customers (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customers_user_idx ON public.customers(user_id, sort_order, id);

-- 4. Products & Services
CREATE TABLE IF NOT EXISTS public.products (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  name text NOT NULL,
  rate double precision NOT NULL DEFAULT 0 CHECK (rate >= 0),
  unit text NOT NULL DEFAULT 'Sq.ft'
);
CREATE INDEX IF NOT EXISTS products_user_idx ON public.products(user_id, sort_order, id);

-- 5. Invoices
CREATE TABLE IF NOT EXISTS public.invoices (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  invoice_code text NOT NULL,
  no integer NOT NULL CHECK (no >= 0),
  date text NOT NULL,
  ts text NOT NULL,
  delivery text,
  customer text NOT NULL,
  phone text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal double precision NOT NULL DEFAULT 0,
  discount double precision NOT NULL DEFAULT 0,
  charges double precision NOT NULL DEFAULT 0,
  total double precision NOT NULL DEFAULT 0,
  advance double precision,
  paid double precision NOT NULL DEFAULT 0,
  balance double precision NOT NULL DEFAULT 0,
  method text NOT NULL DEFAULT 'Cash',
  status text NOT NULL DEFAULT 'Completed' CHECK (status IN ('Completed', 'Cancelled')),
  cancelled_at text,
  cancelled_by text,
  cancel_reason text,
  edited text,
  disc_adj jsonb,
  CONSTRAINT invoices_user_code_unique UNIQUE (user_id, invoice_code)
);
CREATE INDEX IF NOT EXISTS invoices_user_idx ON public.invoices(user_id, no, id);
CREATE INDEX IF NOT EXISTS invoices_user_date_no_idx ON public.invoices(user_id, date DESC, no DESC);
CREATE INDEX IF NOT EXISTS invoices_user_status_idx ON public.invoices(user_id, status);

-- 6. Payments
CREATE TABLE IF NOT EXISTS public.payments (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  payment_code text NOT NULL,
  date text NOT NULL,
  ts text NOT NULL,
  invoice text NOT NULL,
  customer text NOT NULL,
  amount double precision NOT NULL DEFAULT 0 CHECK (amount >= 0),
  method text NOT NULL DEFAULT 'Cash',
  adv boolean NOT NULL DEFAULT false,
  by text,
  CONSTRAINT payments_user_code_unique UNIQUE (user_id, payment_code)
);
CREATE INDEX IF NOT EXISTS payments_user_idx ON public.payments(user_id, id);

-- 7. Job Orders
CREATE TABLE IF NOT EXISTS public.job_orders (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  job_code text NOT NULL,
  customer text NOT NULL,
  title text NOT NULL,
  due text NOT NULL DEFAULT '',
  priority text NOT NULL DEFAULT 'Normal',
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Pending',
  created text NOT NULL,
  upd text NOT NULL,
  invoice text,
  CONSTRAINT job_orders_user_code_unique UNIQUE (user_id, job_code)
);
CREATE INDEX IF NOT EXISTS job_orders_user_idx ON public.job_orders(user_id, id);

-- 8. Quotations
CREATE TABLE IF NOT EXISTS public.quotations (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  quote_code text NOT NULL,
  date text NOT NULL,
  customer text NOT NULL,
  amount double precision NOT NULL DEFAULT 0 CHECK (amount >= 0),
  description text NOT NULL DEFAULT '',
  valid text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Draft',
  CONSTRAINT quotations_user_code_unique UNIQUE (user_id, quote_code)
);
CREATE INDEX IF NOT EXISTS quotations_user_idx ON public.quotations(user_id, id);

-- 9. Design Files (stores Cloudinary secure_url and public_id)
CREATE TABLE IF NOT EXISTS public.design_files (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id double precision NOT NULL,
  date text NOT NULL,
  name text NOT NULL,
  customer text NOT NULL DEFAULT '',
  job text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Draft',
  notes text NOT NULL DEFAULT '',
  image_url text,
  public_id text,
  image_width integer,
  image_height integer,
  image_format text,
  bytes integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS design_files_user_idx ON public.design_files(user_id, id);

-- 10. Expenses
CREATE TABLE IF NOT EXISTS public.expenses (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id double precision NOT NULL,
  date text NOT NULL,
  category text NOT NULL DEFAULT 'Other',
  description text NOT NULL DEFAULT '',
  paidto text NOT NULL DEFAULT '',
  amount double precision NOT NULL DEFAULT 0 CHECK (amount >= 0),
  method text NOT NULL DEFAULT 'Cash'
);
CREATE INDEX IF NOT EXISTS expenses_user_idx ON public.expenses(user_id, id);

-- 11. Purchases
CREATE TABLE IF NOT EXISTS public.purchases (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id double precision NOT NULL,
  date text NOT NULL,
  supplier text NOT NULL,
  item text NOT NULL,
  qty double precision NOT NULL DEFAULT 0 CHECK (qty >= 0),
  unit text NOT NULL DEFAULT 'Pcs',
  rate double precision NOT NULL DEFAULT 0 CHECK (rate >= 0),
  paid double precision NOT NULL DEFAULT 0 CHECK (paid >= 0)
);
CREATE INDEX IF NOT EXISTS purchases_user_idx ON public.purchases(user_id, id);

-- 12. Stock Items
CREATE TABLE IF NOT EXISTS public.stock_items (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  name text NOT NULL,
  unit text NOT NULL DEFAULT 'Pcs',
  qty double precision NOT NULL DEFAULT 0 CHECK (qty >= 0),
  min double precision NOT NULL DEFAULT 0 CHECK (min >= 0)
);
CREATE INDEX IF NOT EXISTS stock_items_user_idx ON public.stock_items(user_id, sort_order, id);

-- 13. Staff Members
CREATE TABLE IF NOT EXISTS public.staff_members (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id double precision NOT NULL,
  name text NOT NULL,
  role text NOT NULL,
  phone text NOT NULL DEFAULT '',
  salary double precision NOT NULL DEFAULT 0 CHECK (salary >= 0),
  joined text NOT NULL DEFAULT '',
  login jsonb,
  can_edit boolean NOT NULL DEFAULT false,
  req boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS staff_members_user_idx ON public.staff_members(user_id, id);

-- 14. Notifications
CREATE TABLE IF NOT EXISTS public.notifications (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id double precision NOT NULL,
  ts text NOT NULL,
  by text NOT NULL DEFAULT 'System',
  text text NOT NULL,
  "to" text NOT NULL DEFAULT 'all',
  seen jsonb NOT NULL DEFAULT '{}'::jsonb,
  kind text,
  salary_key text
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON public.notifications(user_id, id);

-- 15. Recycle Bin / Trash Entries
CREATE TABLE IF NOT EXISTS public.trash_entries (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id double precision NOT NULL,
  ts text NOT NULL,
  by text NOT NULL DEFAULT 'Admin',
  label text NOT NULL,
  rem jsonb NOT NULL DEFAULT '{}'::jsonb,
  mods jsonb,
  next_no integer
);
CREATE INDEX IF NOT EXISTS trash_entries_user_idx ON public.trash_entries(user_id, id);

-- ============================================================
-- ROW LEVEL SECURITY (RLS) ON EVERY EXPOSED TABLE
-- ============================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.design_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trash_entries ENABLE ROW LEVEL SECURITY;

-- Profiles policies
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
  ON public.profiles FOR INSERT
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- Workspace table policies (user_id = auth.uid())
DO $$
DECLARE
  tbl text;
  tbls text[] := ARRAY[
    'shop_settings',
    'customers',
    'products',
    'invoices',
    'payments',
    'job_orders',
    'quotations',
    'design_files',
    'expenses',
    'purchases',
    'stock_items',
    'staff_members',
    'notifications',
    'trash_entries'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbls LOOP
    EXECUTE format('DROP POLICY IF EXISTS "%1$s_select_own" ON public.%1$I', tbl);
    EXECUTE format(
      'CREATE POLICY "%1$s_select_own" ON public.%1$I FOR SELECT USING (auth.uid() = user_id)',
      tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS "%1$s_insert_own" ON public.%1$I', tbl);
    EXECUTE format(
      'CREATE POLICY "%1$s_insert_own" ON public.%1$I FOR INSERT WITH CHECK (auth.uid() = user_id)',
      tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS "%1$s_update_own" ON public.%1$I', tbl);
    EXECUTE format(
      'CREATE POLICY "%1$s_update_own" ON public.%1$I FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)',
      tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS "%1$s_delete_own" ON public.%1$I', tbl);
    EXECUTE format(
      'CREATE POLICY "%1$s_delete_own" ON public.%1$I FOR DELETE USING (auth.uid() = user_id)',
      tbl
    );
  END LOOP;
END $$;

-- Auto-create profile row when a new user registers via Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, display_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name')
  )
  ON CONFLICT (id) DO UPDATE
  SET
    email = EXCLUDED.email,
    display_name = COALESCE(EXCLUDED.display_name, public.profiles.display_name),
    updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Atomic workspace save function (SECURITY INVOKER — runs strictly under caller RLS)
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
