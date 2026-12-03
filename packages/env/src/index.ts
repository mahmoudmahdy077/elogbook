import { z } from 'zod';
import { normalizeSupabaseKey, normalizeSupabaseUrl } from './supabase-url';

/**
 * Connection settings are normalised before validation: a dashboard paste
 * with surrounding quotes or without `https://` is the difference between a
 * working deploy and an opaque `MIDDLEWARE_INVOCATION_FAILED` on every route
 * (see ./supabase-url.ts).
 */
const supabaseUrlSchema = z.string().transform((value, ctx) => {
  const result = normalizeSupabaseUrl(value);
  if (!result.ok) {
    ctx.addIssue({ code: 'custom', message: result.reason });
    return z.NEVER;
  }
  return result.url;
});

const supabaseKeySchema = z
  .string()
  .transform((value) => normalizeSupabaseKey(value))
  .refine((value) => value.length > 0, 'NEXT_PUBLIC_SUPABASE_ANON_KEY is required');

const webPublicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: supabaseUrlSchema,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: supabaseKeySchema,
  NEXT_PUBLIC_SITE_URL: z.string().url().default('http://localhost:3000'),
});

const webServerSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
});

const optionalSchema = z.object({
  UPSTASH_REDIS_REST_URL: z.string().url().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
  RATE_LIMIT_MODE: z.enum(['distributed', 'single-instance']).optional(),
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(10).optional(),
  NEXT_PUBLIC_SENTRY_DSN: z.string().url().optional(),
  NEXT_PUBLIC_SENTRY_ENV: z.enum(['development', 'production', 'test']).optional(),
  SENTRY_ORG: z.string().optional(),
  SENTRY_PROJECT: z.string().optional(),
  SENTRY_AUTH_TOKEN: z.string().optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional(),
  NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional(),
  NEXT_PUBLIC_SENTRY_REPLAYS_SESSION_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional(),
  NEXT_PUBLIC_POSTHOG_KEY: z.string().optional(),
  NEXT_PUBLIC_POSTHOG_HOST: z.string().url().optional(),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  ANALYZE: z.string().optional().transform((v) => v === 'true'),
  DISABLE_MFA: z.enum(['true', 'false']).optional(),
  INVITE_TTL_DAYS: z.coerce.number().int().min(1).max(30).optional(),
});

const baseEnvSchema = webPublicSchema.merge(webServerSchema).merge(optionalSchema);

const envSchema = baseEnvSchema.superRefine((data, ctx) => {
  if (data.NODE_ENV === 'production' && !data.RATE_LIMIT_MODE) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['RATE_LIMIT_MODE'],
      message:
        "RATE_LIMIT_MODE is required in production. Set 'distributed' (requires UPSTASH_REDIS_REST_URL/TOKEN) or 'single-instance' (reduced-security, single-process only).",
    });
  }
  if (
    data.RATE_LIMIT_MODE === 'distributed' &&
    (!data.UPSTASH_REDIS_REST_URL || !data.UPSTASH_REDIS_REST_TOKEN)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['RATE_LIMIT_MODE'],
      message:
        'RATE_LIMIT_MODE=distributed requires UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.',
    });
  }
  if (data.NODE_ENV === 'production' && data.TRUSTED_PROXY_HOPS === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['TRUSTED_PROXY_HOPS'],
      message:
        'TRUSTED_PROXY_HOPS is required in production. Set 0 (trust nothing, use socket peer) or 1 (single Caddy hop, pilot default).',
    });
  }
  if (data.NODE_ENV === 'production' && data.DISABLE_MFA === 'true') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DISABLE_MFA'],
      message:
        'DISABLE_MFA=true is not allowed in production: privileged roles must complete MFA.',
    });
  }
});

function parseOrThrow<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined>,
  label: string,
): z.output<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`[env/${label}] Validation failed:\n${details}`);
  }
  return result.data;
}

export function parseWebPublicEnv(source: Record<string, string | undefined>) {
  return parseOrThrow(webPublicSchema, source, 'web-public');
}

/**
 * Boot contract that must hold before any traffic is served.
 *
 * `parseWebFullEnv` also carries this rule in its refinement, but the boot
 * entry calls this first so the refusal is explicit, named, and testable by a
 * real production boot rather than inferred from the schema. Keeping it here
 * means every entry point that imports `@elogbook/env` can apply the same
 * contract.
 */
export function assertProductionBootSafety(
  source: Record<string, string | undefined>,
): void {
  if (source.NODE_ENV === 'production' && source.DISABLE_MFA === 'true') {
    throw new Error(
      '[boot] DISABLE_MFA=true is not allowed in production: privileged roles must complete MFA. ' +
        'Remove DISABLE_MFA (or set it to false) before starting the server.',
    );
  }
}

export function parseWebServerEnv(source: Record<string, string | undefined>) {
  return parseOrThrow(webServerSchema, source, 'web-server');
}

export function parseWebFullEnv(source: Record<string, string | undefined>) {
  assertProductionBootSafety(source);
  return parseOrThrow(envSchema, source, 'web-full');
}

export const env = () => {
  assertProductionBootSafety(process.env);
  return parseOrThrow(envSchema, process.env, 'default');
};
