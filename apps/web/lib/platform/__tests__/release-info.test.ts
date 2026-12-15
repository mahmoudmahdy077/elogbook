import { describe, it, expect } from 'vitest';
import { readReleaseInfo } from '../release-info';

describe('readReleaseInfo', () => {
  it('returns null/unknown fields when the environment is empty', () => {
    const info = readReleaseInfo({});
    expect(info).toEqual({
      environment: 'unknown',
      version: null,
      commitSha: null,
      commitShort: null,
      branch: null,
      commitMessage: null,
      deploymentId: null,
      deploymentUrl: null,
      region: null,
      builtAt: null,
    });
  });

  it('reads the allowlisted Vercel variables and shortens the commit', () => {
    const info = readReleaseInfo({
      VERCEL_ENV: 'production',
      VERCEL_GIT_COMMIT_SHA: '36E0FE7ABCDEF1234567890ABCDEF1234567890A',
      VERCEL_GIT_COMMIT_REF: 'main',
      VERCEL_GIT_COMMIT_MESSAGE: 'Merge pull request #93\n\nDetailed body that must not show',
      VERCEL_DEPLOYMENT_ID: 'dpl_abc123-XYZ',
      VERCEL_URL: 'elogbook-web-git-main.vercel.app',
      VERCEL_REGION: 'iad1',
      ELOGBOOK_APP_VERSION: '1.2.3',
      ELOGBOOK_BUILD_TIME: '2026-12-15T17:35:00.000Z',
    });
    expect(info.environment).toBe('production');
    expect(info.commitSha).toBe('36e0fe7abcdef1234567890abcdef1234567890a');
    expect(info.commitShort).toBe('36e0fe7');
    expect(info.branch).toBe('main');
    expect(info.commitMessage).toBe('Merge pull request #93');
    expect(info.deploymentId).toBe('dpl_abc123-XYZ');
    expect(info.deploymentUrl).toBe('https://elogbook-web-git-main.vercel.app');
    expect(info.region).toBe('iad1');
    expect(info.version).toBe('1.2.3');
    expect(info.builtAt).toBe('2026-12-15T17:35:00.000Z');
  });

  it('never exposes arbitrary environment variables such as secrets', () => {
    const info = readReleaseInfo({
      SUPABASE_SERVICE_ROLE_KEY: 'secret-service-role',
      DATABASE_URL: 'postgres://user:pass@host/db',
      STRIPE_SECRET_KEY: 'sk_live_123',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
    } as Record<string, string>);
    const serialized = JSON.stringify(info);
    expect(serialized).not.toContain('secret-service-role');
    expect(serialized).not.toContain('postgres://');
    expect(serialized).not.toContain('sk_live_123');
    expect(serialized).not.toContain('anon-key');
    expect(info.commitSha).toBeNull();
  });

  it('rejects malformed commit, branch, id, region and version values', () => {
    const info = readReleaseInfo({
      VERCEL_GIT_COMMIT_SHA: 'not-a-sha',
      VERCEL_GIT_COMMIT_REF: 'main; rm -rf /',
      VERCEL_DEPLOYMENT_ID: 'id with spaces',
      VERCEL_REGION: 'region<script>',
      ELOGBOOK_APP_VERSION: '<script>alert(1)</script>',
      ELOGBOOK_BUILD_TIME: 'yesterday-ish',
    });
    expect(info.commitSha).toBeNull();
    expect(info.branch).toBeNull();
    expect(info.deploymentId).toBeNull();
    expect(info.region).toBeNull();
    expect(info.version).toBeNull();
    expect(info.builtAt).toBeNull();
  });

  it('only accepts https deployment URLs without credentials', () => {
    expect(readReleaseInfo({ VERCEL_URL: 'http://insecure.example.com' }).deploymentUrl).toBeNull();
    expect(
      readReleaseInfo({ VERCEL_URL: 'https://user:pass@elogbook.example.com/path' }).deploymentUrl,
    ).toBeNull();
    expect(readReleaseInfo({ VERCEL_URL: 'javascript:alert(1)' }).deploymentUrl).toBeNull();
    expect(readReleaseInfo({ VERCEL_URL: 'localhost' }).deploymentUrl).toBeNull();
    expect(
      readReleaseInfo({ VERCEL_PROJECT_PRODUCTION_URL: 'elogbook.example.com' }).deploymentUrl,
    ).toBe('https://elogbook.example.com');
  });

  it('strips control characters and truncates long commit messages', () => {
    const long = '  fix: \u0007escape\u001b[31m colours  \r\nsecond line';
    expect(readReleaseInfo({ VERCEL_GIT_COMMIT_MESSAGE: long }).commitMessage).toBe(
      'fix: escape [31m colours',
    );
    const huge = 'a'.repeat(200);
    const truncated = readReleaseInfo({ VERCEL_GIT_COMMIT_MESSAGE: huge }).commitMessage ?? '';
    expect(truncated.length).toBeLessThanOrEqual(120);
    expect(truncated.endsWith('…')).toBe(true);
  });

  it('normalises the environment name and falls back to unknown', () => {
    expect(readReleaseInfo({ VERCEL_ENV: 'PREVIEW' }).environment).toBe('preview');
    expect(readReleaseInfo({ VERCEL_ENV: 'staging' }).environment).toBe('unknown');
  });
});
