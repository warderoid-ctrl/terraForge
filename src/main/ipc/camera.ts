import { ipcMain } from "electron";
import { CameraFeed, isCameraUrl, type CameraFeedOptions } from "../../machine/camera/cameraFeed";

export interface CameraIpcOptions {
  safeSend: (channel: string, ...args: unknown[]) => void;
  feedOptions?: CameraFeedOptions;
}

export interface CameraFeeds {
  start: (feedId: string, url: string) => void;
  stop: (feedId: string) => void;
  stopAll: () => void;
}

/**
 * Cameras are read here in the main process, not by the window: the window's
 * content security policy allows no outside images, and one connection per
 * camera is all a small camera board wants however many views show it.
 * Frames reach the window as JPEG bytes on "camera:frame".
 */
export function createCameraFeeds({ safeSend, feedOptions }: CameraIpcOptions): CameraFeeds {
  const feeds = new Map<string, CameraFeed>();

  const stop = (feedId: string) => {
    const feed = feeds.get(feedId);
    if (!feed) return;
    feeds.delete(feedId);
    feed.removeAllListeners();
    feed.stop();
    safeSend("camera:status", feedId, { state: "stopped" });
  };

  const start = (feedId: string, url: string) => {
    if (typeof feedId !== "string" || !feedId) throw new Error("A camera feed needs an id");
    if (typeof url !== "string" || !isCameraUrl(url)) {
      throw new Error("The camera address must start with http:// or https://");
    }
    const existing = feeds.get(feedId);
    if (existing && existing.url === url) {
      // Already watching: tell the (perhaps reloaded) window where it stands.
      safeSend("camera:status", feedId, existing.currentStatus);
      return;
    }
    if (existing) stop(feedId);

    const feed = new CameraFeed(url, feedOptions);
    feed.on("frame", (jpeg: Buffer) => safeSend("camera:frame", feedId, new Uint8Array(jpeg)));
    feed.on("status", (status) => safeSend("camera:status", feedId, status));
    feeds.set(feedId, feed);
    feed.start();
  };

  const stopAll = () => {
    for (const id of [...feeds.keys()]) stop(id);
  };

  return { start, stop, stopAll };
}

export function registerCameraIpcHandlers(feeds: CameraFeeds): void {
  ipcMain.handle("camera:start", (_e, feedId: string, url: string) => feeds.start(feedId, url));
  ipcMain.handle("camera:stop", (_e, feedId: string) => feeds.stop(feedId));
}
