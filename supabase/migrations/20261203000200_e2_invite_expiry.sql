-- 20261203000200_e2_invite_expiry.sql
--
-- E2 loop 6: invite expiry and explicit acceptance.
--
-- Before this migration an invite row was consumed by handle_new_user() the
-- moment Supabase created the invited auth user (admin.inviteUserByEmail fires
-- the trigger at send time), so the row said "accepted" before the person had
-- clicked anything, and a pending row never expired. Now:
--
--   * tenant_invites.expires_at bounds every invite (default 7 days; the app
--     writes an explicit value from INVITE_TTL_DAYS, clamped to 1..30);
--   * handle_new_user() only binds an account to an invite that is still
--     pending and unexpired, and marks stale pending rows expired;
--   * the trigger no longer marks the invite accepted — accepting is an
--     explicit act by the signed-in invitee through accept_tenant_invite(),
--     called from /auth/callback and enforced by the database;
--   * consumed_by/consumed_at record who accepted a one-time invite.
--
-- destructive: yes — adds columns to tenant_invites and replaces two
-- functions (handle_new_user, plus the new accept_tenant_invite). No rows are
-- deleted.
--
-- Down migration (manual):
--   DROP FUNCTION IF EXISTS public.accept_tenant_invite(uuid);
--   DROP INDEX IF EXISTS public.idx_tenant_invites_pending_expiry;
--   ALTER TABLE public.tenant_invites
--     DROP COLUMN IF EXISTS consumed_at,
--     DROP COLUMN IF EXISTS consumed_by,
--     DROP COLUMN IF EXISTS expires_at;
--   -- then restore the handle_new_user() body from
--   -- 20260818150000_fix_handle_new_user_global_tenant.sql

ALTER TABLE public.tenant_invites
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS consumed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS consumed_at timestamptz;

-- Existing rows keep the policy they were created under: seven days from
-- creation. Rows that were already accepted stay accepted.
UPDATE public.tenant_invites
SET expires_at = COALESCE(created_at, now()) + interval '7 days'
WHERE expires_at IS NULL;

ALTER TABLE public.tenant_invites
  ALTER COLUMN expires_at SET DEFAULT (now() + interval '7 days'),
  ALTER COLUMN expires_at SET NOT NULL;

-- Legacy invites were marked accepted by the trigger when the auth user was
-- created. Attribute them to that account so the first sign-in is not read as
-- a reuse by a different account.
UPDATE public.tenant_invites ti
SET consumed_by = u.id,
    consumed_at = COALESCE(ti.accepted_at, ti.created_at, now())
FROM auth.users u
WHERE ti.status = 'accepted'
  AND ti.consumed_by IS NULL
  AND lower(u.email) = lower(ti.email);

CREATE INDEX IF NOT EXISTS idx_tenant_invites_pending_expiry
  ON public.tenant_invites (email, expires_at)
  WHERE status = 'pending';

-- handle_new_user: bind only a pending, unexpired invite; never consume it.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  new_tenant_id UUID;
  new_profile_id UUID;
  role_text TEXT;
  invite_record RECORD;
  global_tenant_id UUID;
BEGIN
  role_text := COALESCE(NEW.raw_user_meta_data->>'role', 'resident');

  IF role_text NOT IN ('resident', 'supervisor') THEN
    role_text := 'resident';
  END IF;

  -- A pending row past its window can never bind anyone. Close it so the
  -- admin sees the truth, then fall through to the no-invite path.
  UPDATE public.tenant_invites
  SET status = 'expired'
  WHERE email = NEW.email
    AND status = 'pending'
    AND expires_at <= now();

  SELECT * INTO invite_record
  FROM public.tenant_invites
  WHERE email = NEW.email
    AND status = 'pending'
    AND expires_at > now()
  ORDER BY created_at DESC
  LIMIT 1;

  -- A row value (`RECORD`) is "not null" only when every field is non-null;
  -- invited_by/accepted_at/consumed_* are legitimately NULL, so test the id.
  IF invite_record.id IS NOT NULL THEN
    -- User was invited - assign to that tenant, but leave the row pending:
    -- acceptance happens when the invitee actually signs in.
    new_tenant_id := invite_record.tenant_id;

    IF invite_record.role IS NOT NULL THEN
      role_text := invite_record.role;
    END IF;
  ELSE
    -- No usable invite - assign to global tenant
    SELECT id INTO global_tenant_id
    FROM public.tenants
    WHERE slug = 'global-community'
    LIMIT 1;

    IF global_tenant_id IS NOT NULL THEN
      new_tenant_id := global_tenant_id;
    ELSE
      -- Fallback: create individual tenant if global tenant doesn't exist
      INSERT INTO public.tenants (name, slug, tenant_type, mrn_hash_salt)
      VALUES (NEW.email, 'user-' || NEW.id, 'individual', encode(extensions.gen_random_bytes(32), 'hex'))
      RETURNING id INTO new_tenant_id;
    END IF;
  END IF;

  INSERT INTO public.profiles (tenant_id, user_id, role, full_name)
  VALUES (
    new_tenant_id,
    NEW.id,
    role_text,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email)
  )
  RETURNING id INTO new_profile_id;

  UPDATE auth.users
  SET raw_app_meta_data = jsonb_build_object(
    'tenant_id', new_tenant_id,
    'user_role', role_text,
    'profile_id', new_profile_id
  )
  WHERE id = NEW.id;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public;

-- accept_tenant_invite: the signed-in invitee consumes their own invite.
-- Returns 'accepted' | 'expired' | 'reused' | 'none'. A caller cannot accept
-- for anyone else: the parameter defaults to auth.uid() and is checked.
CREATE OR REPLACE FUNCTION public.accept_tenant_invite(p_user_id uuid DEFAULT auth.uid())
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_email text;
  v_tenant uuid;
  v_invite public.tenant_invites%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_user_id <> auth.uid() THEN
    RAISE EXCEPTION 'not authorized to accept this invite';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = p_user_id;
  IF v_email IS NULL THEN
    RETURN 'none';
  END IF;

  SELECT tenant_id INTO v_tenant
  FROM public.profiles
  WHERE user_id = p_user_id
  LIMIT 1;

  SELECT * INTO v_invite
  FROM public.tenant_invites
  WHERE email = v_email
  ORDER BY created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN 'none';
  END IF;

  -- The invite only constrains an account that was actually placed in the
  -- inviting tenant. A normal signup with an old invite row for the same
  -- address (whose account was deleted) is not that invite's grant.
  IF v_tenant IS NULL OR v_tenant <> v_invite.tenant_id THEN
    RETURN 'none';
  END IF;

  IF v_invite.status = 'accepted' THEN
    -- Re-opening the same account's own invite is harmless; any other
    -- account claiming it is not.
    IF v_invite.consumed_by = p_user_id THEN
      RETURN 'accepted';
    END IF;
    RETURN 'reused';
  END IF;

  IF v_invite.status = 'expired' OR v_invite.expires_at <= now() THEN
    UPDATE public.tenant_invites
    SET status = 'expired'
    WHERE id = v_invite.id AND status = 'pending';
    RETURN 'expired';
  END IF;

  UPDATE public.tenant_invites
  SET status = 'accepted',
      accepted_at = now(),
      consumed_by = p_user_id,
      consumed_at = now()
  WHERE id = v_invite.id AND status = 'pending';

  RETURN 'accepted';
END;
$$;

REVOKE ALL ON FUNCTION public.accept_tenant_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_tenant_invite(uuid) TO authenticated;
