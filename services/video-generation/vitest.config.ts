import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { name: 'video-generation', include: ['test/**/*.test.ts'], environment: 'node' },
});
