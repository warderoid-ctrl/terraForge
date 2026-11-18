import { mkdir, readdir, readFile, rm, writeFile } from "fs/promises";
import { join } from "path";
import { isTimelapseId, type RemoteTimelapse } from "../../machine/camera/terracam";

/**
 * Timelapses copied to this computer, one folder per camera and timelapse:
 *   <root>/<camera key>/<id>/00001.jpg ...
 *   <root>/<camera key>/<id>/info.json   what the camera said about it
 * Kept after they are deleted from the camera, and playable with it off.
 */

const FRAME_FILE = /^(\d{5,})\.jpg$/;

export function frameFileName(n: number): string {
  return `${String(n).padStart(5, "0")}.jpg`;
}

export class TimelapseLibrary {
  constructor(private readonly root: string) {}

  folder(cameraKey: string, id: string): string {
    if (!isTimelapseId(id)) throw new Error("Not a timelapse id");
    if (!/^[a-z0-9._-]+$/.test(cameraKey) || cameraKey.startsWith(".")) throw new Error("Not a camera name");
    return join(this.root, cameraKey, id);
  }

  /** Frames 1..n all here: the count stops at the first missing one. */
  async frameCount(cameraKey: string, id: string): Promise<number> {
    let names: string[];
    try {
      names = await readdir(this.folder(cameraKey, id));
    } catch {
      return 0;
    }
    const have = new Set(names.map((name) => FRAME_FILE.exec(name)?.[1]).filter(Boolean).map(Number));
    let n = 0;
    while (have.has(n + 1)) n++;
    return n;
  }

  async writeFrame(cameraKey: string, id: string, n: number, jpeg: Uint8Array): Promise<void> {
    const dir = this.folder(cameraKey, id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, frameFileName(n)), jpeg);
  }

  async readFrame(cameraKey: string, id: string, n: number): Promise<Buffer> {
    if (!Number.isInteger(n) || n < 1) throw new Error("Frames are numbered from 1");
    return readFile(join(this.folder(cameraKey, id), frameFileName(n)));
  }

  async writeInfo(cameraKey: string, id: string, info: RemoteTimelapse): Promise<void> {
    const dir = this.folder(cameraKey, id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "info.json"), JSON.stringify(info, null, 2), "utf-8");
  }

  async readInfo(cameraKey: string, id: string): Promise<RemoteTimelapse | null> {
    try {
      const raw = JSON.parse(await readFile(join(this.folder(cameraKey, id), "info.json"), "utf-8"));
      return raw && typeof raw === "object" ? (raw as RemoteTimelapse) : null;
    } catch {
      return null;
    }
  }

  /** Every timelapse of this camera that has at least one frame here. */
  async list(cameraKey: string): Promise<{ info: RemoteTimelapse; localFrames: number }[]> {
    let ids: string[];
    try {
      ids = (await readdir(join(this.root, cameraKey))).filter(isTimelapseId);
    } catch {
      return [];
    }
    const out: { info: RemoteTimelapse; localFrames: number }[] = [];
    for (const id of ids) {
      const localFrames = await this.frameCount(cameraKey, id);
      if (localFrames === 0) continue;
      const info = (await this.readInfo(cameraKey, id)) ?? {
        id,
        job: id,
        started: 0,
        durationS: 0,
        interval: 5,
        frames: localFrames,
        recording: false,
      };
      out.push({ info: { ...info, id }, localFrames });
    }
    return out;
  }

  async remove(cameraKey: string, id: string): Promise<void> {
    await rm(this.folder(cameraKey, id), { recursive: true, force: true });
  }
}
