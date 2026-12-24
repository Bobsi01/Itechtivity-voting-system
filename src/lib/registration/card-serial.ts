const CARD_OR_STUB_SERIAL = /^([A-Z0-9]+-[A-Z0-9]+-\d{4})(?:-S[1-6])?$/;
const CARD_SERIAL = /^[A-Z0-9]+-[A-Z0-9]+-\d{4}$/;
const STUB_AT_START = /^([A-Z0-9]+-[A-Z0-9]+-\d{4}-S[1-6])(?![A-Z0-9-])/;

/** Removes the marks printed around a serial, so any typed or scanned form compares equal. */
export function cleanSerial(value: string): string {

  return value.trim().toUpperCase().replace(/^(#|MASTER:|M-)/, '').trim();
}

function readStubQrSerial(value: string): string | null {

  try {
    const decoded = atob(value.trim().replace(/-/g, '+').replace(/_/g, '/'));
    const parts = decoded.split('|');
    return parts.length === 3 ? parts[0] : null;
  } catch {
    return null;
  }
}

/**
 * Finds the card a code belongs to: a card serial, the card's large QR, a stub serial with or
 * without its PIN, or a stub QR. The stub signature is not checked here because the server
 * decides whether the card exists and can be sold.
 */
export function parseCardSerial(raw: string): string | null {

  const typed = cleanSerial(raw).split(/[.:]/)[0];
  const match = CARD_OR_STUB_SERIAL.exec(typed) ?? CARD_OR_STUB_SERIAL.exec(readStubQrSerial(raw) ?? '');

  return match ? match[1] : null;
}

/** Keeps the cards scanned while a sale was saving: only the submitted ones leave the queue. */
export function serialsAfterSale(queued: string[], submitted: string[]): string[] {

  return queued.filter((serial) => !submitted.includes(serial));
}

/**
 * The stub a code or entry names, from a typed serial or a stub QR. Only the serial part is
 * returned, so it is safe to show: a PIN typed after it is left out.
 */
export function findStubSerial(raw: string): string | null {

  const match = STUB_AT_START.exec(cleanSerial(raw)) ?? STUB_AT_START.exec(readStubQrSerial(raw) ?? '');

  return match ? match[1] : null;
}

/** A card's own code (its serial or its large QR), which is not a vote stub. */
export function isCardCode(raw: string): boolean {

  return CARD_SERIAL.test(cleanSerial(raw));
}
