import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 開発中は /api と /config.json をデプロイ済みの CloudFront に転送する
// 例: $env:APP_URL="https://xxxx.cloudfront.net"; npm run dev
const target = process.env.APP_URL;

export default defineConfig({
  plugins: [react()],
  server: target
    ? { proxy: { '/api': { target, changeOrigin: true }, '/config.json': { target, changeOrigin: true } } }
    : undefined,
});
