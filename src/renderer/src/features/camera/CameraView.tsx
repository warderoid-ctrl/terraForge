import { useEffect, useRef, useState } from "react";
import type { CameraFeedStatus, MachineCamera } from "../../../../types";

/** The id a camera's feed goes by: cameras are numbered per machine. */
export function cameraFeedId(machineId: string, cameraId: string): string {
  return `${machineId}:${cameraId}`;
}

/** The size a picture takes on screen once turned by `rotation`. */
export function rotatedSize(width: number, height: number, rotation: number): { width: number; height: number } {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

/**
 * Draws `bitmap` onto `ctx` turned by `rotation` (clockwise) and, if asked,
 * mirrored left to right. The canvas must already be `rotatedSize` big.
 */
export function drawTransformed(
  ctx: CanvasRenderingContext2D,
  bitmap: CanvasImageSource & { width: number; height: number },
  rotation: number,
  mirror: boolean,
): void {
  const { width, height } = rotatedSize(bitmap.width, bitmap.height, rotation);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.translate(width / 2, height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  if (mirror) ctx.scale(-1, 1);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  ctx.restore();
}

const STATUS_TEXT: Record<CameraFeedStatus["state"], string> = {
  connecting: "Connecting…",
  live: "Live",
  error: "No picture",
  stopped: "Stopped",
};

interface CameraViewProps {
  machineId: string;
  camera: MachineCamera;
  /** Called when the picture is clicked, e.g. to show this camera on its own. */
  onSelect?: () => void;
  selected?: boolean;
}

/**
 * One camera's live picture. The feed runs while this is on screen, and
 * stops when it goes.
 */
export function CameraView({ machineId, camera, onSelect, selected = false }: CameraViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<CameraFeedStatus>({ state: "connecting" });
  const [hasPicture, setHasPicture] = useState(false);
  const feedId = cameraFeedId(machineId, camera.id);
  const rotation = camera.rotation ?? 0;
  const mirror = camera.mirror === true;

  // Kept in a ref so turning the picture doesn't restart the feed.
  const look = useRef({ rotation, mirror });
  look.current = { rotation, mirror };

  useEffect(() => {
    const api = window.terraForge.camera;
    let decoding = false;
    let pending: Uint8Array | null = null;
    let disposed = false;

    const draw = async (jpeg: Uint8Array) => {
      decoding = true;
      try {
        if (typeof createImageBitmap !== "function") return;
        const bitmap = await createImageBitmap(new Blob([jpeg as BlobPart], { type: "image/jpeg" }));
        const canvas = canvasRef.current;
        if (!disposed && canvas) {
          const { width, height } = rotatedSize(bitmap.width, bitmap.height, look.current.rotation);
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== height) canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (ctx) drawTransformed(ctx, bitmap, look.current.rotation, look.current.mirror);
          setHasPicture(true);
        }
        bitmap.close();
      } catch {
        // A frame that won't decode is skipped; the next one may.
      } finally {
        decoding = false;
        // Only the newest frame that came in meanwhile is worth drawing.
        if (pending && !disposed) {
          const next = pending;
          pending = null;
          void draw(next);
        }
      }
    };

    const offFrame = api.onFrame((id, jpeg) => {
      if (id !== feedId) return;
      if (decoding) pending = jpeg;
      else void draw(jpeg);
    });
    const offStatus = api.onStatus((id, next) => {
      if (id === feedId) setStatus(next);
    });

    setStatus({ state: "connecting" });
    setHasPicture(false);
    api.start(feedId, camera.url).catch((err: unknown) => {
      if (!disposed) setStatus({ state: "error", message: err instanceof Error ? err.message : String(err) });
    });

    return () => {
      disposed = true;
      offFrame();
      offStatus();
      void api.stop(feedId).catch(() => {});
    };
  }, [feedId, camera.url]);

  const live = status.state === "live";
  const dot = live ? "bg-green-500" : status.state === "error" ? "bg-red-500" : "bg-amber-400";

  return (
    <figure className="m-0 flex flex-col min-w-0" aria-label={`${camera.name} camera`}>
      <figcaption className="flex items-center gap-2 text-xs text-content-muted mb-1 min-w-0">
        <span className={`inline-block w-2 h-2 rounded-full shrink-0 ${dot}`} aria-hidden="true" />
        <span className="font-semibold text-content truncate">{camera.name}</span>
        <span className="truncate" role="status">
          {STATUS_TEXT[status.state]}
          {live && status.fps ? ` · ${status.fps} fps` : ""}
        </span>
      </figcaption>
      <button
        type="button"
        onClick={onSelect}
        disabled={!onSelect}
        title={onSelect ? (selected ? "Show all cameras" : `Show only ${camera.name}`) : undefined}
        className="relative block w-full bg-black rounded overflow-hidden border border-border-ui enabled:cursor-zoom-in disabled:cursor-default"
        style={hasPicture ? undefined : { aspectRatio: rotation === 90 || rotation === 270 ? "3 / 4" : "4 / 3" }}
      >
        <canvas
          ref={canvasRef}
          className={`block w-full h-auto ${hasPicture ? "" : "hidden"}`}
          aria-label={`Live view from ${camera.name}`}
        />
        {!hasPicture && (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-3 text-center text-xs text-content-faint">
            <span>{status.state === "error" ? (status.message ?? "No picture") : STATUS_TEXT[status.state]}</span>
            <span className="font-mono text-[10px] break-all opacity-70">{camera.url}</span>
          </span>
        )}
      </button>
    </figure>
  );
}
