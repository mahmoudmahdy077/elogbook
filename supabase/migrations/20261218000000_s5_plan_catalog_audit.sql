-- S5-L12: transactional platform audit for the global subscription plan catalogue.
--
-- Plan catalogue create/update/delete previously wrote tenant-scoped
-- `audit_logs` rows (best effort, after the mutation) instead of the
-- platform audit trail, so platform operators could change installation-wide
-- pricing/features with no entry in `platform_audit_logs` and a non-atomic
-- write. `platform_save_subscription_plan` and
-- `platform_delete_subscription_plan` re-check active platform-admin authority
-- from auth.uid(), mutate the plan and its custom features, and write a
-- before/after `platform_audit_logs` row in the same transaction (fail closed).
--
-- destructive: no — two new functions; no rows or tables removed.

CREATE OR REPLACE FUNCTION public.platform_save_subscription_plan(
  p_id UUID DEFAULT NULL,
  p_name TEXT DEFAULT '',
  p_slug TEXT DEFAULT '',
  p_price_monthly NUMERIC DEFAULT NULL,
  p_features JSONB DEFAULT '{}'::jsonb,
  p_tenant_type TEXT DEFAULT 'institution',
  p_max_residents INTEGER DEFAULT NULL,
  p_custom_features JSONB DEFAULT NULL,
  p_stripe_price_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_name TEXT := btrim(COALESCE(p_name, ''));
  v_slug TEXT := btrim(COALESCE(p_slug, ''));
  v_features JSONB := COALESCE(p_features, '{}'::jsonb);
  v_tenant_type TEXT := COALESCE(p_tenant_type, 'institution');
  v_stripe TEXT := NULLIF(btrim(COALESCE(p_stripe_price_id, '')), '');
  v_prev public.subscription_plans%ROWTYPE;
  v_new public.subscription_plans%ROWTYPE;
  v_prev_features JSONB;
  v_new_features JSONB;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF v_name = '' OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'plan name is required (max 120 characters)'
      USING ERRCODE = '22023';
  END IF;
  IF v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR char_length(v_slug) > 80 THEN
    RAISE EXCEPTION 'plan slug must be lowercase letters, digits and single hyphens'
      USING ERRCODE = '22023';
  END IF;
  IF p_price_monthly IS NULL OR p_price_monthly < 0 THEN
    RAISE EXCEPTION 'price_monthly must be zero or greater'
      USING ERRCODE = '22023';
  END IF;
  IF v_tenant_type NOT IN ('individual', 'institution') THEN
    RAISE EXCEPTION 'tenant_type must be individual or institution'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_features) <> 'object' THEN
    RAISE EXCEPTION 'features must be an object'
      USING ERRCODE = '22023';
  END IF;
  IF p_custom_features IS NOT NULL THEN
    IF jsonb_typeof(p_custom_features) <> 'array' THEN
      RAISE EXCEPTION 'custom_features must be an array'
        USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_custom_features) AS f
      WHERE jsonb_typeof(f) <> 'object'
         OR COALESCE(btrim(f->>'key'), '') = ''
         OR char_length(f->>'key') > 80
    ) THEN
      RAISE EXCEPTION 'each custom feature needs a non-empty key (max 80 characters)'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.subscription_plans sp WHERE sp.slug = v_slug) THEN
      RAISE EXCEPTION 'A plan with this slug already exists'
        USING ERRCODE = '23505';
    END IF;

    INSERT INTO public.subscription_plans
      (name, slug, price_monthly, features, tenant_type, max_residents,
       stripe_price_id, is_custom, created_by, updated_at)
    VALUES
      (v_name, v_slug, p_price_monthly, v_features, v_tenant_type, p_max_residents,
       v_stripe, TRUE, v_actor, now())
    RETURNING * INTO v_new;

    IF p_custom_features IS NOT NULL THEN
      INSERT INTO public.custom_plan_features (plan_id, feature_key, feature_value)
      SELECT v_new.id, f->>'key', COALESCE(f->'value', 'true'::jsonb)
      FROM jsonb_array_elements(p_custom_features) AS f;
    END IF;

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object('feature_key', cpf.feature_key, 'feature_value', cpf.feature_value)
        ORDER BY cpf.feature_key
      ),
      '[]'::jsonb
    )
    INTO v_new_features
    FROM public.custom_plan_features cpf
    WHERE cpf.plan_id = v_new.id;

    INSERT INTO public.platform_audit_logs
      (actor_user_id, action, resource_type, resource_id, before_state, after_state)
    VALUES
      (v_actor, 'subscription_plan_create', 'subscription_plan', v_new.id::text, NULL,
       jsonb_build_object('plan', to_jsonb(v_new), 'custom_features', v_new_features));

    RETURN to_jsonb(v_new);
  END IF;

  SELECT * INTO v_prev
  FROM public.subscription_plans
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.subscription_plans sp
    WHERE sp.slug = v_slug AND sp.id <> p_id
  ) THEN
    RAISE EXCEPTION 'A plan with this slug already exists'
      USING ERRCODE = '23505';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('feature_key', cpf.feature_key, 'feature_value', cpf.feature_value)
      ORDER BY cpf.feature_key
    ),
    '[]'::jsonb
  )
  INTO v_prev_features
  FROM public.custom_plan_features cpf
  WHERE cpf.plan_id = p_id;

  UPDATE public.subscription_plans
  SET name = v_name,
      slug = v_slug,
      price_monthly = p_price_monthly,
      features = v_features,
      tenant_type = v_tenant_type,
      max_residents = p_max_residents,
      stripe_price_id = v_stripe,
      updated_at = now()
  WHERE id = p_id
  RETURNING * INTO v_new;

  IF p_custom_features IS NOT NULL THEN
    DELETE FROM public.custom_plan_features WHERE plan_id = p_id;
    INSERT INTO public.custom_plan_features (plan_id, feature_key, feature_value)
    SELECT p_id, f->>'key', COALESCE(f->'value', 'true'::jsonb)
    FROM jsonb_array_elements(p_custom_features) AS f;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('feature_key', cpf.feature_key, 'feature_value', cpf.feature_value)
      ORDER BY cpf.feature_key
    ),
    '[]'::jsonb
  )
  INTO v_new_features
  FROM public.custom_plan_features cpf
  WHERE cpf.plan_id = p_id;

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state)
  VALUES
    (v_actor, 'subscription_plan_update', 'subscription_plan', p_id::text,
     jsonb_build_object('plan', to_jsonb(v_prev), 'custom_features', v_prev_features),
     jsonb_build_object('plan', to_jsonb(v_new), 'custom_features', v_new_features));

  RETURN to_jsonb(v_new);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_delete_subscription_plan(p_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_prev public.subscription_plans%ROWTYPE;
  v_features JSONB;
  v_active_subs INTEGER;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF p_id IS NULL THEN
    RAISE EXCEPTION 'Plan id is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_prev
  FROM public.subscription_plans
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_prev.is_custom THEN
    RAISE EXCEPTION 'Cannot delete default plans'
      USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::int INTO v_active_subs
  FROM public.subscriptions
  WHERE plan_id = p_id AND status = 'active';

  IF v_active_subs > 0 THEN
    RAISE EXCEPTION 'Cannot delete: % active subscriptions use this plan', v_active_subs
      USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('feature_key', cpf.feature_key, 'feature_value', cpf.feature_value)
      ORDER BY cpf.feature_key
    ),
    '[]'::jsonb
  )
  INTO v_features
  FROM public.custom_plan_features cpf
  WHERE cpf.plan_id = p_id;

  DELETE FROM public.subscription_plans WHERE id = p_id;

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state)
  VALUES
    (v_actor, 'subscription_plan_delete', 'subscription_plan', p_id::text,
     jsonb_build_object('plan', to_jsonb(v_prev), 'custom_features', v_features), NULL);

  RETURN jsonb_build_object('success', TRUE);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_save_subscription_plan(UUID, TEXT, TEXT, NUMERIC, JSONB, TEXT, INTEGER, JSONB, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_delete_subscription_plan(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_save_subscription_plan(UUID, TEXT, TEXT, NUMERIC, JSONB, TEXT, INTEGER, JSONB, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.platform_delete_subscription_plan(UUID) TO authenticated, service_role;
