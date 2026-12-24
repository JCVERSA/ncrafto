import express from 'express';
import { access } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { createNebulaServer } from './server/createApp.ts';
import { resolvePanelPort } from './server/panelPort.ts';
import { requireHttpsInProduction } from './server/security.ts';

const projectDirectory = process.cwd();
const port = resolvePanelPort();
const backend = await createNebulaServer({ projectDirectory, startServices: false });

const staticDirectory = path.resolve(projectDirectory, 'dist');
backend.app.use(requireHttpsInProduction);
backend.app.use(express.static(staticDirectory, { index: false, fallthrough: true }));
backend.app.get('*', async (_request, response) => {
  try {
    await access(path.join(staticDirectory, 'index.html'));
    response.sendFile(path.join(staticDirectory, 'index.html'));
  } catch {
    response.status(503).type('text/plain').send('Nebula Craft UI is not built. Run npm run build first.');
  }
});

const httpServer = createServer(backend.app);
backend.attachWebSocket(httpServer);

httpServer.listen(port, '0.0.0.0', () => {
  console.info(`[Nebula Craft] n-craft core server listening on 0.0.0.0:${port}`);
  backend.startServices();
  if (backend.auth.setupRequired) {
    console.info('[Nebula Craft] First-run setup enabled: claim an owner password from the sign-in screen or configure PANEL_TOKEN.');
  }
});

let shuttingDown = false;
const shutdown = async (signal: NodeJS.Signals) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`[Nebula Craft] ${signal} received; shutting down gracefully.`);
  const closed = new Promise<void>((resolve) => {
    if (!httpServer.listening) return resolve();
    httpServer.close(() => resolve());
  });
  await backend.shutdown();
  await closed;
  process.exitCode = 0;
};

process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
process.once('SIGINT', () => { void shutdown('SIGINT'); });
