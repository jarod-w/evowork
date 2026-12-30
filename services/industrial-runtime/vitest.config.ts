import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'industrial-runtime',
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
