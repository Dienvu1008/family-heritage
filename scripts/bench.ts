/**
 * Performance benchmark on a synthetic clan (see docs/planning/capacity.md).
 *   npm run bench                     # PGlite (embedded, single-threaded WASM: pessimistic)
 *   TEST_DATABASE_URL=... npm run bench   # real PostgreSQL
 * BENCH_PERSONS (default 20000), BENCH_BRANCHES (default 200), BENCH_GRANTS (default 300).
 */
import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { authorize, effectiveGrants, mapBranchTree, type Grant } from '../packages/core/src/index.js';
import { buildApp } from '../apps/api/src/app.js';
import { migrate, openPglite, openPostgres } from '../apps/api/src/db.js';

const N = Number(process.env.BENCH_PERSONS ?? 20000);
const NB = Number(process.env.BENCH_BRANCHES ?? 200);
const NG = Number(process.env.BENCH_GRANTS ?? 300);

const db = process.env.TEST_DATABASE_URL ? await openPostgres(process.env.TEST_DATABASE_URL) : await openPglite();
await migrate(db);
const app = await buildApp({ db, authRateLimit: { max: 100000, timeWindow: '1 minute' } });
const inject = async (token: string, method: string, url: string, payload?: unknown) => {
  const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
  if (r.statusCode >= 400) throw new Error(`${method} ${url} -> ${r.statusCode} ${r.body.slice(0, 200)}`);
  return r;
};

const reg = JSON.parse((await app.inject({ method: 'POST', url: '/auth/register', payload: { email: `bench.${Date.now()}@example.test`, password: 'bench password 123', displayName: 'Bench', session: 'bearer' } })).body);
const T = reg.token as string;
const clan = JSON.parse((await inject(T, 'POST', '/clans', { name: 'Bench clan' })).body).id as string;

// ---- synthetic data: a branching lineage, ~2 children per couple, spouses from outside -------------
const t0 = performance.now();
const branches: string[] = [];
for (let i = 0; i < NB; i++) {
  const id = randomUUID();
  const parent = i === 0 ? null : branches[Math.floor((i - 1) / 4)]!;
  await db.query('INSERT INTO branches (id, clan_id, parent_id, name) VALUES ($1,$2,$3,$4)', [id, clan, parent, `Chi ${i}`]);
  branches.push(id);
}
const ids: string[] = [];
const batch = async (rows: unknown[][], sql: (n: number) => string) => {
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    await db.query(sql(chunk.length), chunk.flat());
  }
};
const personRows: unknown[][] = [];
for (let i = 0; i < N; i++) {
  const id = randomUUID(); ids.push(id);
  personRows.push([id, clan, branches[i % NB], reg.accountId, `Nguyễn Văn ${i.toString(36)}`, i % 2 ? 'FEMALE' : 'MALE']);
}
await batch(personRows, n => `INSERT INTO persons (id, clan_id, branch_id, owner_id, full_name, sex) VALUES ${
  Array.from({ length: n }, (_, k) => `($${k * 6 + 1},$${k * 6 + 2},$${k * 6 + 3},$${k * 6 + 4},$${k * 6 + 5},$${k * 6 + 6})`).join(',')}`);
const relRows: unknown[][] = [];
for (let i = 1; i < N; i++) {
  const parent = ids[Math.floor((i - 1) / 2)]!; // binary-ish lineage -> depth ~ log2(N)... make it deeper:
  const deepParent = i < N / 2 ? ids[i - 1]! : parent; // half the clan forms long chains (deep ancestry)
  relRows.push([clan, 'PARENT_CHILD', i % 3 === 0 ? parent : deepParent, ids[i], 'BIOLOGICAL', reg.accountId]);
}
await batch(relRows, n => `INSERT INTO relationships (clan_id, type, person_a, person_b, subtype, created_by) VALUES ${
  Array.from({ length: n }, (_, k) => `($${k * 6 + 1},$${k * 6 + 2},$${k * 6 + 3},$${k * 6 + 4},$${k * 6 + 5},$${k * 6 + 6})`).join(',')} ON CONFLICT DO NOTHING`);
console.log(`Seeded ${N} persons, ${relRows.length} parent-child edges, ${NB} branches in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// Other clans on the same server: queries for the bench clan must not slow down with unrelated data.
const OC = Number(process.env.BENCH_OTHER_CLANS ?? 10), OP = Number(process.env.BENCH_OTHER_PERSONS ?? 1000);
const t1 = performance.now();
for (let c = 0; c < OC; c++) {
  const other = JSON.parse((await inject(T, 'POST', '/clans', { name: `Other clan ${c}` })).body).id as string;
  await batch(Array.from({ length: OP }, (_, i) => [randomUUID(), other, null, reg.accountId, `Trần Thị ${c}-${i.toString(36)}`, 'FEMALE']),
    n => `INSERT INTO persons (id, clan_id, branch_id, owner_id, full_name, sex) VALUES ${
      Array.from({ length: n }, (_, k) => `($${k * 6 + 1},$${k * 6 + 2},$${k * 6 + 3},$${k * 6 + 4},$${k * 6 + 5},$${k * 6 + 6})`).join(',')}`);
}
if (OC) console.log(`Seeded ${OC} other clans x ${OP} persons in ${((performance.now() - t1) / 1000).toFixed(1)} s`);
await db.query('ANALYZE');

async function measure(name: string, runs: number, fn: (i: number) => Promise<unknown>) {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) { const s = performance.now(); await fn(i); times.push(performance.now() - s); }
  times.sort((a, b) => a - b);
  const p = (q: number) => times[Math.min(times.length - 1, Math.floor(q * times.length))]!.toFixed(1);
  console.log(`${name.padEnd(44)} p50 ${p(0.5).padStart(7)} ms   p95 ${p(0.95).padStart(7)} ms   (n=${runs})`);
}

await measure('person search (prefix, limit 50)', 50, i => inject(T, 'GET', `/clans/${clan}/persons?q=${(i * 37).toString(36).slice(0, 2)}`));
await measure('ancestors depth 30 (deep chain)', 30, i => inject(T, 'GET', `/clans/${clan}/persons/${ids[Math.floor(N / 2) - 1 - i]}/ancestors?depth=30`));
await measure('descendants depth 5', 30, i => inject(T, 'GET', `/clans/${clan}/persons/${ids[i * 10]}/descendants?depth=5`));
await measure('person detail', 50, i => inject(T, 'GET', `/clans/${clan}/persons/${ids[i * 7]}`));
await measure('claim submission (approve in one step)', 30, i => inject(T, 'POST', `/clans/${clan}/persons/${ids[i]}/claims`, { field: 'OCCUPATION', value: { text: `nghề ${i}` }, approveReason: 'bench' }));
await measure('spouse relationship insert', 20, i => inject(T, 'POST', `/clans/${clan}/relationships`, { type: 'SPOUSE', personA: ids[N - 1 - i], personB: ids[N - 100 - i], subtype: 'MARRIAGE' }));
// Worst case: the new parent sits at the bottom of a ~N/2-generation chain, so the cycle check walks every ancestor.
await measure(`parent-child insert, cycle check over ${Math.floor(N / 2)} ancestors`, 10, i => inject(T, 'POST', `/clans/${clan}/relationships`, { type: 'PARENT_CHILD', personA: ids[Math.floor(N / 2) - 1 - i], personB: ids[N - 1 - i], subtype: 'ADOPTIVE' }));

// Pure authorization: many grants and branches (server evaluates this per request).
const tree = mapBranchTree(branches.map((b, i) => ({ clanId: clan, branchId: b, parentId: i === 0 ? null : branches[Math.floor((i - 1) / 4)]! })));
const root: Grant = { id: 'root', subjectId: 'admin', role: 'CLAN_ADMIN', scope: { clanId: clan, branchId: null }, grantedByGrantId: null, grantedBy: null, createdAt: new Date(0), expiresAt: null, revokedAt: null };
const grants: Grant[] = [root];
for (let i = 0; i < NG; i++) grants.push({ id: `g${i}`, subjectId: `u${i}`, role: i % 3 ? 'EDITOR' : 'BRANCH_MANAGER', scope: { clanId: clan, branchId: branches[i % NB]! },
  grantedByGrantId: 'root', grantedBy: 'admin', createdAt: new Date(0), expiresAt: null, revokedAt: null });
await measure(`authorize() with ${NG} grants, ${NB} branches`, 200, async i => authorize(grants, tree, `u${i % NG}`, 'person.edit', { clanId: clan, branchId: branches[(i * 13) % NB]! }));
await measure('effectiveGrants() (chain validation)', 200, async () => effectiveGrants(grants, tree, new Date()));
await measure('full request authz context (load + validate)', 50, () => inject(T, 'GET', `/clans/${clan}/me`));

// Bulk reads used by offline download and export.
const subtree = branches[Math.min(5, NB - 1)]!;
await measure('offline snapshot (one branch subtree)', 5, () => inject(T, 'GET', `/clans/${clan}/offline-snapshot?branchId=${subtree}`));
await measure(`GEDCOM export (${N} persons)`, 3, () => inject(T, 'GET', `/clans/${clan}/export.ged`));

// Concurrency: many family members browsing at once (in-process; measures server + database work).
async function concurrent(name: string, total: number, width: number, fn: (i: number) => Promise<unknown>) {
  const times: number[] = []; let next = 0;
  const s = performance.now();
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < total) { const i = next++; const a = performance.now(); await fn(i); times.push(performance.now() - a); }
  }));
  const wall = (performance.now() - s) / 1000;
  times.sort((a, b) => a - b);
  const p = (q: number) => times[Math.min(times.length - 1, Math.floor(q * times.length))]!.toFixed(1);
  console.log(`${name.padEnd(44)} p50 ${p(0.5).padStart(7)} ms   p95 ${p(0.95).padStart(7)} ms   ${(total / wall).toFixed(0)} req/s (n=${total}, ${width} parallel)`);
}
const mixed = (i: number) => i % 3 === 0 ? inject(T, 'GET', `/clans/${clan}/persons?q=${(i * 37).toString(36).slice(0, 2)}`)
  : i % 3 === 1 ? inject(T, 'GET', `/clans/${clan}/persons/${ids[(i * 7) % N]}`)
  : inject(T, 'GET', `/clans/${clan}/persons/${ids[(i * 11) % N]}/descendants?depth=3`);
await concurrent('mixed reads (search/detail/tree)', 300, 1, mixed);
await concurrent('mixed reads (search/detail/tree)', 300, 20, mixed);

const size = await db.query<any>("SELECT pg_size_pretty(pg_database_size(current_database())) AS s");
console.log(`Database size: ${size.rows[0].s}`);
await app.close();
await db.close();
