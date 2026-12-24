const MESSAGES: Record<string, string> = {
  UNAUTHORIZED: 'Your account cannot do this. Sign in with the right account.',
  FORBIDDEN_ROLE: 'Your account cannot do this. Sign in with the right account.',
  NO_BOOTH_ASSIGNED: 'This account has no booth. Ask the event administrator to assign one.',
  NO_BOOTH_ASSOCIATED_WITH_ACCOUNT: 'This account has no booth. Ask the event administrator to assign one.',
  FORBIDDEN_BOOTH_MISMATCH: 'This account cannot record votes for that booth.',
  BOOTH_NOT_FOUND: 'That booth no longer exists. Refresh the list.',
  BOOTH_CODE_EXISTS: 'That booth code already exists. Edit it from the list instead.',
  BOOTH_OR_ACCOUNT_CHANGED: 'Not saved. Someone changed this booth or account just now. Refresh the list, then try again.',
  PROGRAM_CODE_ALREADY_EXISTS: 'That program code already exists.',
  PROGRAM_NAME_ALREADY_EXISTS: 'A program with that name already exists.',
  PROGRAM_NOT_FOUND: 'That program no longer exists. Refresh the list.',
  EMAIL_ALREADY_EXISTS: 'That email already has an account.',
  CANNOT_REASSIGN_PRIVILEGED_USER: 'That email belongs to a staff account and cannot be assigned to a booth.',
  AWARDS_CONFIGURATION_LOCKED: 'Award titles are locked. Unlock them first.',
  DUPLICATE_AWARD_TITLE: 'Two awards cannot have the same title.',
  CARD_NOT_FOUND: 'Card serial not found.',
  CARD_VOIDED: 'This card was voided. Send the voter to the registration desk.',
  TICKET_ALREADY_REDEEMED: 'This stub was already used. Ask the voter for an unused stub.',
  TICKET_NOT_ACTIVATED: 'This card is not sold yet. Send the buyer to the registration desk.',
  TICKET_NOT_FOUND: 'This stub is not in the system. Send the voter to the registration desk.',
  AWARD_SLOT_MISMATCH: 'This stub does not match its award. Send the voter to the registration desk.',
  AWARD_SLOT_NOT_CONFIGURED: 'This award is not set up. Ask the event desk.',
  UNAUTHORIZED_REGISTRATION_ACTION: 'This account cannot sell cards now. Sign in again.',
  TAMPERED_OR_INVALID_QR_CODE: 'That code is not a valid vote stub. Check the serial and PIN, or scan it again.',
  INVALID_PAYLOAD_FORMAT: 'That code is not a valid vote stub. Check the serial and PIN, or scan it again.',
  VOTING_IS_CLOSED: 'Voting is closed. Ask the event administrator before retrying.',
  REGISTRATION_CLOSED: 'Registration is paused. Ask the event administrator before retrying.',
  FILE_TOO_LARGE: 'That file is too large.',
  INVALID_FILE_TYPE: 'That file type is not supported.',
  FILE_NOT_FOUND: 'That file could not be found.',
  BATCH_NOT_READY: 'That batch is not ready yet. Try again in a moment.',
};

const ERROR_CODE = /^[A-Z][A-Z0-9_]+$/;

// Transaction errors arrive as "CODE: readable text"
const CODE_PREFIX = /^[A-Z][A-Z0-9_]+:\s*/;

function readText(body: unknown, key: 'error' | 'message'): string | null {

  if (typeof body !== 'object' || body === null) return null;

  const value: unknown = Reflect.get(body, key);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function describeWait(retryAfter: string | null | undefined): string {

  const seconds = Math.ceil(Number(retryAfter));
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 'Too many attempts. Wait a moment, then try again.';
  }

  const [amount, unit] = seconds < 60 ? [seconds, 'second'] : [Math.ceil(seconds / 60), 'minute'];
  return `Too many attempts. Try again in ${amount} ${unit}${amount === 1 ? '' : 's'}.`;
}

// Refusals that another sign-in can lift; other 403s, such as a paused desk, are not about the account.
const ACCOUNT_ERRORS = new Set(['FORBIDDEN_ROLE', 'FORBIDDEN_BOOTH_MISMATCH', 'UNAUTHORIZED_REGISTRATION_ACTION']);

/** Whether the page should offer sign-in beside the refused entry. */
export function needsSignIn(status: number, body: unknown): boolean {

  return status === 401 || ACCOUNT_ERRORS.has(readText(body, 'error') ?? '');
}

/** Turns a failed API response into text a volunteer can act on; unknown codes become `fallback`. */
export function describeApiError(
  status: number,
  body: unknown,
  fallback: string,
  retryAfter?: string | null
): string {

  if (status === 401) return 'Your session ended. Sign in again.';
  if (status === 429) return describeWait(retryAfter);

  const message = readText(body, 'message');
  if (message && !ERROR_CODE.test(message)) return message.replace(CODE_PREFIX, '');

  const error = readText(body, 'error');
  if (!error) return fallback;
  if (ERROR_CODE.test(error)) return MESSAGES[error] ?? fallback;

  return error.replace(CODE_PREFIX, '');
}

/** Sign-in has its own wording: a 401 means a wrong password, and a server fault is not the person's entry. */
export function describeSignInError(status: number, body: unknown, retryAfter?: string | null): string {

  if (status === 401) return 'Email or password is incorrect.';
  if (status >= 500) return 'Sign-in is not working right now. Wait a moment, then try the same password again.';

  return describeApiError(status, body, 'Unable to sign in. Check your entry and try again.', retryAfter);
}

/**
 * Whether a request's idempotency key must be sent again with the same entry. A server error, a rate
 * limit or a refused sign-in says nothing about an earlier attempt that may already be saved.
 */
export function keepsRequestKey(status: number): boolean {

  return status >= 500 || status === 429 || status === 401 || status === 403;
}
