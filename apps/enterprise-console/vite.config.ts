import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    strictPort: true,
    proxy: {
      '/biz/v1/work': 'http://127.0.0.1:8792',
      '/biz/v1/costing': 'http://127.0.0.1:8792',
      '/tenant/v1': 'http://127.0.0.1:8788',
      '/v1/oauth/token': 'http://127.0.0.1:8788',
    },
  },
});
