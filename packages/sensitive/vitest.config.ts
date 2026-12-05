import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'sensitive',
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
