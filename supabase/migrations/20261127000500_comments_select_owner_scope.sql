-- 20261127000500_comments_select_owner_scope.sql
--
-- comments_select (20261126000200) still allowed every tenant member to read
-- every comment on every case and evaluation. Comments often contain clinical
-- detail, so a resident could query another resident's thread by entry id.
--
-- Scope reads to comments on entries/evaluations the caller can already see:
-- the resident/evaluator, or a supervisor+ of the tenant.
--
-- destructive: no — one policy replaced.

DROP POLICY IF EXISTS comments_select ON public.comments;
CREATE POLICY comments_select ON public.comments
  FOR SELECT TO authenticated
  USING (
    tenant_id = get_tenant_id()
    AND (
      EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND p.tenant_id = comments.tenant_id
          AND p.role IN ('supervisor', 'director', 'institution_admin', 'admin')
      )
      OR EXISTS (
        SELECT 1
        FROM public.case_entries ce
        JOIN public.profiles p ON p.id = ce.resident_id
        WHERE ce.id = comments.entry_id
          AND p.user_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1
        FROM public.evaluation_forms ef
        WHERE ef.id = comments.evaluation_id
          AND (
            ef.resident_id IN (SELECT id FROM public.profiles WHERE user_id = auth.uid())
            OR ef.evaluator_id IN (SELECT id FROM public.profiles WHERE user_id = auth.uid())
          )
      )
    )
  );
