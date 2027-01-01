import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'business-hub',
    testTimeout: 45000,
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
