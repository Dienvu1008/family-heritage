import { start } from './config.js';

const { app, db, cfg } = await start();
await app.listen({ port: cfg.port, host: cfg.host });
console.log(`API listening on http://${cfg.host}:${cfg.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}
