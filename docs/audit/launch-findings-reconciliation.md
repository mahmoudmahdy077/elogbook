# Launch plan findings — reconciliation (2026-11-30)

Scope: S1–S15 and D1–D10 in `docs/LAUNCH_UPGRADE_PLAN.md`, verified against
current code and tests. Verification vocabulary: a finding is **fixed** only
when the current implementation and a test/gate demonstrate it.

Re-checked against `main` on 2026-12-08: the D9 settings and Gate J are on
`main` (merged separately); the only content this document adds is the table
below. D10's test count was refreshed to the current inventory.

| ID | Status | Evidence |
| --- | --- | --- |
| S1 secret views | Fixed | `20261125000200_restrict_payment_secret_view.sql`; `supabase/tests/p2_01_secret_views_role_gate.sql` in CI. |
| S2 caller-supplied tenant/role RPCs | Fixed | `get_dashboard_data` derives role/resident from JWT (`20261126000300`); `p2_02_rpc_tenant_checks.sql`. |
| S3 duty/faculty RLS | Fixed | Owner/supervisor policies in `20261126000200`; `p2_03_duty_faculty_rls.sql`. |
| S4 audit triggers | Fixed | `20260812130000_fix_audit_and_notifications.sql`; `p2_04_audit_and_notifications.sql`. |
| S5 notification spoofing | Fixed | Same migration; supervisor carve-out `20260824120000`; `p2_04`. |
| S6 payment tenant resolution | Fixed | `payment-webhook/index.ts` resolves `metadata.tenant_id` and does a manual upsert; lifecycle test exists. |
| S7 list-invoices ownership | Fixed | `list-invoices/index.ts` compares `stripe_customer_id` to the caller's subscription. |
| S8 AI quota consumption | Fixed | `ai-insights/index.ts` calls `consume_ai_quota`. |
| S9 edge audit writes | Fixed | `generate-pdf`/`webads-export` write with the service-role client. |
| S10 CSV/HTML injection | Fixed | `apps/web/lib/csv.ts` and `escapeCsvCell` in every report/audit CSV route; the HTML generator is gone. |
| S11 contact stub | Fixed | `api/contact/route.ts` validates, rate-limits and inserts into `contact_submissions`. |
| S12 retention v3 | Fixed | `20260812140000_retention_v4.sql`; service-role-only execute. |
| S13 ai-gap CORS | Fixed | Uses `_shared/auth.ts::corsHeaders`. |
| S14 mobile hash label | Fixed | `my-cases.tsx` displays `patient_hash` for de-identified rows. |
| S15 EAS hardcoded Supabase | Fixed | No `EXPO_PUBLIC_SUPABASE_*` values remain in `apps/mobile/eas.json`. |
| D1 payments status | Fixed | `payment-webhook` writes `completed`. |
| D2 subscription upsert | Fixed | Manual update-or-insert after `UNIQUE(tenant_id)` was dropped. |
| D3 ai_config column | Fixed | Admin page selects `api_key_enc`. |
| D4 dashboard p_role | Fixed | JWT-derived role; see S2. |
| D5 RPC grants | Fixed | `20260812110000_harden_tenant_rpcs.sql` and `20261028010000` revoke PUBLIC/anon. |
| D6 seed drift | Accepted | Documented only; templates render from `fields` JSONB and no launch path depends on the seed shape. |
| D7 storage usage view | Fixed | `20260826180000_tenant_storage_view_rls.sql` revokes authenticated and enables invoker RLS. |
| D8 demo credentials | Banned, not deleted | Production still has the five `@demo.com` auth users and the demo tenant; sign-in is blocked by a ban until 2100, not deletion. Residual risk if the ban is lifted; password rotation stays on Mahmoud's blocked list. |
| D9 auth config | Fixed in repo | `supabase/config.toml` now sets JWT expiry 1h, refresh rotation, 12-char minimum; `scripts/verify-auth-config.mjs` Gate J enforces it. Hosted dashboard must mirror the values. |
| D10 pgTAP coverage | Fixed | 51 SQL test files, all listed explicitly in the CI db-tests step (re-counted 2026-12-08; every listed file exists). |

## Still real

None in code. D9 is fixed in the tracked config; the hosted Supabase dashboard
must mirror the same values (owner action).
