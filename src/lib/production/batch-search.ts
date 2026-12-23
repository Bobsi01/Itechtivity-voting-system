import { cleanSerial, parseCardSerial } from '@/lib/registration/card-serial';

interface SearchableBatch {
  batchNumber: number;
  fileName: string;
  firstSerial?: string;
  lastSerial?: string;
}

const BATCH_NUMBER_QUERY = /^(?:BATCH\s*)?#?\s*(\d+)$/i;
const SERIAL_PARTS = /^(.+)-(\d+)$/;

function isInRange(serial: string, first: string, last: string): boolean {

  const target = SERIAL_PARTS.exec(serial);
  const start = SERIAL_PARTS.exec(first);
  const end = SERIAL_PARTS.exec(last);
  if (!target || !start || !end || target[1] !== start[1]) return false;

  return Number(target[2]) >= Number(start[2]) && Number(target[2]) <= Number(end[2]);
}

/** Matches a batch by number, by any card or stub serial it contains, or by part of its file name. */
export function matchesBatchSearch(file: SearchableBatch, query: string): boolean {

  const typed = query.trim();
  if (!typed) return true;

  const batchNumber = BATCH_NUMBER_QUERY.exec(typed);
  if (batchNumber) return Number(batchNumber[1]) === file.batchNumber;

  const serial = parseCardSerial(typed);
  if (serial) {
    return Boolean(file.firstSerial && file.lastSerial && isInRange(serial, file.firstSerial, file.lastSerial));
  }

  const partial = cleanSerial(typed);
  return [file.fileName, file.firstSerial, file.lastSerial]
    .some((value) => Boolean(value?.toUpperCase().includes(partial)));
}
