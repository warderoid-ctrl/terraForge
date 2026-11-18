import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));
import { createServer, type Server, type ServerResponse } from "http";
import type { AddressInfo } from "net";
import { CameraFeed, friendlyError, isCameraUrl } from "../../../src/machine/camera/cameraFeed";
import { createCameraFeeds } from "../../../src/main/ipc/camera";
import type { CameraFeedStatus } from "../../../src/types";

const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, 0, 0, 0xff, 0xd9]);

let server: Server | null = null;
const feeds: CameraFeed[] = [];

afterEach(async () => {
  for (const f of feeds.splice(0)) f.stop();
  if (server) await new Promise((r) => server!.close(r));
  server = null;
});

/** A fake terraCam: /stream sends `count` frames 80 ms apart, /snapshot one JPEG. */
async function startCamera(count = 3): Promise<string> {
  server = createServer((req, res: ServerResponse) => {
    if (req.url === "/snapshot") {
      res.writeHead(200, { "Content-Type": "image/jpeg" });
      res.end(jpeg(9));
      return;
    }
    if (req.url === "/stream") {
      res.writeHead(200, { "Content-Type": "multipart/x-mixed-replace;boundary=terracamframe" });
      let n = 0;
      const timer = setInterval(() => {
        if (n >= count) return; // then hold the connection open, like a camera
        n++;
        const frame = jpeg(n);
        res.write(`--terracamframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`);
        res.write(frame);
        res.write("\r\n");
      }, 80);
      req.on("close", () => clearInterval(timer));
      return;
    }
    if (req.url === "/page") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html></html>");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

function watch(url: string) {
  const feed = new CameraFeed(url);
  feeds.push(feed);
  const frames: Buffer[] = [];
  const statuses: CameraFeedStatus[] = [];
  feed.on("frame", (f: Buffer) => frames.push(f));
  feed.on("status", (s: CameraFeedStatus) => statuses.push(s));
  return { feed, frames, statuses };
}

const until = async (check: () => boolean, ms = 3000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe("CameraFeed", () => {
  it("reads frames from an MJPEG stream and says it is live", async () => {
    const base = await startCamera(3);
    const { feed, frames, statuses } = watch(`${base}/stream`);
    feed.start();
    await until(() => frames.length === 3);
    expect(frames).toEqual([jpeg(1), jpeg(2), jpeg(3)]);
    expect(statuses[0].state).toBe("connecting");
    expect(feed.currentStatus.state).toBe("live");
  });

  it("reads a camera that only serves single JPEGs, again and again", async () => {
    const base = await startCamera();
    const { feed, frames } = watch(`${base}/snapshot`);
    feed.start();
    await until(() => frames.length >= 2, 3000);
    expect(frames[0]).toEqual(jpeg(9));
  });

  it("says so when the address is not a camera, and keeps trying", async () => {
    const base = await startCamera();
    const { feed, statuses } = watch(`${base}/page`);
    feed.start();
    await until(() => statuses.some((s) => s.state === "error"));
    expect(feed.currentStatus.message).toMatch(/Not a camera stream/);
    await until(() => statuses.filter((s) => s.state === "connecting").length >= 2);
  });

  it("reports a refused connection in plain words", async () => {
    const base = await startCamera();
    await new Promise((r) => server!.close(r));
    server = null;
    const { feed, statuses } = watch(`${base}/stream`);
    feed.start();
    await until(() => statuses.some((s) => s.state === "error"));
    expect(feed.currentStatus.message).toBe("The camera refused the connection");
  });

  it("stops sending frames once stopped", async () => {
    const base = await startCamera(50);
    const { feed, frames } = watch(`${base}/stream`);
    feed.start();
    await until(() => frames.length >= 1);
    feed.stop();
    const seen = frames.length;
    await new Promise((r) => setTimeout(r, 300));
    expect(frames.length).toBe(seen);
    expect(feed.currentStatus.state).toBe("stopped");
  });
});

describe("camera helpers", () => {
  it("only takes http(s) addresses", () => {
    expect(isCameraUrl("http://terracam.local:81/stream")).toBe(true);
    expect(isCameraUrl("https://cam.example/stream")).toBe(true);
    expect(isCameraUrl("file:///etc/passwd")).toBe(false);
    expect(isCameraUrl("terracam.local")).toBe(false);
  });

  it("explains network errors", () => {
    expect(friendlyError("fetch failed ENOTFOUND")).toBe("Camera not found on the network");
    expect(friendlyError("fetch failed ETIMEDOUT")).toBe("The camera did not answer");
  });
});

describe("createCameraFeeds", () => {
  it("sends frames and status tagged with the feed id, and one feed per id", async () => {
    const base = await startCamera(2);
    const sent: unknown[][] = [];
    const cams = createCameraFeeds({ safeSend: (...args) => sent.push(args) });
    cams.start("m1:nib", `${base}/stream`);
    cams.start("m1:nib", `${base}/stream`); // a second view of the same camera
    await until(() => sent.filter((s) => s[0] === "camera:frame").length === 2);
    const frames = sent.filter((s) => s[0] === "camera:frame");
    expect(frames.every((f) => f[1] === "m1:nib" && f[2] instanceof Uint8Array)).toBe(true);
    cams.stopAll();
    expect(sent.at(-1)).toEqual(["camera:status", "m1:nib", { state: "stopped" }]);
  });

  it("refuses an address that is not http(s)", () => {
    const cams = createCameraFeeds({ safeSend: () => {} });
    expect(() => cams.start("m1:x", "file:///tmp/x")).toThrow(/http/);
  });
});
