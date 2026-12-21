-- 20261221001000_signup_tenant_link.sql
--
-- Make institution registration links work and keep self-signup least-privileged.
--
-- Before this migration:
--   * /signup?tenant=<slug> ignored the tenant parameter, so people who used an
--     institution's registration link landed as isolated accounts in the
--     global/individual tenant instead of the institution.
--   * handle_new_user() honoured a user-supplied raw_user_meta_data.role of
--     'supervisor' even without an invite, letting self-signup create a
--     supervisor across tenants.
--
-- After:
--   * an un-invited signup that carries tenant_slug for an active institution
--     joins that institution as a resident (open registration link semantics);
--   * every un-invited signup is forced to role 'resident' regardless of
--     metadata;
--   * invited accounts still take their role from the pending invite row.
--
-- destructive: no — replaces one function, no rows touched.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  new_tenant_id UUID;
  new_profile_id UUID;
  role_text TEXT;
  invite_record RECORD;
  global_tenant_id UUID;
  requested_tenant_slug TEXT;
BEGIN
  -- Invited or not, nothing above resident is granted from user metadata.
  role_text := 'resident';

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

    IF invite_record.role IS NOT NULL AND invite_record.role IN ('resident', 'supervisor') THEN
      role_text := invite_record.role;
    END IF;
  ELSE
    -- Direct registration through an institution's public registration link.
    requested_tenant_slug := lower(COALESCE(NEW.raw_user_meta_data->>'tenant_slug', ''));
    IF requested_tenant_slug <> '' THEN
      SELECT id INTO new_tenant_id
      FROM public.tenants
      WHERE slug = requested_tenant_slug
        AND status = 'active'
        AND tenant_type = 'institution'
      LIMIT 1;
    END IF;

    IF new_tenant_id IS NULL THEN
      -- No usable invite or institution link - assign to global tenant.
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
