import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { mkdtemp, readdir, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() }, shell: { openPath: vi.fn() } }));

import { createTimelapseService } from "../../../src/main/ipc/timelapse";
import { TimelapseLibrary, frameFileName } from "../../../src/main/timelapse/timelapseLibrary";
import { TaskManager } from "../../../src/tasks/taskManager";
import { terraCamAddresses, isTimelapseId, parseRemoteTimelapse } from "../../../src/machine/camera/terracam";

const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, n & 0xff, 1, 2, 0xff, 0xd9]);
const CAMERA = "http://cam.test:81/stream";

/** A fake terraCam with two timelapses; 0002 has 5 frames, 0001 has 3. */
function fakeCamera() {
  const timelapses: Record<string, { job: string; frames: number; recording?: boolean }> = {
    "0001": { job: "spiral.gcode", frames: 3 },
    "0002": { job: "drawings/refraction.gcode", frames: 5 },
  };
  const deleted: string[] = [];
  const downloads: string[] = [];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const id = url.searchParams.get("id") ?? "";
    if (url.pathname === "/timelapses") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          sd: true,
          freeMB: 900,
          recording: false,
          items: Object.entries(timelapses).map(([tid, t]) => ({
            id: tid,
            job: t.job,
            frames: t.frames,
            started: 1763470000,
            durationS: 600,
            interval: 5,
            recording: t.recording === true,
          })),
        }),
      );
    } else if (url.pathname === "/timelapses/frame") {
      const t = timelapses[id];
      const n = Number(url.searchParams.get("n")) || t?.frames;
      if (!t || n > t.frames) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end('{"error":"no such frame"}');
        return;
      }
      res.writeHead(200, { "Content-Type": "image/jpeg" });
      res.end(jpeg(n));
    } else if (url.pathname === "/timelapses/download") {
      const t = timelapses[id];
      const from = Number(url.searchParams.get("from")) || 1;
      downloads.push(`${id}@${from}`);
      res.writeHead(200, {
        "Content-Type": "multipart/x-mixed-replace;boundary=terracamframe",
        "X-Frame-Count": String(t.frames),
      });
      for (let n = from; n <= t.frames; n++) {
        const f = jpeg(n);
        res.write(`--terracamframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${f.length}\r\nX-Frame: ${n}\r\n\r\n`);
        res.write(f);
        res.write("\r\n");
      }
      res.end("--terracamframe--\r\n");
    } else if (url.pathname === "/timelapses/delete") {
      deleted.push(id);
      delete timelapses[id];
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"ok":true}');
    } else if (url.pathname === "/timelapse/start" || url.pathname === "/timelapse/stop") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"ok":true}');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  return { server, timelapses, deleted, downloads };
}

let cam: ReturnType<typeof fakeCamera>;
let base = "";
let root = "";
let up = true;

/** Sends both of the camera's ports to the one fake server. */
const fetchVia = (url: string, init?: RequestInit) => {
  if (!up) return Promise.reject(Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }));
  return fetch(url.replace(/^http:\/\/cam\.test(:81)?/, base), init);
};

beforeEach(async () => {
  cam = fakeCamera();
  await new Promise<void>((r) => cam.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(cam.server.address() as AddressInfo).port}`;
  root = await mkdtemp(join(tmpdir(), "tf-timelapse-"));
  up = true;
});

afterEach(async () => {
  await new Promise((r) => cam.server.close(r));
  await rm(root, { recursive: true, force: true });
});

function service() {
  const taskManager = new TaskManager();
  const library = new TimelapseLibrary(root);
  return { svc: createTimelapseService({ library, taskManager, fetch: fetchVia }), taskManager, library };
}

describe("terraCam addresses", () => {
  it("derives the web and stream ports and a folder name from the stream address", () => {
    expect(terraCamAddresses("http://terracam-nib.local:81/stream")).toEqual({
      web: "http://terracam-nib.local",
      stream: "http://terracam-nib.local:81",
      key: "terracam-nib.local",
    });
  });

  it("only takes digit ids", () => {
    expect(isTimelapseId("0007")).toBe(true);
    expect(isTimelapseId("../etc")).toBe(false);
    expect(isTimelapseId("")).toBe(false);
    expect(parseRemoteTimelapse({ id: "../x" })).toBeNull();
  });
});

describe("timelapse service", () => {
  it("lists the camera's timelapses newest first", async () => {
    const { svc } = service();
    const list = await svc.list(CAMERA);
    expect(list.reachable).toBe(true);
    expect(list.freeMB).toBe(900);
    expect(list.items.map((t) => t.id)).toEqual(["0002", "0001"]);
    expect(list.items[0]).toMatchObject({ job: "drawings/refraction.gcode", frames: 5, localFrames: 0, onCamera: true });
  });

  it("downloads every frame, reporting progress, then reads them back", async () => {
    const { svc, taskManager } = service();
    const progress: (number | null)[] = [];
    taskManager.on("task-update", (t) => progress.push(t.progress));
    expect(await svc.download("t1", CAMERA, "0002")).toBe(5);
    expect(progress.at(-1)).toBe(100);
    expect(Buffer.from(await svc.frame(CAMERA, "0002", 3))).toEqual(jpeg(3));
    const files = await readdir(join(root, "cam.test", "0002"));
    expect(files.sort()).toEqual([...[1, 2, 3, 4, 5].map(frameFileName), "info.json"].sort());
    expect((await svc.list(CAMERA)).items[0].localFrames).toBe(5);
  });

  it("only fetches the frames it doesn't have", async () => {
    const { svc, library } = service();
    await library.writeFrame("cam.test", "0002", 1, jpeg(1));
    await library.writeFrame("cam.test", "0002", 2, jpeg(2));
    await svc.download("t2", CAMERA, "0002");
    expect(cam.downloads).toEqual(["0002@3"]);
    // Nothing missing: no request at all.
    await svc.download("t3", CAMERA, "0002");
    expect(cam.downloads).toEqual(["0002@3"]);
  });

  it("keeps a downloaded timelapse after it is deleted from the camera", async () => {
    const { svc } = service();
    await svc.download("t4", CAMERA, "0001");
    await svc.remove(CAMERA, "0001", "camera");
    expect(cam.deleted).toEqual(["0001"]);
    const kept = (await svc.list(CAMERA)).items.find((t) => t.id === "0001");
    expect(kept).toMatchObject({ onCamera: false, localFrames: 3, frames: 3, job: "spiral.gcode" });
    await svc.remove(CAMERA, "0001", "computer");
    expect((await svc.list(CAMERA)).items.find((t) => t.id === "0001")).toBeUndefined();
  });

  it("lists what is on this computer when the camera is off", async () => {
    const { svc } = service();
    await svc.download("t5", CAMERA, "0001");
    up = false;
    const list = await svc.list(CAMERA);
    expect(list.reachable).toBe(false);
    expect(list.error).toBe("The camera refused the connection");
    expect(list.items.map((t) => t.id)).toEqual(["0001"]);
  });

  it("shows the last frame as a thumbnail, from this computer or the camera", async () => {
    const { svc } = service();
    expect(Buffer.from((await svc.thumbnail(CAMERA, "0002"))!)).toEqual(jpeg(5));
    expect(await svc.thumbnail(CAMERA, "0099")).toBeNull();
  });

  it("fails the task with a plain reason when the timelapse is gone", async () => {
    const { svc, taskManager } = service();
    let last: { status: string; error?: string } | undefined;
    taskManager.on("task-update", (t) => (last = t));
    await expect(svc.download("t6", CAMERA, "0042")).rejects.toThrow(/no longer on the camera/);
    expect(last).toMatchObject({ status: "error" });
  });

  it("refuses ids that are not the camera's", async () => {
    const { svc } = service();
    await expect(svc.frame(CAMERA, "../../secret", 1)).rejects.toThrow(/Not a timelapse id/);
    await expect(svc.remove(CAMERA, "0001; rm", "both")).rejects.toThrow(/Not a timelapse id/);
  });
});
