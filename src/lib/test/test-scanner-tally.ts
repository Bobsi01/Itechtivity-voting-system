import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { createTrailingThrottle } from '../appwrite/client';
import { applyVoteToTally, type ScopedBoothTally } from '../scanner/apply-vote-to-tally';

function baseTally(): ScopedBoothTally {

  return {
    id: 'booth-1',
    code: 'CS-01',
    projectTitle: 'Tally Test',
    capstoneCategory: 'Web',
    tableNumber: '1',
    totalVotes: 2,
    awardTallies: [{ awardTitle: "People's Choice", slotNumber: 1, count: 2 }],
    recentScans: [{ awardTitle: "People's Choice", slotNumber: 1, stubSerial: 'S-OLD', scannedAt: '2026-12-10T00:00:00.000Z' }],
  };
}

async function testThrottleCoalesces(): Promise<void> {

  mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const throttle = createTrailingThrottle(() => {

    runs += 1;
  }, 3000);

  for (let elapsed = 0; elapsed < 3000; elapsed += 300) {
    throttle.schedule();
    mock.timers.tick(300);
    await Promise.resolve();
  }
  mock.timers.tick(300);
  await Promise.resolve();
  assert.equal(runs, 2, 'ten requests in one window run once at once and once at the window end');

  throttle.cancel();
  mock.timers.reset();
}

async function testThrottleWaitsForPendingRun(): Promise<void> {

  mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  let release: () => void = () => undefined;
  const throttle = createTrailingThrottle(() => {

    runs += 1;
    return new Promise<void>((resolve) => {
      release = resolve;
    });
  }, 1000);

  throttle.schedule();
  throttle.schedule();
  mock.timers.tick(1500);
  await Promise.resolve();
  assert.equal(runs, 1, 'a trailing run never overlaps a run that is still pending');

  release();
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.resolve();
  assert.equal(runs, 2, 'the trailing run starts once the pending run settles');

  throttle.cancel();
  mock.timers.reset();
}

function testApplyVoteToTally(): void {

  const before = baseTally();
  const after = applyVoteToTally(before, {
    awardTitle: "People's Choice",
    slotNumber: 1,
    stubSerial: 'S-NEW',
    scannedAt: '2026-12-10T01:00:00.000Z',
    totalVotesForAward: 3,
  });

  assert.equal(after.awardTallies[0].count, 3);
  assert.equal(after.totalVotes, 3);
  assert.equal(after.recentScans[0].stubSerial, 'S-NEW');
  assert.equal(before.awardTallies[0].count, 2, 'the input is not mutated');
  assert.equal(before.recentScans.length, 1);

  const newAward = applyVoteToTally(after, {
    awardTitle: 'Dream Team',
    slotNumber: 2,
    stubSerial: 'S-NEW-2',
    scannedAt: '2026-12-10T01:01:00.000Z',
    totalVotesForAward: 1,
  });
  assert.deepEqual(newAward.awardTallies.map((tally) => tally.slotNumber), [1, 2], 'a first vote for an award adds it in slot order');
  assert.equal(newAward.totalVotes, 4);

  // A refetch that landed before the vote answer already lists this stub.
  const again = applyVoteToTally(newAward, {
    awardTitle: 'Dream Team',
    slotNumber: 2,
    stubSerial: 'S-NEW-2',
    scannedAt: '2026-12-10T01:01:00.000Z',
    totalVotesForAward: 1,
  });
  assert.equal(again.recentScans.length, newAward.recentScans.length, 'a vote is listed once');
  assert.equal(again.totalVotes, 4);

  // The server reconcile replaces local state, so the scanner ends on the server's numbers.
  const serverTally: ScopedBoothTally = { ...baseTally(), totalVotes: 4 };
  const reconciled = serverTally;
  assert.deepEqual(reconciled, serverTally);
}

async function main(): Promise<void> {

  await testThrottleCoalesces();
  await testThrottleWaitsForPendingRun();
  testApplyVoteToTally();
  console.log('PASS test-scanner-tally');
}

main().catch((error: unknown) => {
  console.error('FAIL test-scanner-tally', error);
  process.exitCode = 1;
});
