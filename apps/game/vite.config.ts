import { defineConfig } from 'vite';

// Tauri expects a fixed port and no screen clearing; same config works in a plain browser.
export default defineConfig({
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
