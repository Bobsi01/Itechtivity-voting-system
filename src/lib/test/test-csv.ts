import assert from 'node:assert/strict';
import { buildCsv } from '@/lib/export/csv';

const csv = buildCsv(['Name', 'Formula', 'Quote', 'Empty'], [['Peña', '=1+1', 'say "hi"', null], [0, '-5', '@x', undefined]]);

assert.equal(csv.charCodeAt(0), 0xfeff, 'Excel needs the byte order mark to read UTF-8');
assert.deepEqual(csv.slice(1).split('\r\n'), [
  '"Name","Formula","Quote","Empty"',
  '"Peña","\'=1+1","say ""hi""",""',
  '"0","\'-5","\'@x",""',
]);

console.log('PASS csv: UTF-8 mark, formula escaping, quoting.');
