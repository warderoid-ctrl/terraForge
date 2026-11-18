import { ipcMain, shell } from "electron";
import { TerraCamClient, isTimelapseId, type RemoteTimelapse } from "../../machine/camera/terracam";
import { TimelapseLibrary } from "../timelapse/timelapseLibrary";
import { TaskManager } from "../../tasks/taskManager";
import { friendlyError } from "../../machine/camera/cameraFeed";
import type { TimelapseDeleteWhere, TimelapseInfo, TimelapseList } from "../../types";

export interface TimelapseServiceOptions {
  library: TimelapseLibrary;
  taskManager: TaskManager;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}

function errorText(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as Error & { cause?: { code?: string } }).cause;
  if (err.name === "TimeoutError" || err.name === "AbortError") return "The camera did not answer";
  return friendlyError([err.message, cause?.code].filter(Boolean).join(" "));
}

function toInfo(remote: RemoteTimelapse, localFrames: number, onCamera: boolean): TimelapseInfo {
  return {
    id: remote.id,
    job: remote.job,
    started: remote.started,
    durationS: remote.durationS,
    interval: remote.interval,
    frames: onCamera ? remote.frames : Math.max(remote.frames, localFrames),
    ...(remote.width ? { width: remote.width } : {}),
    ...(remote.height ? { height: remote.height } : {}),
    recording: onCamera && remote.recording,
    ...(remote.endedBy ? { endedBy: remote.endedBy } : {}),
    localFrames,
    onCamera,
  };
}

/** Timelapses on terraCams, merged with the copies kept on this computer. */
export function createTimelapseService({ library, taskManager, fetch }: TimelapseServiceOptions) {
  const client = (cameraUrl: string) => new TerraCamClient(cameraUrl, fetch);
  const checkId = (id: unknown): string => {
    if (!isTimelapseId(id)) throw new Error("Not a timelapse id");
    return id;
  };

  const list = async (cameraUrl: string): Promise<TimelapseList> => {
    const cam = client(cameraUrl);
    const key = cam.addresses.key;
    const local = await library.list(key);
    const localById = new Map(local.map((l) => [l.info.id, l]));

    let remote;
    try {
      remote = await cam.list();
    } catch (err) {
      return {
        reachable: false,
        error: errorText(err),
        sd: false,
        recording: false,
        items: local.map((l) => toInfo(l.info, l.localFrames, false)).sort((a, b) => b.id.localeCompare(a.id)),
      };
    }

    const items: TimelapseInfo[] = remote.items.map((r) => toInfo(r, localById.get(r.id)?.localFrames ?? 0, true));
    const onCamera = new Set(remote.items.map((r) => r.id));
    for (const l of local) if (!onCamera.has(l.info.id)) items.push(toInfo(l.info, l.localFrames, false));
    items.sort((a, b) => b.id.localeCompare(a.id));

    return {
      reachable: true,
      sd: remote.sd,
      ...(remote.freeMB !== undefined ? { freeMB: remote.freeMB } : {}),
      ...(remote.totalMB !== undefined ? { totalMB: remote.totalMB } : {}),
      recording: remote.recording,
      ...(remote.current ? { current: remote.current } : {}),
      items,
    };
  };

  const download = async (taskId: string, cameraUrl: string, rawId: string): Promise<number> => {
    const id = checkId(rawId);
    const cam = client(cameraUrl);
    const key = cam.addresses.key;
    const abort = new AbortController();
    taskManager.create(taskId, "file-download", `Downloading timelapse ${id}`);
    taskManager.registerCancelHandler(taskId, () => abort.abort());
    try {
      const remote = (await cam.list()).items.find((t) => t.id === id);
      if (!remote) throw new Error("That timelapse is no longer on the camera");
      const have = await library.frameCount(key, id);
      if (have < remote.frames) {
        await cam.download(
          id,
          have + 1,
          async (n, jpeg, total) => {
            await library.writeFrame(key, id, n, jpeg);
            taskManager.update(taskId, { progress: Math.round((n / Math.max(total, 1)) * 100) });
          },
          abort.signal,
        );
      }
      const count = await library.frameCount(key, id);
      await library.writeInfo(key, id, { ...remote, frames: remote.recording ? count : remote.frames });
      taskManager.complete(taskId);
      return count;
    } catch (err) {
      if (taskManager.isCancelled(taskId)) throw new Error("Download cancelled");
      const message = errorText(err);
      taskManager.fail(taskId, message);
      throw new Error(message);
    } finally {
      taskManager.clearCancelHandler(taskId);
    }
  };

  const frame = async (cameraUrl: string, id: string, n: number): Promise<Uint8Array> => {
    const key = client(cameraUrl).addresses.key;
    return new Uint8Array(await library.readFrame(key, checkId(id), n));
  };

  const thumbnail = async (cameraUrl: string, id: string): Promise<Uint8Array | null> => {
    const cam = client(cameraUrl);
    const key = cam.addresses.key;
    checkId(id);
    const have = await library.frameCount(key, id);
    try {
      if (have > 0) return new Uint8Array(await library.readFrame(key, id, have));
      return new Uint8Array(await cam.frame(id, 0));
    } catch {
      return null;
    }
  };

  const remove = async (cameraUrl: string, id: string, where: TimelapseDeleteWhere): Promise<void> => {
    const cam = client(cameraUrl);
    checkId(id);
    if (where === "camera" || where === "both") await cam.remove(id);
    if (where === "computer" || where === "both") await library.remove(cam.addresses.key, id);
  };

  const folder = (cameraUrl: string, id: string) => library.folder(client(cameraUrl).addresses.key, checkId(id));

  return {
    list,
    download,
    frame,
    thumbnail,
    remove,
    start: (cameraUrl: string, job?: string) => client(cameraUrl).start(job),
    stop: (cameraUrl: string) => client(cameraUrl).stop(),
    folder,
  };
}

export type TimelapseService = ReturnType<typeof createTimelapseService>;

/** Errors reach the window as plain messages, not Node's network codes. */
const plain =
  <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
  async (_e: unknown, ...args: A): Promise<R> => {
    try {
      return await fn(...args);
    } catch (err) {
      throw new Error(errorText(err));
    }
  };

export function registerTimelapseIpcHandlers(service: TimelapseService): void {
  ipcMain.handle("timelapse:list", plain(service.list));
  ipcMain.handle("timelapse:download", plain(service.download));
  ipcMain.handle("timelapse:frame", plain(service.frame));
  ipcMain.handle("timelapse:thumbnail", plain(service.thumbnail));
  ipcMain.handle("timelapse:remove", plain(service.remove));
  ipcMain.handle("timelapse:start", plain(service.start));
  ipcMain.handle("timelapse:stop", plain(service.stop));
  ipcMain.handle(
    "timelapse:openFolder",
    plain(async (cameraUrl: string, id: string) => {
      const error = await shell.openPath(service.folder(cameraUrl, id));
      if (error) throw new Error(error);
    }),
  );
}
