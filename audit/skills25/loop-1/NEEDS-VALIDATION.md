# Needs validation

## auth.cookies.secure-deployment — Cookie Secure flag depends on the deployed site URL

getAuthCookieOptions() sets Secure only when NODE_ENV=production, NEXT_PUBLIC_SITE_URL starts with https, and CI is not true. A production deployment with a plain-http site URL would issue session cookies without Secure.

**Blockers:**
- The deployed NEXT_PUBLIC_SITE_URL value is not in the repository; if it is http, production cookies lose Secure.

**Plan:**
- Owner reads the Vercel environment value or the Set-Cookie header on a production sign-in and confirms Secure is present.

## auth.rate-limits.gotrue — Account-level brute force depends on GoTrue limits

The app enforces per-IP middleware limits and a 5/min recovery key, but has no per-account login lockout. GoTrue rate-limit values in the hosted project are not visible in /auth/v1/settings or auth.instances.

**Blockers:**
- GoTrue rate_limit_* values are only in the hosted dashboard; the public settings endpoint does not return them.

**Plan:**
- Owner reads the Auth rate limits in the Supabase dashboard, or a test project performs 20 wrong-password attempts against one account across IPs and records the lockout/429 behaviour.
