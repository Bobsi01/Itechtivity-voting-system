import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { assertWriteTarget } from '../../../scripts/lib/live-project-guard';

const liveProjectId = 'itechtivity-2027';
const unguardedSuites: string[] = [];

for (const projectId of [liveProjectId, ` ${liveProjectId} `, undefined, '']) {
  assert.throws(
    () => assertWriteTarget({ projectId, liveProjectId, allowLive: false }),
    /^Error: \[REFUSED\]/,
    `project "${projectId}" must be refused without --live`
  );
}

assert.doesNotThrow(() => assertWriteTarget({ projectId: liveProjectId, liveProjectId, allowLive: true }));
assert.doesNotThrow(() => assertWriteTarget({ projectId: 'itechtivity-2027-local', liveProjectId, allowLive: false }));

// A suite without mocks reaches the real database, so the guard has to load before anything else
for (const folder of ['src/lib/test', 'src/lib/pdf', 'src/lib/crypto']) {
  for (const file of fs.readdirSync(folder).filter((name) => folder === 'src/lib/test' || name.startsWith('test-'))) {
    const source = fs.readFileSync(path.join(folder, file), 'utf8');
    const usesRealDatabase = /getTablesDB\(/.test(source) && !/from ['"]node:test['"]/.test(source);
    if (!usesRealDatabase) continue;

    const firstImport = source.match(/^import .*$/m)?.[0] ?? '';
    unguardedSuites.push(...(/isolated-env['"];/.test(firstImport) ? [] : [`${folder}/${file}`]));
  }
}
assert.deepEqual(unguardedSuites, [], 'These suites use the real database and must import isolated-env first');

console.log('PASS live project guard: live and unset targets need --live, and database suites load the guard first.');
