import assert from 'node:assert/strict';
import { describeApiError, describeSignInError, needsSignIn } from '@/lib/http/api-error';
import { staffFetch } from '@/lib/http/staff-fetch';

assert.equal(describeApiError(401, { error: 'UNAUTHENTICATED' }, 'x'), 'Your session ended. Sign in again.');
assert.equal(describeApiError(429, {}, 'x', '290'), 'Too many attempts. Try again in 5 minutes.');
assert.equal(describeApiError(429, {}, 'x', '60'), 'Too many attempts. Try again in 1 minute.');
assert.equal(describeApiError(429, {}, 'x', '40'), 'Too many attempts. Try again in 40 seconds.');
assert.equal(describeApiError(429, {}, 'x', '1'), 'Too many attempts. Try again in 1 second.');
assert.equal(describeApiError(429, {}, 'x', null), 'Too many attempts. Wait a moment, then try again.');
assert.equal(describeApiError(400, { error: 'VALIDATION_FAILED' }, 'Check the form.'), 'Check the form.');
assert.equal(describeApiError(409, { error: 'MAP_SLOT_OCCUPIED', message: 'Slot BOX-10 is taken.' }, 'x'), 'Slot BOX-10 is taken.');
assert.equal(describeApiError(400, { error: 'PROGRAM_CODE_ALREADY_EXISTS' }, 'x'), 'That program code already exists.');
assert.equal(describeApiError(400, { error: 'MISSING_CARDS: Cards not found: B27-B01-0001' }, 'x'), 'Cards not found: B27-B01-0001');
assert.equal(describeApiError(400, { error: 'Card is void.' }, 'x'), 'Card is void.');
assert.equal(describeApiError(400, { error: 'SOME_CODE', message: 'OTHER_CODE' }, 'x'), 'x', 'a code in message is still a code');
assert.equal(
  describeApiError(409, { error: 'MAP_SLOT_OCCUPIED', message: 'MAP_SLOT_OCCUPIED: Slot BOX-10 is taken.' }, 'x'),
  'Slot BOX-10 is taken.',
  'a code in front of the message is dropped'
);
for (const body of [null, undefined, 'text', [], { error: { nested: true } }]) {
  assert.equal(describeApiError(500, body, 'x'), 'x');
  assert.equal(describeSignInError(500, body), 'Sign-in is not working right now. Wait a moment, then try the same password again.');
  assert.equal(describeSignInError(401, body), 'Email or password is incorrect.');
  assert.equal(describeSignInError(400, body), 'Unable to sign in. Check your entry and try again.');
  assert.equal(describeSignInError(429, body, '120'), 'Too many attempts. Try again in 2 minutes.');
}

// A paused desk and a frozen booth also answer 403, and signing in again would not help them.
assert.equal(needsSignIn(401, {}), true);
for (const error of ['FORBIDDEN_ROLE', 'FORBIDDEN_BOOTH_MISMATCH', 'UNAUTHORIZED_REGISTRATION_ACTION']) {
  assert.equal(needsSignIn(403, { error }), true, error);
}
for (const error of ['REGISTRATION_CLOSED', 'VOTING_IS_CLOSED']) {
  assert.equal(needsSignIn(403, { error }), false, error);
}

async function testStaffFetch(): Promise<void> {

  const visited: string[] = [];
  let status = 401;
  Object.assign(globalThis, {
    window: {
      location: {
        origin: 'http://localhost:3000',
        pathname: '/admin',
        search: '?view=booths',
        assign: (url: URL) => visited.push(`${url.pathname}${url.search}`),
      },
    },
    fetch: async () => new Response('{}', { status }),
  });

  const ended = await staffFetch('/api/admin/stats');
  assert.equal(ended.status, 401, 'the caller still gets the response');
  assert.deepEqual(visited, ['/login?error=SESSION_ENDED&redirect=%2Fadmin%3Fview%3Dbooths']);

  for (status of [200, 403, 500]) await staffFetch('/api/admin/stats');
  assert.equal(visited.length, 1, 'only an ended session leaves the page');
}

testStaffFetch()
  .then(() => console.log('PASS api errors: readable text, wait times, and ended sessions.'))
  .catch((error: unknown) => {
    console.error('FAIL test-api-error', error);
    process.exit(1);
  });
