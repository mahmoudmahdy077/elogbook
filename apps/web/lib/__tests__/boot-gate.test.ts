import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * E2 loop 6 — production boot gate for DISABLE_MFA.
 *
 * The env schema already refuses the flag when `parseWebFullEnv` is called.
 * This suite exercises the boot entry itself (`registerNode`), so the refusal
 * is proven by a boot and not only by reading the schema.
 */

const VALID_PROD_ENV = {
  NODE_ENV: 'production',
  NEXT_PUBLIC_SUPABASE_URL: 'https://dummy.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'dummy-anon-key-for-boot-gate-only',
  SUPABASE_SERVICE_ROLE_KEY: 'dummy-service-key-for-boot-gate-only',
  NEXT_PUBLIC_SITE_URL: 'https://app.elogbook.dev',
  RATE_LIMIT_MODE: 'single-instance',
  TRUSTED_PROXY_HOPS: '1',
} as const;

describe('production boot gate (DISABLE_MFA)', () => {
  const OLD_ENV = { ...process.env };
  let exitSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...OLD_ENV };
    for (const key of [
      'DISABLE_MFA',
      'RATE_LIMIT_MODE',
      'TRUSTED_PROXY_HOPS',
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
    ]) {
      delete process.env[key];
    }
    Object.assign(process.env, VALID_PROD_ENV);
    exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`BOOT_EXIT:${code ?? 0}`);
    }) as never);
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    exitSpy.mockRestore();
    errorSpy.mockRestore();
    process.env = OLD_ENV;
    vi.resetModules();
  });

  it('refuses to boot production with DISABLE_MFA=true and names the flag', async () => {
    process.env.DISABLE_MFA = 'true';

    const { registerNode } = await import('../../instrumentation-node');
    await expect(registerNode()).rejects.toThrow(/BOOT_EXIT:1/);

    expect(exitSpy).toHaveBeenCalledWith(1);
    const lines = errorSpy.mock.calls.map((call: unknown[]) => call.join(' ')).join('\n');
    expect(lines).toMatch(/\[boot\].*DISABLE_MFA/);
    expect(lines).toMatch(/DISABLE_MFA=true is not allowed in production/);
  });

  it('boots the production contract when the flag is absent', async () => {
    const { registerNode } = await import('../../instrumentation-node');
    await expect(registerNode()).resolves.toBeUndefined();
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it('still refuses production when DISABLE_MFA=false but a required var is missing', async () => {
    delete process.env.RATE_LIMIT_MODE;

    const { registerNode } = await import('../../instrumentation-node');
    await expect(registerNode()).rejects.toThrow(/BOOT_EXIT:1/);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
