-- 20261127000600_log_phi_access_rpc.sql
--
-- The mobile audit trail buffered PHI access locally and flushed with a raw
-- INSERT into audit_logs using columns that do not exist (timestamp,
-- table_name, row_id, data_hash) and a table whose INSERT policy only admits
-- trigger-generated rows. Every flush therefore failed silently.
--
-- This RPC is the client entry point: it derives tenant/user from the JWT and
-- writes the audit row itself, so the trigger-only INSERT policy stays intact.
--
-- destructive: no — one function added.

CREATE OR REPLACE FUNCTION public.log_phi_access(
  p_table TEXT,
  p_row_id UUID,
  p_action TEXT,
  p_data_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_table NOT IN ('case_entries', 'evaluation_forms', 'case_attachments') THEN
    RAISE EXCEPTION 'invalid audit table' USING ERRCODE = '22023';
  END IF;
  IF p_action NOT IN ('read', 'create', 'update', 'delete') THEN
    RAISE EXCEPTION 'invalid audit action' USING ERRCODE = '22023';
  END IF;
  IF p_data_hash IS NULL OR char_length(p_data_hash) < 16 THEN
    RAISE EXCEPTION 'invalid data hash' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = v_user LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile not found' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.audit_logs (
    tenant_id, user_id, action, resource_type, resource_id, changes
  ) VALUES (
    v_profile.tenant_id,
    v_user,
    'phi_' || p_action,
    p_table,
    p_row_id,
    jsonb_build_object('data_hash', p_data_hash)
  );

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.log_phi_access(TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_phi_access(TEXT, UUID, TEXT, TEXT) TO authenticated;
