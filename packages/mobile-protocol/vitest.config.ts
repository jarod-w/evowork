import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'mobile-protocol',
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
