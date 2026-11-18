import { useCallback, useEffect, useState } from "react";
import type { MachineCamera, TimelapseInfo } from "../../../../types";
import { formatDuration, formatStarted, jobTitle, playbackSeconds } from "./timelapseFormat";
import { useFrameCanvas } from "./useFrameCanvas";

const SPEEDS = [6, 12, 24, 48];

interface TimelapsePlayerProps {
  camera: MachineCamera;
  timelapse: TimelapseInfo;
  onBack: () => void;
  /** Called once frames have been downloaded, so the list can refresh. */
  onDownloaded?: () => void;
}

/** Downloads a timelapse (what isn't here yet) and plays it. */
export function TimelapsePlayer({ camera, timelapse, onBack, onDownloaded }: TimelapsePlayerProps) {
  const api = window.terraForge.timelapse;
  const [frames, setFrames] = useState(timelapse.localFrames);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [fps, setFps] = useState(12);

  const needsDownload = timelapse.onCamera && (frames < timelapse.frames || timelapse.recording);
  const load = useCallback((i: number) => api.frame(camera.url, timelapse.id, i), [api, camera.url, timelapse.id]);
  const { canvasRef, show, prefetch } = useFrameCanvas(load, camera.rotation ?? 0, camera.mirror === true);

  const download = useCallback(async () => {
    const taskId = `timelapse-${timelapse.id}-${Date.now()}`;
    setDownloading(true);
    setError(null);
    setProgress(0);
    const off = window.terraForge.tasks.onTaskUpdate((task) => {
      if (task.id === taskId) setProgress(task.progress);
    });
    try {
      const count = await api.download(taskId, camera.url, timelapse.id);
      setFrames(count);
      onDownloaded?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      off();
      setDownloading(false);
      setProgress(null);
    }
  }, [api, camera.url, timelapse.id, onDownloaded]);

  // Fetch what's missing as soon as the player opens.
  useEffect(() => {
    if (needsDownload) void download();
    // Once, on opening: later downloads are by the button.
  }, []);

  // Draw the current frame.
  useEffect(() => {
    if (frames > 0) void show(Math.min(n, frames));
  }, [n, frames, show]);

  // Playback: step through, stopping on the last frame.
  useEffect(() => {
    if (!playing || frames === 0) return;
    const timer = setInterval(() => {
      setN((current) => {
        if (current >= frames) {
          setPlaying(false);
          return current;
        }
        prefetch(current + 2, 8, frames);
        return current + 1;
      });
    }, 1000 / fps);
    return () => clearInterval(timer);
  }, [playing, fps, frames, prefetch]);

  const togglePlay = () => {
    if (!playing && n >= frames) setN(1);
    setPlaying((p) => !p);
  };

  return (
    <div className="flex flex-col gap-2" aria-label="Timelapse player">
      <div className="flex items-center gap-2 min-w-0">
        <button type="button" onClick={onBack} className="text-xs text-content-muted hover:text-content" aria-label="Back to timelapses">
          ← Back
        </button>
        <span className="text-sm font-semibold text-content truncate flex-1">{jobTitle(timelapse)}</span>
        <span className="text-xs text-content-faint shrink-0">{camera.name}</span>
      </div>

      <div className="relative bg-black rounded overflow-hidden border border-border-ui" style={frames ? undefined : { aspectRatio: "4 / 3" }}>
        <canvas ref={canvasRef} className={`block w-full h-auto ${frames ? "" : "hidden"}`} aria-label="Timelapse frame" />
        {!frames && (
          <span className="absolute inset-0 flex items-center justify-center text-xs text-content-faint p-3 text-center">
            {downloading ? "Downloading…" : (error ?? "No frames on this computer yet")}
          </span>
        )}
      </div>

      {downloading && (
        <div className="h-1.5 rounded bg-secondary overflow-hidden" role="progressbar" aria-valuenow={progress ?? undefined} aria-label="Download progress">
          <div className="h-full bg-accent transition-[width]" style={{ width: `${progress ?? 0}%` }} />
        </div>
      )}
      {error && frames > 0 && <p className="text-xs text-red-400">{error}</p>}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={togglePlay}
          disabled={!frames}
          className="px-3 py-1 rounded bg-accent text-white text-sm disabled:opacity-40"
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? "❚❚" : "▶"}
        </button>
        <input
          type="range"
          min={1}
          max={Math.max(frames, 1)}
          value={Math.min(n, Math.max(frames, 1))}
          disabled={!frames}
          onChange={(e) => {
            setPlaying(false);
            setN(Number(e.target.value));
          }}
          className="flex-1 accent-accent"
          aria-label="Frame"
        />
        <span className="text-xs text-content-muted tabular-nums shrink-0">
          {frames ? `${Math.min(n, frames)} / ${frames}` : "0 / 0"}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-content-muted">
        <label className="flex items-center gap-1">
          Speed
          <select value={fps} onChange={(e) => setFps(Number(e.target.value))} className="bg-app border border-border-ui rounded px-1" aria-label="Playback speed">
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s} fps
              </option>
            ))}
          </select>
        </label>
        <span>
          {formatDuration(timelapse.durationS)} plot · {formatDuration(playbackSeconds(frames, fps))} to watch
        </span>
        {formatStarted(timelapse.started) && <span>{formatStarted(timelapse.started)}</span>}
        <span className="flex-1" />
        {needsDownload && !downloading && (
          <button type="button" onClick={() => void download()} className="text-accent hover:underline">
            {timelapse.recording ? "Get new frames" : "Download the rest"}
          </button>
        )}
        {frames > 0 && (
          <button type="button" onClick={() => void api.openFolder(camera.url, timelapse.id)} className="text-accent hover:underline">
            Open folder
          </button>
        )}
      </div>
    </div>
  );
}
