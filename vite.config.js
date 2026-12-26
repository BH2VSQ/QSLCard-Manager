import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// Use localhost so Node can select the available loopback family (IPv6 or IPv4).
// The API server listens on the IPv6 wildcard in dual-stack mode, which accepts
// both ::1 and 127.0.0.1. Override this when the API server is remote or when
// a specific address family is required:
//   IPv6: $env:QSL_DEV_API_TARGET = 'http://[::1]:7055'
//   IPv4: $env:QSL_DEV_API_TARGET = 'http://127.0.0.1:7055'
//   LAN:  $env:QSL_DEV_API_TARGET = 'http://192.168.1.10:7055'
const API_PROXY_TARGET = process.env.QSL_DEV_API_TARGET || 'http://localhost:7055';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 7054,
    host: '::', // IPv6 通配监听；在支持双栈的系统上同时接受 IPv4 和 IPv6
    strictPort: true,
    proxy: {
      '/api': {
        target: API_PROXY_TARGET,
        changeOrigin: true,
      },
      '/temp': {
        target: API_PROXY_TARGET,
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
