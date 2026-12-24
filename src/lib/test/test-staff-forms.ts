import assert from 'node:assert/strict';
import { matchesSearch } from '../ui/search';
import { keepDraft, readDraft, settleDraft, type BoothProfileFields } from '../booths/profile-draft';

assert.equal(matchesSearch('CS-05 Smart Farm IoT', '  cs-05  '), true, 'spaces around the search text are ignored');
assert.equal(matchesSearch('CS-05 Smart Farm IoT', ' CS-05'), true);
assert.equal(matchesSearch('CS-05 Smart Farm IoT', 'smart farm'), true, 'spaces between words still count');
assert.equal(matchesSearch('CS-05 Smart Farm IoT', 'CS-06'), false);
assert.equal(matchesSearch('CS-05 Smart Farm IoT', '   '), true, 'only spaces is no search');
console.log('PASS search ignores spaces around the typed text.');

const browser = new EventTarget();
Object.assign(globalThis, { window: browser });

function warnsBeforeLeaving(): boolean {

  const event = new Event('beforeunload', { cancelable: true });
  browser.dispatchEvent(event);
  return event.defaultPrevented;
}

const saved: BoothProfileFields = {
  projectTitle: 'AgriSense',
  description: '',
  websiteUrl: '',
  teamMembers: 'Santos',
  logoUrl: '',
  coverUrl: '',
};

assert.equal(warnsBeforeLeaving(), false);
keepDraft('booth-1', { ...saved, projectTitle: 'AgriSense ' }, saved);
assert.deepEqual(readDraft('booth-1'), {}, 'spaces the save would trim are not a change');
assert.equal(warnsBeforeLeaving(), false);

keepDraft('booth-1', { ...saved, description: 'Typed but not saved' }, saved);
assert.deepEqual(readDraft('booth-1'), { description: 'Typed but not saved' }, 'only changed fields are kept');
assert.deepEqual(readDraft('booth-2'), {}, 'another booth never sees the draft');
assert.equal(warnsBeforeLeaving(), true, 'reload or close asks first');

keepDraft('booth-1', saved, saved);
assert.equal(warnsBeforeLeaving(), false, 'undoing the change stops the warning');

keepDraft('booth-1', { ...saved, description: 'Sent', teamMembers: 'Santos, Cruz' }, saved);
settleDraft('booth-1', { ...saved, description: 'Sent', teamMembers: 'Santos, Cruz' });
assert.deepEqual(readDraft('booth-1'), {}, 'a save clears what it stored');
assert.equal(warnsBeforeLeaving(), false);

console.log('PASS booth profile draft: kept across tabs, warned before leaving, cleared by a save.');
