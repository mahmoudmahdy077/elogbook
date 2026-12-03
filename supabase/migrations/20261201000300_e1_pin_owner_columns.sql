-- 20261201000300_e1_pin_owner_columns.sql
--
-- E1 H5 — UPDATE policies on comments, faculty_evaluations and reflections
-- check ownership in USING but their WITH CHECK is tenant-only (or absent), so
-- an owner can change author_id/evaluator_id/resident_id and transfer the row
-- to another profile. RLS cannot compare NEW to OLD; pin the columns in a
-- BEFORE UPDATE trigger. Nobody may change ownership through PostgREST,
-- including supervisors; a future reassignment tool must use a dedicated
-- SECURITY DEFINER RPC.
--
-- destructive: no — one trigger function + three triggers.

CREATE OR REPLACE FUNCTION public.pin_owner_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'tenant_id is immutable' USING ERRCODE = '42501';
  END IF;

  IF TG_TABLE_NAME = 'comments' THEN
    IF NEW.author_id IS DISTINCT FROM OLD.author_id
       OR NEW.entry_id IS DISTINCT FROM OLD.entry_id
       OR NEW.evaluation_id IS DISTINCT FROM OLD.evaluation_id THEN
      RAISE EXCEPTION 'comment ownership is immutable' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_TABLE_NAME = 'faculty_evaluations' THEN
    IF NEW.evaluator_id IS DISTINCT FROM OLD.evaluator_id
       OR NEW.resident_id IS DISTINCT FROM OLD.resident_id THEN
      RAISE EXCEPTION 'faculty evaluation ownership is immutable' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_TABLE_NAME = 'reflections' THEN
    IF NEW.author_id IS DISTINCT FROM OLD.author_id THEN
      RAISE EXCEPTION 'reflection ownership is immutable' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pin_owner_comments ON public.comments;
CREATE TRIGGER trg_pin_owner_comments
  BEFORE UPDATE ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.pin_owner_columns();

DROP TRIGGER IF EXISTS trg_pin_owner_faculty_evaluations ON public.faculty_evaluations;
CREATE TRIGGER trg_pin_owner_faculty_evaluations
  BEFORE UPDATE ON public.faculty_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.pin_owner_columns();

DROP TRIGGER IF EXISTS trg_pin_owner_reflections ON public.reflections;
CREATE TRIGGER trg_pin_owner_reflections
  BEFORE UPDATE ON public.reflections
  FOR EACH ROW EXECUTE FUNCTION public.pin_owner_columns();
