import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { coverCrop, createSteadyReader, readSoleQr } from '@/lib/scanner/frame';

const FRAME = 640;

interface Placed {
  text: string;
  x: number;
  y: number;
  size: number;
}

function paint(codes: Placed[]) {

  const data = new Uint8ClampedArray(FRAME * FRAME * 4).fill(255);
  for (const { text, x, y, size } of codes) {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    const moduleSize = size / modules.size;
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) {
        if (!modules.get(Math.floor(row / moduleSize), Math.floor(column / moduleSize))) continue;
        const offset = ((y + row) * FRAME + x + column) * 4;
        data[offset] = data[offset + 1] = data[offset + 2] = 0;
      }
    }
  }
  return { data, width: FRAME, height: FRAME };
}

const stubCode = (slot: number) => Buffer.from(`B27-B01-0001-S${slot}|${slot}|AbCdEfGhIjKlMnOpQrStUv${slot}x`).toString('base64url');

/** Seeded, so every run checks the same frames. */
function twoCodeFrames(count: number): Placed[][] {

  let seed = 7;
  const random = (limit: number) => {

    seed = (seed * 16807) % 2147483647;
    return seed % limit;
  };

  const frames: Placed[][] = [];
  while (frames.length < count) {
    const base = 90 + random(150);
    const [first, second] = [1, 2].map((slot) => {

      const size = base + random(40) - 20;
      return { text: stubCode(slot), x: 12 + random(FRAME - size - 24), y: 12 + random(FRAME - size - 24), size };
    });
    const isApart = first.x > second.x + second.size + 16 || second.x > first.x + first.size + 16
      || first.y > second.y + second.size + 16 || second.y > first.y + first.size + 16;
    if (isApart) frames.push([first, second]);
  }
  return frames;
}

function testCrop(): void {

  assert.deepEqual(coverCrop(640, 480, 268, 268), { x: 80, y: 0, width: 480, height: 480 }, 'a wide video loses its sides');
  assert.deepEqual(coverCrop(480, 640, 268, 268), { x: 0, y: 80, width: 480, height: 480 }, 'a tall video loses top and bottom');
  assert.deepEqual(coverCrop(640, 640, 268, 268), { x: 0, y: 0, width: 640, height: 640 }, 'a square video is shown whole');
  assert.deepEqual(coverCrop(640, 480, 200, 100), { x: 0, y: 80, width: 640, height: 320 }, 'follows a preview that is not square');
  assert.deepEqual(coverCrop(1280, 720, 0, 0), { x: 280, y: 0, width: 720, height: 720 }, 'an unmeasured preview is taken as square');
}

function testSoleCode(): void {

  const single = () => paint([{ text: stubCode(1), x: 100, y: 100, size: 260 }]);
  assert.equal(readSoleQr(jsQR, single()), stubCode(1), 'one code in view is read');
  assert.equal(readSoleQr(jsQR, paint([])), null);

  const frames = twoCodeFrames(40);
  const plainReads = frames.filter((codes) => jsQR(paint(codes).data, FRAME, FRAME)).length;
  assert.ok(plainReads > 5, `the decoder alone picks one of two codes in some frames (${plainReads} of 40)`);

  const picked = frames.filter((codes) => readSoleQr(jsQR, paint(codes)) !== null).length;
  assert.equal(picked, 0, 'two codes in view read nothing');

  let decodes = 0;
  const counting: typeof jsQR = (...args) => {

    decodes += 1;
    return jsQR(...args);
  };
  assert.equal(readSoleQr(counting, single(), undefined, stubCode(1)), stubCode(1));
  assert.equal(decodes, 1, 'a code already found alone costs one decode per camera frame');
}

function testSteadyReader(): void {

  const steady = createSteadyReader();
  const trustedPerFrame: Array<string | undefined> = [];
  const see = (code: string | null) => steady((trusted) => {

    trustedPerFrame.push(trusted);
    return code;
  });

  assert.equal(see('S1'), null, 'one lucky frame is not enough');
  assert.equal(see('S2'), null, 'two different codes in a row are two codes in view');
  assert.equal(see(null), null);
  assert.equal(see('S2'), null, 'a gap starts over');
  assert.equal(see('S2'), 'S2', 'the same lone code twice in a row is read');
  assert.equal(see('S2'), 'S2');
  assert.deepEqual(trustedPerFrame, [undefined, undefined, undefined, undefined, undefined, 'S2'], 'only a confirmed code skips the check for a second one');
}

testCrop();
testSoleCode();
testSteadyReader();
console.log('PASS scan frame: only the visible square, and never one of several codes.');
