import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

/**
 * CORE loop 1 acceptance harness.
 *
 * Kept separate from `vitest.config.mts` so `pnpm test` (the required CI job)
 * does not collect a deliberately red acceptance test while the CORE defects
 * are still open. Run it with:
 *
 *   pnpm exec vitest run --config vitest.acceptance.config.ts
 */
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./test-setup.ts'],
    globals: true,
    include: ['acceptance/**/*.acceptance.tsx'],
    exclude: ['**/node_modules/**', '**/.next/**', '**/e2e/**'],
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
