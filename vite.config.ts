import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { createNebulaServer, type NebulaServerInstance } from './server/createApp.ts';

const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const packageVersion = (JSON.parse(readFileSync(path.join(projectDirectory, 'package.json'), 'utf8')) as { version: string }).version;

function nebulaBackendDevPlugin(): Plugin {
  return {
    name: 'nebula-craft-ncraft-backend',
    apply: 'serve',
    async configureServer(server) {
      let backend: NebulaServerInstance | null = null;
      const ready = createNebulaServer({ projectDirectory, startServices: true }).then((instance) => {
        backend = instance;
        if (server.httpServer) {
          instance.attachWebSocket(server.httpServer as unknown as import('node:http').Server);
        }
        return instance;
      });
      ready.catch((error) => {
        console.error('[Nebula Craft] Failed to initialize backend:', error);
      });

      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '/';
        if (!url.startsWith('/api/') && url !== '/api') {
          next();
          return;
        }
        void ready.then((instance) => {
          instance.app(req as unknown as import('express').Request, res as unknown as import('express').Response, next);
        }).catch((error) => {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Backend initialization failed.' }));
        });
      });

      server.httpServer?.once('close', () => {
        if (backend) void backend.shutdown();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), nebulaBackendDevPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(packageVersion),
  },
  resolve: {
    alias: {
      '@': projectDirectory,
    },
  },
  build: {
    // Keep the framework/runtime bytes in cacheable vendor chunks so dashboard
    // updates do not invalidate the whole bundle for returning browsers.
    rollupOptions: {
      output: {
        manualChunks: (id: string) => {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules[\\/](motion|framer-motion)[\\/]/.test(id)) return 'vendor-motion';
          if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'vendor-react';
          return 'vendor';
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    hmr: false,
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
  },
});
