import { EventEmitter } from "events";
import type { CameraFeedStatus } from "../../types";
import { boundaryFromContentType, isJpeg, MjpegParser } from "./mjpegParser";

/** Frames sent on to the window no faster than this. */
export const MAX_FEED_FPS = 15;
/** How long a feed may go without a frame before it is restarted. */
export const STALL_TIMEOUT_MS = 10_000;
/** How often a camera that only serves single JPEGs is asked again. */
export const SNAPSHOT_INTERVAL_MS = 500;
const RETRY_DELAYS_MS = [1000, 2000, 5000, 10_000];

type FetchFn = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

export interface CameraFeedOptions {
  fetch?: FetchFn;
  now?: () => number;
}

/** True for the http(s) URLs a camera may be read from. */
export function isCameraUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * One camera, read in the main process: it connects, splits the stream into
 * JPEG frames, and reconnects (with a growing delay) when the camera drops
 * out, until stopped.
 *
 * Emits "frame" (jpeg: Buffer) and "status" (CameraFeedStatus).
 */
export class CameraFeed extends EventEmitter {
  private abort: AbortController | null = null;
  private running = false;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stallTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSentAt = 0;
  private frameTimes: number[] = [];
  private status: CameraFeedStatus = { state: "stopped" };
  private readonly fetchFn: FetchFn;
  private readonly now: () => number;

  constructor(
    readonly url: string,
    options: CameraFeedOptions = {},
  ) {
    super();
    this.fetchFn = options.fetch ?? ((u, init) => fetch(u, init));
    this.now = options.now ?? Date.now;
  }

  get currentStatus(): CameraFeedStatus {
    return this.status;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.attempt = 0;
    void this.connect();
  }

  stop(): void {
    this.running = false;
    this.clearTimers();
    this.abort?.abort();
    this.abort = null;
    this.setStatus({ state: "stopped" });
  }

  private clearTimers(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.stallTimer) clearTimeout(this.stallTimer);
    this.retryTimer = null;
    this.stallTimer = null;
  }

  private setStatus(status: CameraFeedStatus): void {
    const same =
      status.state === this.status.state &&
      status.message === this.status.message &&
      status.fps === this.status.fps;
    this.status = status;
    if (!same) this.emit("status", status);
  }

  private armStallTimer(controller: AbortController): void {
    if (this.stallTimer) clearTimeout(this.stallTimer);
    this.stallTimer = setTimeout(() => {
      if (this.abort === controller) controller.abort(new Error("No picture for 10 seconds"));
    }, STALL_TIMEOUT_MS);
  }

  private async connect(): Promise<void> {
    if (!this.running) return;
    const controller = new AbortController();
    this.abort = controller;
    this.setStatus({ state: "connecting" });
    this.armStallTimer(controller);

    try {
      const res = await this.fetchFn(this.url, { signal: controller.signal });
      if (!res.ok) throw new Error(`The camera answered ${res.status} ${res.statusText}`.trim());
      if (!res.body) throw new Error("The camera sent nothing");
      const contentType = res.headers.get("content-type") ?? "";

      if (/^image\/jpe?g/i.test(contentType)) {
        await this.readSnapshot(res, controller);
      } else {
        const boundary = boundaryFromContentType(contentType);
        if (!/multipart/i.test(contentType) || !boundary) {
          throw new Error(`Not a camera stream (${contentType || "no content type"})`);
        }
        await this.readStream(res, boundary, controller);
        if (!controller.signal.aborted) throw new Error("The camera closed the stream");
      }
    } catch (err) {
      if (!this.running || this.abort !== controller) return;
      const reason = controller.signal.aborted ? controller.signal.reason : err;
      this.fail(errorText(reason));
      return;
    }
    // A snapshot camera: ask again shortly.
    if (this.running && this.abort === controller) {
      this.retryTimer = setTimeout(() => void this.connect(), SNAPSHOT_INTERVAL_MS);
    }
  }

  private fail(message: string): void {
    this.clearTimers();
    this.abort = null;
    this.frameTimes = [];
    this.setStatus({ state: "error", message: friendlyError(message) });
    const delay = RETRY_DELAYS_MS[Math.min(this.attempt, RETRY_DELAYS_MS.length - 1)];
    this.attempt++;
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  private async readStream(res: Response, boundary: string, controller: AbortController): Promise<void> {
    const parser = new MjpegParser(boundary, (jpeg) => this.gotFrame(jpeg, controller));
    const reader = res.body!.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value) parser.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }

  private async readSnapshot(res: Response, controller: AbortController): Promise<void> {
    const jpeg = Buffer.from(await res.arrayBuffer());
    if (!isJpeg(jpeg)) throw new Error("The camera sent a picture that is not a JPEG");
    this.gotFrame(jpeg, controller);
  }

  private gotFrame(jpeg: Buffer, controller: AbortController): void {
    if (!this.running || this.abort !== controller) return;
    this.attempt = 0;
    this.armStallTimer(controller);
    const now = this.now();
    this.frameTimes.push(now);
    while (this.frameTimes.length && now - this.frameTimes[0] > 2000) this.frameTimes.shift();
    const span = (now - this.frameTimes[0]) / 1000;
    const fps = this.frameTimes.length > 1 && span > 0 ? Math.round((this.frameTimes.length - 1) / span) : undefined;
    this.setStatus({ state: "live", fps });

    if (now - this.lastSentAt < 1000 / MAX_FEED_FPS) return;
    this.lastSentAt = now;
    this.emit("frame", jpeg);
  }
}

/** An error's message, with the network code fetch() keeps in its cause. */
function errorText(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
  return [err.message, cause?.code, cause?.message].filter(Boolean).join(" ");
}

/** Turns Node's network error codes into something a person can act on. */
export function friendlyError(message: string): string {
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(message)) return "Camera not found on the network";
  if (/ECONNREFUSED/i.test(message)) return "The camera refused the connection";
  if (/EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|timed? ?out/i.test(message)) return "The camera did not answer";
  if (/fetch failed/i.test(message)) return "Could not reach the camera";
  return message;
}
