import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const allFunctions = [
  'cleanup-idempotency-sessions',
  'compute-leaderboard-snapshot',
  'generate-bingo-pdf',
  'keep-warm-orchestrator',
];

for (const fnName of allFunctions) {
  const pkgPath = path.join(process.cwd(), 'functions', fnName, 'package.json');
  const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
  const deps = pkg.dependencies || {};
  assert.equal('pg' in deps, false, `${fnName}: pg dependency must be removed`);
  assert.equal('node-appwrite' in deps, true, `${fnName}: node-appwrite dependency must be present`);
}

const workers = [
  { name: 'cleanup-idempotency-sessions', exportName: 'createAppwriteTablesDbConfig' },
  { name: 'compute-leaderboard-snapshot', exportName: 'createAppwriteTablesDbConfig' },
  { name: 'generate-bingo-pdf', exportName: 'createAppwritePdfConfig' },
];

for (const { name, exportName } of workers) {
  const mod = await import(`../../../functions/${name}/src/database-config.js`);
  const factory = mod[exportName];
  assert.equal(typeof factory, 'function', `${name}: ${exportName} must be exported`);
  assert.throws(() => factory({}), /MISSING_APPWRITE_API_KEY/);

  const config = factory({
    APPWRITE_API_KEY: 'test-only-api-key',
    APPWRITE_ENDPOINT: 'https://sgp.cloud.appwrite.io/v1',
    APPWRITE_PROJECT_ID: 'itechtivity-2027',
  });
  assert.ok(config.tablesDB, `${name}: tablesDB client must be constructed`);
  assert.equal(config.coreDatabaseId, 'itech2027-core');
  console.log(`${name}: verified node-appwrite TablesDB config and pg removal`);
}
