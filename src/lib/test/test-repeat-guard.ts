import assert from 'node:assert/strict';
import { createRepeatGuard } from '@/lib/scanner/repeat-guard';

const guard = createRepeatGuard(3000);

assert.equal(guard.isRepeat('A', 0), false);
assert.equal(guard.isRepeat('A', 50), false, 'a stub without a final answer is submitted again');

guard.settle('A', 100);
assert.equal(guard.isRepeat('A', 2000), true);
assert.equal(guard.isRepeat('A', 4500), true, 'still in view, so the hold extends');
assert.equal(guard.isRepeat('B', 4600), false, 'a different stub is read at once');
assert.equal(guard.isRepeat('A', 7600), false, 'after 3 s out of view it is a new scan');

const stripGuard = createRepeatGuard(3000);
stripGuard.settle('A', 0);
stripGuard.settle('B', 1000);
assert.equal(stripGuard.isRepeat('A', 2000), true, 'two used stubs in view stay settled');
assert.equal(stripGuard.isRepeat('B', 3000), true);
assert.equal(stripGuard.isRepeat('A', 4500), true, 'each stub keeps its own hold');
assert.equal(stripGuard.isRepeat('B', 6500), false, 'only B left the view for 3 s');

console.log('PASS repeat guard: stubs held in view are read once each.');
