import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'business-hub',
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
