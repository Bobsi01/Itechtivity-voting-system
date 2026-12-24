import assert from 'node:assert/strict';
import { hasBatchInProgress } from '../production/batch-progress';
import { matchesBatchSearch } from '../production/batch-search';

const file = {
  batchNumber: 20,
  fileName: 'bingo-batch-020-cards-1-28.pdf',
  firstSerial: 'B27-B20-0001',
  lastSerial: 'B27-B20-0028',
};

const matching = [
  '', '   ',
  '#B27-B20-0014', 'b27-b20-0014', 'B27-B20-0014', '#B27-B20-0014-S3', 'MASTER:B27-B20-0014',
  'B27-B20-0001', 'B27-B20-0028',
  'batch 20', 'Batch #20', '20', '#20',
  'bingo-batch-020', 'b27-b20',
];
for (const query of matching) {
  assert.equal(matchesBatchSearch(file, query), true, `expected a match for "${query}"`);
}

const notMatching = ['B27-B20-0029', 'B27-B20-0000', 'B27-B21-0014', '#B27-B21-0014-S3', 'batch 2', '2', 'batch 21', 'nothing'];
for (const query of notMatching) {
  assert.equal(matchesBatchSearch(file, query), false, `expected no match for "${query}"`);
}

// Batch numbers may have more than two digits.
const large = { batchNumber: 140, fileName: 'bingo-batch-140-cards-1-4.pdf', firstSerial: 'B27-B140-0001', lastSerial: 'B27-B140-0004' };
assert.equal(matchesBatchSearch(large, '#B27-B140-0003'), true);
assert.equal(matchesBatchSearch(large, 'B27-B14-0003'), false);

// A batch with no cards yet (generating or failed) is found by number or file name only.
const empty = { batchNumber: 7, fileName: 'bingo-batch-007-cards-1-4.pdf' };
assert.equal(matchesBatchSearch(empty, '7'), true);
assert.equal(matchesBatchSearch(empty, 'B27-B07-0001'), false);

console.log('PASS batch search: any serial in a batch, stub serials, batch numbers and file names.');

// A reload loses the page's own busy state, so the history list says whether a batch is being made.
assert.equal(hasBatchInProgress([]), false);
assert.equal(hasBatchInProgress([{ status: 'COMPLETED' }, { status: 'FAILED' }]), false);
assert.equal(hasBatchInProgress([{ status: 'COMPLETED' }, { status: 'GENERATING' }]), true);

console.log('PASS batch progress: an unfinished batch in the history counts as in progress.');
