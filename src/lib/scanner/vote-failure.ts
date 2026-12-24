import { describeApiError, needsSignIn } from '@/lib/http/api-error';
import { cleanSerial, findStubSerial, isCardCode } from '@/lib/registration/card-serial';

export interface VoteFailure {
  heading: 'Scan rejected' | 'Not sent' | 'Not recorded' | 'Not confirmed';
  message: string;
  stubSerial?: string;
  needsSignIn: boolean;
}

const FALLBACK = 'Vote could not be recorded. Please retry or ask the event desk.';

// The app's own wording for these says what to do next, which the server's sentence does not.
const STUB_ERRORS = new Set([
  'TICKET_ALREADY_REDEEMED',
  'TICKET_NOT_ACTIVATED',
  'TICKET_NOT_FOUND',
  'CARD_VOIDED',
  'AWARD_SLOT_MISMATCH',
  'AWARD_SLOT_NOT_CONFIGURED',
]);
const UNREADABLE_ERRORS = new Set(['TAMPERED_OR_INVALID_QR_CODE', 'INVALID_PAYLOAD_FORMAT']);

/** Why the server could not read an entry as a stub. Never repeats the entry, which may hold a PIN. */
function explainUnreadable(input: string): string {

  if (isCardCode(input)) return 'This is the card code, not a stub. Scan one stub, or type its serial and PIN.';

  const serial = findStubSerial(input);
  if (!serial) return 'That is not a vote stub. Scan one stub, or type its serial, a dot, then the PIN.';

  const typed = cleanSerial(input);
  if (!typed.startsWith(serial)) return 'This QR code is not valid. Send the voter to the registration desk.';

  const rest = typed.slice(serial.length);
  if (!rest) return 'The PIN is missing. Type the serial, a dot, then the PIN.';
  if (!/^[.:]/.test(rest)) return 'Put a dot between the serial and the PIN.';

  return 'The serial and PIN do not match. Check both, then try again.';
}

/** Turns a refused or failed vote into what the booth shows. */
export function describeVoteFailure(input: string, status: number, body: unknown, retryAfter?: string | null): VoteFailure {

  const code: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, 'error') : null;
  const error = typeof code === 'string' ? code : '';
  const stubSerial = findStubSerial(input) ?? undefined;
  const describe = (source: unknown) => describeApiError(status, source, FALLBACK, retryAfter);
  const failure = (heading: VoteFailure['heading'], message: string, needsSignIn = false) =>
    ({ heading, message, stubSerial, needsSignIn });

  if (status >= 500) return failure('Not confirmed', 'The server did not confirm this vote. Send the same stub again.');
  if (needsSignIn(status, body)) return failure('Not sent', describe({ error }), true);
  if (status === 429) return failure('Not sent', describe(body));
  if (UNREADABLE_ERRORS.has(error)) return failure('Scan rejected', explainUnreadable(input));
  if (STUB_ERRORS.has(error)) return failure('Scan rejected', describe({ error }));

  return failure('Not recorded', describe(body));
}

/** The request or its answer was lost, so the vote may or may not have been counted. */
export function describeLostVote(input: string): VoteFailure {

  return {
    heading: 'Not confirmed',
    message: 'Connection lost. Scan the stub again to check whether it was counted.',
    stubSerial: findStubSerial(input) ?? undefined,
    needsSignIn: false,
  };
}
