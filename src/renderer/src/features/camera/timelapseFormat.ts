import type { TimelapseInfo } from "../../../../types";

/** "45s", "12m 5s", "2h 14m". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

/** The start time, or "" when the camera's clock wasn't set. */
export function formatStarted(started: number, locale?: string): string {
  if (!started) return "";
  return new Date(started * 1000).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

/** Where a timelapse is, in a few words. */
export function timelapseWhere(t: TimelapseInfo): string {
  if (t.recording) return "Recording";
  if (!t.onCamera) return "On this computer";
  if (t.localFrames >= t.frames && t.frames > 0) return "Downloaded";
  if (t.localFrames > 0) return `${t.localFrames} of ${t.frames} downloaded`;
  return "On the camera";
}

/** How long it plays for at `fps`. */
export function playbackSeconds(frames: number, fps: number): number {
  return fps > 0 ? frames / fps : 0;
}

/** The name to show: the job file without its folder and .gcode ending. */
export function jobTitle(t: Pick<TimelapseInfo, "job" | "id">): string {
  const base = (t.job || "").split(/[\\/]/).pop() ?? "";
  const name = base.replace(/\.(g|gc|gco|gcode|nc|ngc)$/i, "");
  if (!name || name === "manual") return `Timelapse ${t.id}`;
  return name;
}
