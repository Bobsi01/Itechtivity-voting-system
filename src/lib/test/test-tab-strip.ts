import assert from 'node:assert/strict';
import { scrollNeededToShow } from '../ui/tab-strip';

const strip = { left: 0, right: 360 };

assert.equal(scrollNeededToShow(strip, { left: 6, right: 120 }), 0, 'a tab in view does not move the strip');
assert.equal(scrollNeededToShow(strip, { left: 500, right: 640 }), 286, 'a tab past the right edge is scrolled in');
assert.equal(scrollNeededToShow(strip, { left: -200, right: -80 }), -206, 'a tab past the left edge is scrolled in');
assert.equal(scrollNeededToShow(strip, { left: 300, right: 400 }), 46, 'a half hidden tab is shown whole');
assert.equal(scrollNeededToShow(strip, { left: 40, right: 500 }), 34, 'a tab wider than the strip shows its start');

console.log('PASS tab strip: the selected tab is brought into view with room for its focus ring.');
