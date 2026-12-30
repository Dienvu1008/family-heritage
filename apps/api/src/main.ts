import { buildApp } from './app.js';
import { migrate, openPglite, openPostgres } from './db.js';

const url = process.env.DATABASE_URL;
const db = url ? await openPostgres(url) : await openPglite(process.env.PGLITE_DIR ?? './.pglite-data');
if (!url) console.warn('DATABASE_URL not set: using embedded PGlite (development only).');
const applied = await migrate(db);
if (applied.length) console.log('Applied migrations:', applied.join(', '));
const app = await buildApp({ db });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: process.env.HOST ?? '127.0.0.1' });
console.log('API listening');
