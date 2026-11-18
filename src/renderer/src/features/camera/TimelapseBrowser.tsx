import { useCallback, useEffect, useState } from "react";
import type { MachineCamera, TimelapseDeleteWhere, TimelapseInfo, TimelapseList } from "../../../../types";
import { formatDuration, formatStarted, jobTitle, timelapseWhere } from "./timelapseFormat";
import { TimelapsePlayer } from "./TimelapsePlayer";

const POLL_MS = 10_000;

/** A camera's timelapse list, refreshed every few seconds while shown. */
export function useTimelapseList(cameraUrl: string) {
  const [list, setList] = useState<TimelapseList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setList(await window.terraForge.timelapse.list(cameraUrl));
      setFailed(null);
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err));
    }
  }, [cameraUrl]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  return { list, failed, refresh };
}

/** The last frame of a timelapse, small. Fetched again while it is recording. */
function Thumbnail({ camera, timelapse }: { camera: MachineCamera; timelapse: TimelapseInfo }) {
  const [src, setSrc] = useState<string | null>(null);
  const key = timelapse.recording ? `${timelapse.id}:${timelapse.frames}` : timelapse.id;
  useEffect(() => {
    let url: string | null = null;
    let alive = true;
    void window.terraForge.timelapse.thumbnail(camera.url, timelapse.id).then((jpeg) => {
      if (!alive || !jpeg || typeof URL.createObjectURL !== "function") return;
      url = URL.createObjectURL(new Blob([jpeg as BlobPart], { type: "image/jpeg" }));
      setSrc(url);
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [camera.url, key]);

  const turn = camera.rotation ? `rotate(${camera.rotation}deg)` : "";
  const flip = camera.mirror ? "scaleX(-1)" : "";
  return (
    <span className="block w-full aspect-[4/3] bg-black rounded overflow-hidden">
      {src && (
        <img src={src} alt="" className="w-full h-full object-cover" style={{ transform: `${turn} ${flip}`.trim() || undefined }} />
      )}
    </span>
  );
}

interface ItemProps {
  camera: MachineCamera;
  timelapse: TimelapseInfo;
  onOpen: () => void;
  onDelete: (where: TimelapseDeleteWhere) => void;
}

function TimelapseItem({ camera, timelapse: t, onOpen, onDelete }: ItemProps) {
  const [confirming, setConfirming] = useState(false);
  const local = t.localFrames > 0;
  return (
    <li className="rounded-lg border border-border-ui p-1.5 flex flex-col gap-1 min-w-0" aria-label={jobTitle(t)}>
      <button type="button" onClick={onOpen} className="text-left" title="Play">
        <Thumbnail camera={camera} timelapse={t} />
      </button>
      <span className="text-xs font-semibold text-content truncate">{jobTitle(t)}</span>
      <span className="text-[11px] text-content-muted leading-tight">
        {t.frames} frames · {formatDuration(t.durationS)}
        {formatStarted(t.started) && (
          <>
            <br />
            {formatStarted(t.started)}
          </>
        )}
      </span>
      <span className="flex items-center gap-1 text-[11px]">
        <span className={t.recording ? "text-red-400" : "text-content-faint"}>{timelapseWhere(t)}</span>
        <span className="flex-1" />
        {!t.recording && !confirming && (
          <button type="button" onClick={() => setConfirming(true)} className="text-content-muted hover:text-red-400">
            Delete
          </button>
        )}
      </span>
      {confirming && (
        <span className="flex flex-wrap gap-x-2 gap-y-1 text-[11px]" role="group" aria-label="Delete from">
          {t.onCamera && (
            <button type="button" onClick={() => onDelete("camera")} className="text-red-400 hover:underline">
              From camera
            </button>
          )}
          {local && (
            <button type="button" onClick={() => onDelete("computer")} className="text-red-400 hover:underline">
              From computer
            </button>
          )}
          {t.onCamera && local && (
            <button type="button" onClick={() => onDelete("both")} className="text-red-400 hover:underline">
              Both
            </button>
          )}
          <button type="button" onClick={() => setConfirming(false)} className="text-content-muted hover:underline">
            Keep
          </button>
        </span>
      )}
    </li>
  );
}

interface CameraTimelapsesProps {
  camera: MachineCamera;
  columns: number;
  onOpen: (t: TimelapseInfo) => void;
}

/** One camera's recording state and timelapses. */
function CameraTimelapses({ camera, columns, onOpen }: CameraTimelapsesProps) {
  const api = window.terraForge.timelapse;
  const { list, failed, refresh } = useTimelapseList(camera.url);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      // The camera takes a final frame before it stops.
      setTimeout(() => void refresh(), 2000);
    }
  };

  const reachable = list?.reachable === true;
  const status = !list
    ? failed ?? "Loading…"
    : !reachable
      ? `Camera not reachable${list.error ? `: ${list.error}` : ""}`
      : !list.sd
        ? "No SD card in the camera"
        : list.recording && list.current
          ? `● Recording ${jobTitle(list.current)}: ${list.current.frames} frames${list.current.paused ? " (paused)" : ""}`
          : `Not recording${list.freeMB !== undefined ? ` · ${list.freeMB} MB free` : ""}`;

  return (
    <section aria-label={`${camera.name} timelapses`} className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-xs min-w-0">
        <span className="font-semibold text-content shrink-0">{camera.name}</span>
        <span className={`truncate flex-1 ${list?.recording ? "text-red-400" : "text-content-muted"}`} role="status">
          {status}
        </span>
        {reachable && list.sd && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void act(() => (list.recording ? api.stop(camera.url) : api.start(camera.url)))}
            className="shrink-0 px-2 py-0.5 rounded border border-border-ui hover:bg-secondary disabled:opacity-50"
          >
            {list.recording ? "Stop" : "Record"}
          </button>
        )}
      </div>
      {actionError && <p className="text-xs text-red-400">{actionError}</p>}
      {list && list.items.length === 0 && reachable && list.sd && (
        <p className="text-xs text-content-faint">No timelapses yet. Each job the plotter runs is recorded.</p>
      )}
      {list && list.items.length > 0 && (
        <ul className="grid gap-2 list-none m-0 p-0" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {list.items.map((t) => (
            <TimelapseItem
              key={t.id}
              camera={camera}
              timelapse={t}
              onOpen={() => onOpen(t)}
              onDelete={(where) => void act(() => api.remove(camera.url, t.id, where))}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

interface TimelapseBrowserProps {
  cameras: MachineCamera[];
  /** Thumbnails per row. */
  columns: number;
}

/** Every camera's timelapses, and the player for the one picked. */
export function TimelapseBrowser({ cameras, columns }: TimelapseBrowserProps) {
  const [open, setOpen] = useState<{ camera: MachineCamera; timelapse: TimelapseInfo } | null>(null);

  if (open) {
    return <TimelapsePlayer camera={open.camera} timelapse={open.timelapse} onBack={() => setOpen(null)} />;
  }
  return (
    <div className="flex flex-col gap-4 max-h-[70vh] overflow-y-auto pr-1">
      {cameras.map((camera) => (
        <CameraTimelapses key={camera.id} camera={camera} columns={columns} onOpen={(timelapse) => setOpen({ camera, timelapse })} />
      ))}
    </div>
  );
}
