import { useCallback, useEffect, useRef } from "react";
import { drawTransformed, rotatedSize } from "./CameraView";

const CACHE_SIZE = 48;

/**
 * Draws numbered JPEG frames onto a canvas, turned and mirrored. Asking for
 * frames faster than they load skips to the newest asked for; recent frames
 * are kept decoded so scrubbing back and forth is instant.
 */
export function useFrameCanvas(
  load: (n: number) => Promise<Uint8Array>,
  rotation: number,
  mirror: boolean,
  onDrawn?: (n: number) => void,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cache = useRef(new Map<number, ImageBitmap>());
  const busy = useRef(false);
  const wanted = useRef<number | null>(null);
  const look = useRef({ rotation, mirror });
  look.current = { rotation, mirror };
  const loadRef = useRef(load);
  loadRef.current = load;
  const drawnRef = useRef(onDrawn);
  drawnRef.current = onDrawn;

  const bitmap = useCallback(async (n: number): Promise<ImageBitmap | null> => {
    const hit = cache.current.get(n);
    if (hit) {
      // Most recently used goes to the back.
      cache.current.delete(n);
      cache.current.set(n, hit);
      return hit;
    }
    if (typeof createImageBitmap !== "function") return null;
    const jpeg = await loadRef.current(n);
    const decoded = await createImageBitmap(new Blob([jpeg as BlobPart], { type: "image/jpeg" }));
    cache.current.set(n, decoded);
    while (cache.current.size > CACHE_SIZE) {
      const oldest = cache.current.keys().next().value as number;
      cache.current.get(oldest)?.close();
      cache.current.delete(oldest);
    }
    return decoded;
  }, []);

  const paint = useCallback((image: ImageBitmap) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = rotatedSize(image.width, image.height, look.current.rotation);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx) drawTransformed(ctx, image, look.current.rotation, look.current.mirror);
  }, []);

  const show = useCallback(
    async (n: number) => {
      wanted.current = n;
      if (busy.current) return;
      busy.current = true;
      try {
        while (wanted.current !== null) {
          const next = wanted.current;
          wanted.current = null;
          try {
            const image = await bitmap(next);
            if (image) {
              paint(image);
              drawnRef.current?.(next);
            }
          } catch {
            // A frame that won't load is skipped.
          }
        }
      } finally {
        busy.current = false;
      }
    },
    [bitmap, paint],
  );

  /** Loads frames ahead of time, so playback doesn't wait on them. */
  const prefetch = useCallback(
    (from: number, count: number, last: number) => {
      for (let n = from; n < from + count && n <= last; n++) {
        if (!cache.current.has(n)) void bitmap(n).catch(() => {});
      }
    },
    [bitmap],
  );

  useEffect(() => {
    const frames = cache.current;
    return () => {
      for (const image of frames.values()) image.close();
      frames.clear();
    };
  }, []);

  return { canvasRef, show, prefetch };
}
