import type jsQRDecode from 'jsqr';

interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

type DecodeOptions = Parameters<typeof jsQRDecode>[3];

/**
 * The part of a video that `object-fit: cover` shows in a preview box, in video pixels. Reading only
 * this keeps a neighbouring stub outside the preview from being read or from blocking the read.
 */
export function coverCrop(videoWidth: number, videoHeight: number, viewWidth: number, viewHeight: number): Crop {

  const isMeasured = viewWidth > 0 && viewHeight > 0;
  const shown = isMeasured ? { width: viewWidth, height: viewHeight } : { width: 1, height: 1 };
  const scale = Math.max(shown.width / videoWidth, shown.height / videoHeight);
  const width = Math.round(shown.width / scale);
  const height = Math.round(shown.height / scale);

  return { x: Math.round((videoWidth - width) / 2), y: Math.round((videoHeight - height) / 2), width, height };
}

function blankOut(pixels: Pixels, corners: Array<{ x: number; y: number }>): void {

  const margin = 4;
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const left = Math.max(0, Math.floor(Math.min(...xs)) - margin);
  const right = Math.min(pixels.width, Math.ceil(Math.max(...xs)) + margin);
  const bottom = Math.min(pixels.height, Math.ceil(Math.max(...ys)) + margin);

  for (let y = Math.max(0, Math.floor(Math.min(...ys)) - margin); y < bottom; y++) {
    pixels.data.fill(255, (y * pixels.width + left) * 4, (y * pixels.width + right) * 4);
  }
}

/**
 * Reads a QR code only when it is the only one found. jsQR reports a single code even with several
 * in view, so the one it read is blanked and the frame is read again. Its second read can also fail
 * with three or more codes in view, so this narrows the chance of a random pick without ending it.
 * `trusted` is a code already found alone, so a camera holding it pays for one read per frame.
 * The pixels are overwritten.
 */
export function readSoleQr(
  jsQR: typeof jsQRDecode,
  pixels: Pixels,
  options?: DecodeOptions,
  trusted?: string
): string | null {

  const first = jsQR(pixels.data, pixels.width, pixels.height, options);
  if (!first) return null;
  if (first.data === trusted) return first.data;

  const { topLeftCorner, topRightCorner, bottomLeftCorner, bottomRightCorner } = first.location;
  blankOut(pixels, [topLeftCorner, topRightCorner, bottomLeftCorner, bottomRightCorner]);

  return jsQR(pixels.data, pixels.width, pixels.height, options) ? null : first.data;
}

/**
 * Reports a camera code only when two frames in a row agree on it. With two stubs in view, the check
 * in `readSoleQr` can miss the second one in a single frame, and a recorded vote cannot be undone.
 */
export function createSteadyReader(): (read: (trusted?: string) => string | null) => string | null {

  let last: string | null = null;
  let trusted: string | undefined;

  return (read) => {
    const code = read(trusted);
    const isSteady = code !== null && code === last;
    last = code;
    trusted = isSteady ? code : undefined;

    return isSteady ? code : null;
  };
}
