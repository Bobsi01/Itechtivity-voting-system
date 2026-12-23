import assert from 'node:assert/strict';
import { assertWriteTarget } from '../../../scripts/lib/live-project-guard';

const liveProjectId = 'itechtivity-2027';

for (const projectId of [liveProjectId, ` ${liveProjectId} `, undefined, '']) {
  assert.throws(
    () => assertWriteTarget({ projectId, liveProjectId, allowLive: false }),
    /^Error: \[REFUSED\]/,
    `project "${projectId}" must be refused without --live`
  );
}

assert.doesNotThrow(() => assertWriteTarget({ projectId: liveProjectId, liveProjectId, allowLive: true }));
assert.doesNotThrow(() => assertWriteTarget({ projectId: 'itechtivity-2027-local', liveProjectId, allowLive: false }));

console.log('PASS live project guard: live and unset targets need --live.');
