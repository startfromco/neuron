import { cpSync } from 'node:fs';
import { join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { excalidrawCanvasPlugin } from './scripts/excalidrawCanvas';

const FONTS = 'node_modules/@excalidraw/excalidraw/dist/prod/fonts';

/** Excalidraw's fonts ship beside index.html, so a Drawing never fetches one from the network (spec section 26). */
const excalidrawFonts: Plugin = {
  name: 'excalidraw-fonts',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url?.startsWith('/fonts/')) req.url = `/${FONTS}${req.url.slice('/fonts'.length)}`;
      next();
    });
  },
  writeBundle(options) {
    cpSync(FONTS, join(options.dir!, 'fonts'), { recursive: true });
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), excalidrawFonts, excalidrawCanvasPlugin()],
  resolve: { alias: { '@': join(import.meta.dirname, 'src/renderer') } },
});
