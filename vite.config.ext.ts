import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const rootDir = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(rootDir, 'dist-ext');
const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8')) as {
  version: string;
};

function copyExtensionStaticAssets(): Plugin {
  return {
    name: 'copy-extension-static-assets',
    closeBundle() {
      const manifestSrc = resolve(rootDir, 'src/extension/manifest.json');
      const iconsSrc = resolve(rootDir, 'public-ext/icons');
      const packsSrc = resolve(rootDir, 'public/packs');

      if (!existsSync(manifestSrc)) {
        throw new Error(`Missing manifest: ${manifestSrc}`);
      }
      if (!existsSync(iconsSrc)) {
        throw new Error(`Missing extension icons directory: ${iconsSrc} (run npm run icons:ext first)`);
      }
      if (!existsSync(packsSrc)) {
        throw new Error(`Missing packs directory: ${packsSrc}`);
      }

      mkdirSync(outDir, { recursive: true });
      cpSync(manifestSrc, resolve(outDir, 'manifest.json'));
      cpSync(iconsSrc, resolve(outDir, 'icons'), { recursive: true });
      cpSync(packsSrc, resolve(outDir, 'packs'), { recursive: true });
    },
  };
}

export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [react(), copyExtensionStaticAssets()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    outDir: 'dist-ext',
    emptyOutDir: true,
    target: 'es2023',
    sourcemap: false,
    modulePreload: {
      polyfill: false,
    },
    rollupOptions: {
      input: {
        sidepanel: resolve(rootDir, 'sidepanel.html'),
        background: resolve(rootDir, 'src/extension/background.ts'),
      },
      output: {
        entryFileNames: (chunkInfo) =>
          chunkInfo.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
