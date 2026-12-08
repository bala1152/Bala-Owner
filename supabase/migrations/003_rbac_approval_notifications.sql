-- Sakthi Digital Flex — Role Management, Manager Approval & Real-Time Notifications
-- Run this migration in your Supabase SQL Editor AFTER 001_initial_schema.sql and 002_invoice_status.sql.

-- 1. Extend existing public.profiles table with role, approval status, and permissions
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS full_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'Executive',
  ADD COLUMN IF NOT EXISTS requested_role text NOT NULL DEFAULT 'Executive',
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'Pending',
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS can_edit_customers boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_edit_products boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_cancel_bills boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- Backfill full_name from display_name or email where empty
UPDATE public.profiles
SET full_name = COALESCE(NULLIF(trim(display_name), ''), NULLIF(split_part(email, '@', 1), ''), 'User')
WHERE trim(COALESCE(full_name, '')) = '';

-- Enforce strict CHECK constraints on role, requested_role, and approval_status
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_role_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_role_check CHECK (role IN ('Manager', 'Executive'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_requested_role_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_requested_role_check CHECK (requested_role IN ('Manager', 'Executive'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_approval_status_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_approval_status_check CHECK (
        approval_status IN ('Pending', 'Approved', 'Rejected', 'Suspended')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS profiles_role_status_idx
  ON public.profiles(role, approval_status);
CREATE INDEX IF NOT EXISTS profiles_created_idx
  ON public.profiles(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS profiles_email_lower_idx
  ON public.profiles(lower(email)) WHERE email <> '';

-- 2. Security-definer helper functions to avoid RLS recursion
CREATE OR REPLACE FUNCTION public.is_approved_manager(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = p_uid
      AND role = 'Manager'
      AND approval_status = 'Approved'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_approved_user(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = p_uid
      AND approval_status = 'Approved'
  );
$$;

-- 3. Trigger preventing users from ever modifying their own role, approval_status, or permissions
CREATE OR REPLACE FUNCTION public.protect_profile_role_and_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_actor uuid := auth.uid();
BEGIN
  -- Allow server-side service_role / postgres superuser migrations & admin provisioning
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin') THEN
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- Check if any privileged field changed
  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.requested_role IS DISTINCT FROM OLD.requested_role
     OR NEW.approval_status IS DISTINCT FROM OLD.approval_status
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
     OR NEW.can_edit_customers IS DISTINCT FROM OLD.can_edit_customers
     OR NEW.can_edit_products IS DISTINCT FROM OLD.can_edit_products
     OR NEW.can_cancel_bills IS DISTINCT FROM OLD.can_cancel_bills
  THEN
    -- Block self-modification of privileged fields even for Managers
    IF v_actor IS NULL OR v_actor = OLD.id THEN
      RAISE EXCEPTION 'Forbidden: You cannot modify your own role, approval status, or permissions.';
    END IF;

    -- Require caller to be an Approved Manager
    IF NOT public.is_approved_manager(v_actor) THEN
      RAISE EXCEPTION 'Forbidden: Only an authorized Manager can update roles or approval status.';
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_role_and_status ON public.profiles;
CREATE TRIGGER trg_protect_profile_role_and_status
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_role_and_status();

-- 4. Harden handle_new_user trigger: NEVER self-grant Manager role from signup metadata
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'name'), ''),
    NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'User'
  );
  v_req_role text := CASE
    WHEN NEW.raw_user_meta_data ->> 'requested_role' = 'Manager' THEN 'Manager'
    ELSE 'Executive'
  END;
BEGIN
  INSERT INTO public.profiles (
    id, email, display_name, full_name, role, requested_role, approval_status
  )
  VALUES (
    NEW.id,
    lower(COALESCE(NEW.email, '')),
    v_name,
    v_name,
    'Executive',
    v_req_role,
    'Pending'
  )
  ON CONFLICT (id) DO UPDATE
  SET
    email = EXCLUDED.email,
    display_name = COALESCE(NULLIF(public.profiles.display_name, ''), EXCLUDED.display_name),
    full_name = COALESCE(NULLIF(public.profiles.full_name, ''), EXCLUDED.full_name),
    updated_at = now();
  RETURN NEW;
END;
$$;

-- 5. Hardened RLS policies on public.profiles
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id OR public.is_approved_manager(auth.uid()));

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
  ON public.profiles FOR INSERT
  WITH CHECK (
    auth.uid() = id
    AND role = 'Executive'
    AND approval_status = 'Pending'
  );

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id OR public.is_approved_manager(auth.uid()))
  WITH CHECK (auth.uid() = id OR public.is_approved_manager(auth.uid()));

-- 6. Real-Time Account & Approval Notifications table
-- Kept separate from legacy public.notifications workspace log so save_user_workspace never clears alerts.
CREATE TABLE IF NOT EXISTS public.app_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  title text NOT NULL,
  message text NOT NULL,
  notification_type text NOT NULL CHECK (
    notification_type IN (
      'registration_request',
      'account_approved',
      'account_rejected',
      'account_suspended',
      'account_activated',
      'permissions_updated',
      'system'
    )
  ),
  is_read boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS app_notifications_recipient_idx
  ON public.app_notifications(recipient_id, is_read, created_at DESC);

ALTER TABLE public.app_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own app_notifications" ON public.app_notifications;
CREATE POLICY "Users can view own app_notifications"
  ON public.app_notifications FOR SELECT
  USING (auth.uid() = recipient_id);

DROP POLICY IF EXISTS "Users can update own app_notifications" ON public.app_notifications;
CREATE POLICY "Users can update own app_notifications"
  ON public.app_notifications FOR UPDATE
  USING (auth.uid() = recipient_id)
  WITH CHECK (auth.uid() = recipient_id);

DROP POLICY IF EXISTS "Managers can insert app_notifications" ON public.app_notifications;
CREATE POLICY "Managers can insert app_notifications"
  ON public.app_notifications FOR INSERT
  WITH CHECK (public.is_approved_manager(auth.uid()));

-- 7. Enable Supabase Realtime on app_notifications and profiles
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.app_notifications;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;
