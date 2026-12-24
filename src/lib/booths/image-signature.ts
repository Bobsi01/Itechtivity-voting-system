// Imported by the admin form and the server, so it stays free of Node APIs.

/** Said by the picker and the upload route, so both give the same next step. */
export const LOGO_FORMAT_MESSAGE = 'Use a PNG or JPEG file. WEBP and SVG logos cannot be printed on the cards.';

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const JPEG_SIGNATURE = [255, 216, 255];

/** PDFKit prints only PNG and JPEG; the bytes decide, because a file name or declared type can lie. */
export function detectPrintableImage(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {

  if (PNG_SIGNATURE.every((value, index) => bytes[index] === value)) return 'image/png';
  if (JPEG_SIGNATURE.every((value, index) => bytes[index] === value)) return 'image/jpeg';
  return null;
}
