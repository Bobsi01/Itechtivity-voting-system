import { z } from 'zod';

const MAX_IMAGE_URL_LENGTH = 2000000;

// Dot segments, encoded slashes and control characters let a browser or server leave /uploads/.
const UNSAFE_UPLOAD_PATH = /[\\\u0000-\u001f\u007f]|%2f|%5c|\/(\.|%2e){1,2}(\/|$)/i;

function isImageUrl(value: string): boolean {

  if (value === '' || value.startsWith('data:image/')) return true;

  if (value.startsWith('/uploads/')) return !UNSAFE_UPLOAD_PATH.test(value.split(/[?#]/)[0]);

  return /^https?:\/\//i.test(value) && z.url().safeParse(value).success;
}

/** A booth logo or cover: empty, a web address, an uploaded file, or an inline image. */
export const BoothImageUrlSchema = z
  .string()
  .trim()
  .max(MAX_IMAGE_URL_LENGTH, 'The image is too large.')
  .refine(isImageUrl, 'Use an address that starts with https:// or http://, or upload the image.');
