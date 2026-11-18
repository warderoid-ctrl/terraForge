import { MjpegParser, boundaryFromContentType } from "./mjpegParser";

/**
 * A terraCam's timelapse API. A terraCam serves its live view on port 81
 * and everything else on port 80, so both addresses come from the stream
 * address in the machine profile.
 */

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 5000;

export interface TerraCamAddresses {
  /** e.g. http://terracam-nib.local */
  web: string;
  /** e.g. http://terracam-nib.local:81 */
  stream: string;
  /** A name for the camera that is safe as a folder name. */
  key: string;
}

export function terraCamAddresses(streamUrl: string): TerraCamAddresses {
  const url = new URL(streamUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("The camera address must start with http:// or https://");
  }
  const host = url.hostname.includes(":") ? `[${url.hostname}]` : url.hostname;
  return {
    web: `${url.protocol}//${host}`,
    stream: `${url.protocol}//${host}:81`,
    key: url.hostname.toLowerCase().replace(/[^a-z0-9.-]/g, "_") || "camera",
  };
}

/** True for ids the camera makes: digits only. Anything else never reaches a path or a URL. */
export function isTimelapseId(id: unknown): id is string {
  return typeof id === "string" && /^\d{1,8}$/.test(id);
}

/** What /timelapses says, before it is merged with what is on this computer. */
export interface RemoteTimelapseList {
  sd: boolean;
  freeMB?: number;
  totalMB?: number;
  recording: boolean;
  current?: { id: string; job: string; frames: number; paused: boolean; durationS: number };
  items: RemoteTimelapse[];
}

export interface RemoteTimelapse {
  id: string;
  job: string;
  started: number;
  durationS: number;
  interval: number;
  frames: number;
  width?: number;
  height?: number;
  recording: boolean;
  endedBy?: string;
  trigger?: string;
}

const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);

/** Checks and tidies one timelapse entry from the camera; null if it isn't one. */
export function parseRemoteTimelapse(raw: unknown): RemoteTimelapse | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isTimelapseId(r.id)) return null;
  return {
    id: r.id,
    job: str(r.job, r.id),
    started: num(r.started),
    durationS: num(r.durationS),
    interval: num(r.interval, 5),
    frames: Math.max(0, Math.floor(num(r.frames))),
    ...(typeof r.width === "number" ? { width: r.width } : {}),
    ...(typeof r.height === "number" ? { height: r.height } : {}),
    recording: r.recording === true,
    ...(typeof r.endedBy === "string" ? { endedBy: r.endedBy } : {}),
    ...(typeof r.trigger === "string" ? { trigger: r.trigger } : {}),
  };
}

export class TerraCamClient {
  readonly addresses: TerraCamAddresses;
  private readonly fetchFn: FetchFn;

  constructor(streamUrl: string, fetchFn?: FetchFn) {
    this.addresses = terraCamAddresses(streamUrl);
    this.fetchFn = fetchFn ?? ((u, init) => fetch(u, init));
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await this.fetchFn(`${this.addresses.web}${path}`, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      let message = `${res.status} ${res.statusText}`.trim();
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) message = body.error;
      } catch {
        // not JSON: keep the status line
      }
      throw new Error(message);
    }
    return res;
  }

  async list(): Promise<RemoteTimelapseList> {
    const res = await this.request("/timelapses");
    const raw = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.items)) {
      throw new Error("Not a terraCam (no timelapse list)");
    }
    const current = raw.current as Record<string, unknown> | undefined;
    return {
      sd: raw.sd === true,
      ...(typeof raw.freeMB === "number" ? { freeMB: raw.freeMB } : {}),
      ...(typeof raw.totalMB === "number" ? { totalMB: raw.totalMB } : {}),
      recording: raw.recording === true,
      ...(current && isTimelapseId(current.id)
        ? {
            current: {
              id: current.id,
              job: str(current.job),
              frames: num(current.frames),
              paused: current.paused === true,
              durationS: num(current.durationS),
            },
          }
        : {}),
      items: raw.items.map(parseRemoteTimelapse).filter((t): t is RemoteTimelapse => t !== null),
    };
  }

  /** Frame `n` from the card; 0 means the last one. */
  async frame(id: string, n: number): Promise<Buffer> {
    if (!isTimelapseId(id)) throw new Error("Not a timelapse id");
    const res = await this.request(`/timelapses/frame?id=${id}&n=${Math.max(0, Math.floor(n))}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async remove(id: string): Promise<void> {
    if (!isTimelapseId(id)) throw new Error("Not a timelapse id");
    await this.request(`/timelapses/delete?id=${id}`, { method: "POST" });
  }

  async start(job = "manual"): Promise<void> {
    await this.request(`/timelapse/start?job=${encodeURIComponent(job)}`, { method: "POST" });
  }

  async stop(): Promise<void> {
    await this.request("/timelapse/stop", { method: "POST" });
  }

  /**
   * Reads frames `from` onwards as one stream, handing each to `onFrame`
   * with its number. Resolves with the frame count the camera announced
   * (or, if it didn't, the last frame number seen).
   */
  async download(
    id: string,
    from: number,
    onFrame: (n: number, jpeg: Buffer, total: number) => Promise<void> | void,
    signal?: AbortSignal,
  ): Promise<number> {
    if (!isTimelapseId(id)) throw new Error("Not a timelapse id");
    const res = await this.fetchFn(`${this.addresses.stream}/timelapses/download?id=${id}&from=${from}`, { signal });
    if (!res.ok) throw new Error(`The camera answered ${res.status} ${res.statusText}`.trim());
    const boundary = boundaryFromContentType(res.headers.get("content-type"));
    if (!boundary || !res.body) throw new Error("The camera did not send a timelapse");
    const announced = Number(res.headers.get("x-frame-count"));
    let total = Number.isFinite(announced) && announced > 0 ? announced : 0;

    let n = from - 1;
    // Frames are written one after another, in order.
    let pending: Promise<void> = Promise.resolve();
    let failure: unknown = null;
    const parser = new MjpegParser(boundary, (jpeg) => {
      n++;
      const number = n;
      total = Math.max(total, number);
      pending = pending.then(async () => {
        if (failure) return;
        try {
          await onFrame(number, jpeg, total);
        } catch (err) {
          failure = err;
        }
      });
    });

    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) parser.push(value);
        if (failure) throw failure;
      }
    } finally {
      reader.releaseLock();
    }
    await pending;
    if (failure) throw failure;
    return total || n;
  }
}
