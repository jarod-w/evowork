import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// 各域名各自打包，share 页面与账号、运营的依赖图完全独立。
export default defineConfig(({ mode }) => {
  const site = mode === 'ops' || mode === 'share' ? mode : 'auth';
  const html = { ops: 'ops.html', auth: 'index.html', share: 'share.html' }[site];
  return {
    plugins: [react()],
    server: {
      port: 5174,
      strictPort: true,
      proxy: { '/auth/v1': 'http://127.0.0.1:8788', '/ops/v1': 'http://127.0.0.1:8788' },
    },
    build: {
      outDir: 'dist/' + site,
      emptyOutDir: true,
      rollupOptions: {
        input: resolve(import.meta.dirname, html),
        output: { manualChunks: () => undefined },
      },
    },
  };
});
