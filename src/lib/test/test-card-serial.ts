import assert from 'node:assert/strict';
import { MapSlotSchema } from '@/lib/booths/map-slot-schema';
import { MAP_SLOTS } from '@/lib/booths/map-slots';
import { encodeStubPayload } from '@/lib/crypto/stub-tokens';
import { cleanSerial, parseCardSerial, serialsAfterSale } from '@/lib/registration/card-serial';
import { createLatestOnly } from '@/lib/ui/latest-only';

const testSecret = 'unit_test_only_hmac_secret_with_32_characters';
const stubQrPayload = (serial: string) => encodeStubPayload(serial, Number(serial.slice(-1)), testSecret);

for (const raw of [
  'B27-B20-0014',
  ' #b27-b20-0014 ',
  'MASTER:B27-B20-0014',
  'M-B27-B20-0014',
  'B27-B20-0014-S3',
  '#b27-b20-0014-s3:AB12CD34',
  stubQrPayload('B27-B20-0014-S3'),
]) {
  assert.equal(parseCardSerial(raw), 'B27-B20-0014', `reads ${raw}`);
}
assert.equal(parseCardSerial('B27-B100-0001'), 'B27-B100-0001', 'batch numbers can have three digits');

for (const raw of ['', '#', 'https://example.com', 'random words', 'B27-B20', 'B27-B20-0014-S7', 'QjI3LUJCQkI', '%%%']) {
  assert.equal(parseCardSerial(raw), null, `refuses ${raw}`);
}

assert.equal(cleanSerial(' #b27-b20-0014-s3 '), 'B27-B20-0014-S3');

const latest = createLatestOnly();
const first = latest.begin();
const second = latest.begin();
assert.equal(latest.isLatest(first), false, 'a slow older search must not replace a newer one');
assert.equal(latest.isLatest(second), true);

assert.equal(MAP_SLOTS.length, 52);
assert.equal(MAP_SLOTS[0], 'BOX-01');
assert.equal(MAP_SLOTS[51], 'BOX-52');
assert.equal(MapSlotSchema.safeParse('BOX-52').success, true);
for (const slot of ['BOX-00', 'BOX-53', 'BOX-1', 'box-01', '']) {
  assert.equal(MapSlotSchema.safeParse(slot).success, false, `refuses ${slot}`);
}

const queuedDuringSale = ['B27-B01-0001', 'B27-B01-0002', 'B27-B01-0003'];
assert.deepEqual(
  serialsAfterSale(queuedDuringSale, ['B27-B01-0001', 'B27-B01-0002']),
  ['B27-B01-0003'],
  'a card scanned while the sale was saving stays queued for the next buyer'
);

console.log('PASS card serials, search ordering, and the 52 map slots.');
