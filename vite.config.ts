import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: { assetsInlineLimit: 0 },
  resolve: { tsconfigPaths: true },
  test: { dir: 'src' },
});
