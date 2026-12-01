import { defineConfig } from 'vite';
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

// Stable build filenames let the service worker precache the app shell
// without a build-time manifest injection step.
export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'drop-unused-ort-bundle-asset',
      // ONNX Runtime's bundle contains an import.meta.url reference to the
      // WASM binary, so Vite emits it. The app supplies the same binary via
      // public/ort/ (and wasmPaths), therefore the emitted duplicate is dead
      // weight. Remove it after the build so static hosting stays lean.
      closeBundle() {
        const duplicate = resolve('dist/assets/ort-wasm-simd-threaded.wasm');
        if (existsSync(duplicate)) rmSync(duplicate);
      },
    },
  ],
  resolve: {
    alias: {
      // ffocr only needs the WASM backend. Using the wasm-only ORT bundle
      // halves the download compared with the default JSEP/WebGPU bundle.
      'onnxruntime-web': 'onnxruntime-web/wasm',
    },
  },
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    target: 'es2020',
    cssCodeSplit: false,
    sourcemap: false,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        entryFileNames: 'assets/app.js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: (assetInfo) =>
          assetInfo.names?.some((name) => name.endsWith('.css'))
            ? 'assets/app.css'
            : 'assets/[name][extname]',
      },
    },
  },
});
