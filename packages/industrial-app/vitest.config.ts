import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'industrial-app',
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
