import assert from 'node:assert/strict';
import { podiumPlaces, rankByVotes } from '@/lib/awards/standings';
import { hasDuplicateTitles } from '@/lib/awards/titles';

interface Entry {
  votes: number;
  code: string;
}

const rank = (votes: number[]) =>
  rankByVotes(votes.map((count, index): Entry => ({ votes: count, code: `CS-0${index + 1}` })), (entry) => entry.votes, (entry) => entry.code);
const podium = (votes: number[]) =>
  podiumPlaces(rank(votes)).map((place) => ({
    codes: place.entries.map((entry) => entry.code).join(' '),
    isTied: place.isTied,
    isSkipped: place.isSkipped,
  }));

assert.deepEqual(rank([5, 3, 1]).map((entry) => entry.rank), [1, 2, 3]);
assert.deepEqual(rank([4, 4, 2]).map((entry) => entry.rank), [1, 1, 3]);
assert.deepEqual(rank([4, 4, 2]).map((entry) => entry.isTied), [true, true, false]);
assert.deepEqual(rank([5, 2, 2, 2, 2]).map((entry) => entry.rank), [1, 2, 2, 2, 2]);
assert.deepEqual(rank([1, 3, 3]).map((entry) => entry.item.code), ['CS-02', 'CS-03', 'CS-01'], 'most votes first, then booth code');
assert.deepEqual(rank([]), []);

assert.deepEqual(podium([4, 4, 2]), [
  { codes: 'CS-01 CS-02', isTied: true, isSkipped: false },
  { codes: '', isTied: false, isSkipped: true },
  { codes: 'CS-03', isTied: false, isSkipped: false },
]);
assert.deepEqual(podium([5, 2, 2, 2, 2]), [
  { codes: 'CS-01', isTied: false, isSkipped: false },
  { codes: 'CS-02 CS-03 CS-04 CS-05', isTied: true, isSkipped: false },
  { codes: '', isTied: false, isSkipped: true },
]);
assert.deepEqual(podium([5, 4, 3, 3])[2], { codes: 'CS-03 CS-04', isTied: true, isSkipped: false }, 'everyone tied for third is listed');
assert.deepEqual(podium([2, 2, 2]).map((place) => place.isSkipped), [false, true, true]);
assert.deepEqual(podium([3]).map((place) => place.isSkipped), [false, false, false], 'an empty place is not a skipped one');
assert.deepEqual(podium([2, 2]).map((place) => place.isSkipped), [false, true, false]);

assert.equal(hasDuplicateTitles(['Dream Team', ' dream  team ']), true);
assert.equal(hasDuplicateTitles(['A1', 'B1']), false);

console.log('PASS award standings: shared ranks, ties, skipped places, unique titles.');
