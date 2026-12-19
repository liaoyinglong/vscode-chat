import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    isolate: false,
    include: [
      'packages/*/test/**/*.test.ts',
      'apps/vscode/test/**/*.test.ts',
    ],
  },
});
