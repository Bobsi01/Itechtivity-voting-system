import assert from 'node:assert/strict';
import { restoreFocus } from '../ui/use-modal-focus';

const body = {};
const page: { activeElement: unknown; body: unknown } = { activeElement: body, body };
const observers: Array<() => void> = [];
let disconnects = 0;

class FakeObserver {
  constructor(private readonly onChange: () => void) {}
  observe(): void {
    observers.push(this.onChange);
  }
  disconnect(): void {
    disconnects += 1;
  }
}

Object.assign(globalThis, { document: page, MutationObserver: FakeObserver });

function button(isDisabled: boolean) {

  const element = {
    isDisabled,
    isConnected: true,
    focusCount: 0,
    matches: () => element.isDisabled,
    focus: () => {
      if (element.isDisabled) return;
      element.focusCount += 1;
      page.activeElement = element;
    },
  };
  return element;
}

function restore(element: ReturnType<typeof button>): void {

  page.activeElement = body;
  observers.length = 0;
  disconnects = 0;
  restoreFocus(element as unknown as HTMLElement);
}

const enabled = button(false);
restore(enabled);
assert.equal(enabled.focusCount, 1, 'an enabled trigger is focused at once');
assert.equal(observers.length, 0);

// access-4: the event switch is disabled while the change saves
const saving = button(true);
restore(saving);
assert.equal(saving.focusCount, 0);
saving.isDisabled = false;
observers.forEach((notify) => notify());
assert.equal(saving.focusCount, 1, 'focus returns once the switch is enabled again');
assert.equal(disconnects, 1);

const movedOn = button(true);
restore(movedOn);
page.activeElement = button(false);
movedOn.isDisabled = false;
observers.forEach((notify) => notify());
assert.equal(movedOn.focusCount, 0, 'focus is not pulled away from where the user went');
assert.equal(disconnects, 1);

console.log('PASS modal focus: returns to the trigger, after it is enabled again when it was busy.');
