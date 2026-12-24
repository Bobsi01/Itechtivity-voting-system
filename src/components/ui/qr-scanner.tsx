"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, FlipHorizontal, ImageUp, AlertCircle, Loader2 } from 'lucide-react';
import { decodeQrImage, loadJsQR } from '@/lib/scanner/decode-image';
import { coverCrop, createSteadyReader, readSoleQr } from '@/lib/scanner/frame';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/action-menu';

interface QrScannerProps {
  /** `camera` reads repeat while a code stays in view; an `image` is one deliberate choice. */
  onDecode: (text: string, source: 'camera' | 'image') => void | Promise<void>;
  onImageError?: (message: string) => void;
  autoStart?: boolean;
  imageInput?: boolean;
  onClose?: () => void;
  /**
   * Secondary ways to enter a code. When given, they and the image upload share a
   * "More ways to scan" menu beside the camera button instead of stacking below it.
   */
  moreActions?: ActionMenuItem[];
  /** One line under the preview saying which code to show. */
  hint?: string;
  /** Shown when a photo gives no single code. */
  unreadPhotoMessage?: string;
  /** Raise it when an entry is submitted elsewhere, so an older camera or photo error goes away. */
  entryCount?: number;
}

export function QrScanner({
  onDecode,
  onImageError,
  autoStart = false,
  imageInput = true,
  onClose,
  moreActions,
  hint,
  unreadPhotoMessage,
  entryCount = 0,
}: QrScannerProps) {

  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestRef = useRef(0);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const decodeRef = useRef(onDecode);
  const [status, setStatus] = useState<'inactive' | 'starting' | 'active'>('inactive');
  const [error, setError] = useState<string | null>(null);
  const [readingImage, setReadingImage] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [activeCameraId, setActiveCameraId] = useState('');

  useEffect(() => { decodeRef.current = onDecode; }, [onDecode]);

  useEffect(() => { setError(null); }, [entryCount]);

  const stop = useCallback(() => {

    requestRef.current++;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setStatus('inactive');
  }, []);

  const start = useCallback(async (deviceId?: string) => {

    stop();
    setError(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('Camera access requires HTTPS or localhost. Use an image or manual entry.');
      return;
    }

    const request = requestRef.current;
    setStatus('starting');
    timeoutRef.current = setTimeout(() => {
      if (request !== requestRef.current) return;
      stop();
      setError('Camera did not start. Check camera permission, then retry or use an image or manual entry.');
    }, 15000);

    // Fetch the decoder while the permission prompt is open, so the first frame does not wait.
    loadJsQR().catch(() => undefined);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }), width: { ideal: 640 }, height: { ideal: 640 } },
      });
      // Permission prompts can resolve after cancellation or timeout; release that late stream.
      if (request !== requestRef.current || !videoRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      if (request !== requestRef.current) return;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      setStatus('active');
      setActiveCameraId(stream.getVideoTracks()[0]?.getSettings().deviceId || '');
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (request === requestRef.current) setCameras(devices.filter((device) => device.kind === 'videoinput'));
    } catch (cause) {
      if (request !== requestRef.current) return;
      console.warn('Camera initialization failed:', cause);
      stop();
      setError('Camera unavailable or permission denied. Check site permissions, then retry or use manual entry.');
    }
  }, [stop]);

  useEffect(() => {
    if (autoStart) void start();
    return stop;
  }, [autoStart, start, stop]);

  useEffect(() => {
    if (status !== 'active') return;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    let busy = false;
    const readSteadily = createSteadyReader();
    const interval = setInterval(async () => {
      const video = videoRef.current;
      if (busy || !video?.videoWidth || video.readyState < 2 || !context) return;
      busy = true;
      try {
        const crop = coverCrop(video.videoWidth, video.videoHeight, video.clientWidth, video.clientHeight);
        const scale = Math.min(1, 640 / Math.max(crop.width, crop.height));
        canvas.width = Math.round(crop.width * scale);
        canvas.height = Math.round(crop.height * scale);
        context.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const jsQR = await loadJsQR();
        const code = readSteadily((trusted) => readSoleQr(jsQR, pixels, { inversionAttempts: 'dontInvert' }, trusted));
        if (code !== null) await decodeRef.current(code, 'camera');
      } catch (cause) {
        console.warn('Camera QR processing failed:', cause);
        stop();
        setError('Unable to process camera frames. Retry or use an image or manual entry.');
      } finally {
        busy = false;
      }
    }, 250);
    return () => clearInterval(interval);
  }, [status, stop]);

  return (
    <section aria-label="QR scanner" className="space-y-3 border border-neutral-300 rounded-lg p-3.5 bg-white">
      <div className={`relative w-full mx-auto overflow-hidden rounded ${status === "active" ? "aspect-square max-w-[280px] border-[6px] border-neutral-900 bg-neutral-900" : "min-h-14 py-3 border border-dashed border-neutral-300 bg-neutral-50"}`}>
        <video ref={videoRef} muted playsInline aria-label="Camera preview" className={status === "active" ? "h-full w-full object-cover" : "hidden"} />
        {status !== 'active' && (
          <div className="flex items-center justify-center gap-2 px-3 text-center text-sm text-neutral-700">
            {status === 'starting' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-neutral-900 flex-shrink-0" />
                <span>Starting camera...</span>
              </>
            ) : (
              <>
                <Camera className="w-4 h-4 text-neutral-700 flex-shrink-0" />
                <span>Ready to scan QR codes</span>
              </>
            )}
          </div>
        )}
      </div>
      {hint && <p className="text-center text-sm font-semibold text-neutral-800">{hint}</p>}
      {status === 'active' && cameras.length > 1 && (
        <button
          type="button"
          onClick={() => {
            const index = cameras.findIndex((camera) => camera.deviceId === activeCameraId);
            void start(cameras[(index + 1) % cameras.length].deviceId);
          }}
          className="min-h-11 w-full border border-neutral-300 hover:border-neutral-900 rounded px-3 py-2 flex items-center justify-center gap-1.5 text-xs font-semibold text-neutral-800 transition-colors touch-manipulation select-none"
        >
          <FlipHorizontal className="w-4 h-4" />
          <span>Switch Camera</span>
        </button>
      )}
      {error && (
        <div role="alert" className="text-sm text-neutral-900 break-words flex items-center gap-2 border border-neutral-300 p-2.5 rounded bg-white">
          <AlertCircle className="w-4 h-4 text-neutral-900 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <div className="flex gap-2">
      <button
        type="button"
        onClick={() => {
          if (status === 'inactive') {
            void start();
          } else if (status === 'starting') {
            stop();
            onClose?.();
          } else {
            stop();
          }
        }}
        className={`flex-1 min-w-0 min-h-[52px] rounded px-3 py-2.5 font-bold text-base flex items-center justify-center gap-2 transition-all active:scale-[0.98] touch-manipulation select-none ${
          status === 'inactive'
            ? "border-2 border-(--spot) bg-(--spot) text-(--ink) hover:bg-(--spot-hover)"
            : "border border-neutral-900 bg-white text-neutral-900 hover:bg-neutral-900 hover:text-white"
        }`}
      >
        {status === 'starting' ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Cancel camera request</span>
          </>
        ) : status === 'active' ? (
          <>
            <CameraOff className="w-4 h-4" />
            <span>Stop camera</span>
          </>
        ) : (
          <>
            <Camera className="w-4 h-4" />
            <span>Start camera</span>
          </>
        )}
      </button>
      {moreActions && (
        <ActionMenu
          label="More ways to scan"
          iconOnly
          triggerClassName="min-h-[52px] min-w-[52px]"
          groups={[
            {
              items: [
                ...(imageInput
                  ? [{
                      label: readingImage ? 'Reading QR image...' : 'Scan a photo of the QR',
                      icon: ImageUp,
                      disabled: readingImage,
                      onSelect: () => fileRef.current?.click(),
                    }]
                  : []),
                ...moreActions,
              ],
            },
          ]}
        />
      )}
      </div>
      {imageInput && (
        <>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            aria-label="Upload QR image"
            onChange={async (event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!file) return;
              setReadingImage(true);
              setError(null);
              try { await decodeRef.current(await decodeQrImage(file, unreadPhotoMessage), 'image'); }
              catch (cause) {
                const message = cause instanceof Error ? cause.message : 'Image could not be read. Use manual entry.';
                setError(message);
                onImageError?.(message);
              }
              finally { setReadingImage(false); }
            }}
          />
          {!moreActions && <button
            type="button"
            disabled={readingImage}
            onClick={() => fileRef.current?.click()}
            className="w-full min-h-11 border border-neutral-300 bg-white hover:border-neutral-900 rounded px-3 py-2 flex items-center justify-center gap-1.5 text-xs font-semibold text-neutral-800 transition-colors disabled:opacity-50 touch-manipulation select-none"
          >
            {readingImage ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Reading QR image...</span>
              </>
            ) : (
              <>
                <ImageUp className="w-4 h-4" />
                <span>Scan QR image</span>
              </>
            )}
          </button>}
        </>
      )}
    </section>
  );
}
