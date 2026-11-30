# Next 16 `middleware` → `proxy` deprecation (accepted)

**Decision:** keep `apps/web/middleware.ts`; accept the Next 16 build warning
until the runtime behaviour is proven safe.

## Why

Next 16 warns that the `middleware` file convention is deprecated in favour of
`proxy`. Renaming the file is not cosmetic: on Vercel, `proxy.ts` is compiled
for the Node.js runtime and then invoked as Edge, which produced
`MIDDLEWARE_INVOCATION_FAILED` on every request during the 2026-11-13 outage.

`scripts/verify-boot.mjs` (Gate C) encodes that incident as:
- `apps/web/middleware.ts` must exist,
- `apps/web/proxy.ts` must not exist.

The warning is therefore accepted in the build log. Do not delete or weaken the
gate to silence it.

## Revisit when

- Next/Vercel documents that `proxy.ts` builds for the Edge runtime on this
  deployment, or the app is intentionally moved to the Node runtime.
- Then update the gate, add boot evidence (`/api/health`, `/api/ready`, a
  normal page), and update this note in the same PR.
