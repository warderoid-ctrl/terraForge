import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { CameraPanel } from "@renderer/features/camera/CameraPanel";
import { drawTransformed, rotatedSize, cameraFeedId } from "@renderer/features/camera/CameraView";
import { useMachineStore } from "@renderer/store/machineStore";
import { createMachineConfig } from "../helpers/factories";
import type { CameraFeedStatus, MachineCamera } from "../../src/types";

const nib: MachineCamera = { id: "nib", name: "Nib", url: "http://terracam-nib.local:81/stream" };
const bed: MachineCamera = { id: "bed", name: "Bed", url: "http://terracam-bed.local:81/stream", rotation: 90 };

function useMachine(cameras?: MachineCamera[]) {
  const cfg = createMachineConfig({ name: "A2X", cameras });
  useMachineStore.setState({ configs: [cfg], activeConfigId: cfg.id });
  return cfg;
}

/** Captures the status listeners the views register, so tests can push status in. */
function statusPusher() {
  const listeners: ((id: string, s: CameraFeedStatus) => void)[] = [];
  vi.mocked(window.terraForge.camera.onStatus).mockImplementation((cb) => {
    listeners.push(cb);
    return () => {};
  });
  return (id: string, s: CameraFeedStatus) => act(() => listeners.forEach((l) => l(id, s)));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(window.terraForge.camera.onStatus).mockReturnValue(() => {});
  vi.mocked(window.terraForge.camera.onFrame).mockReturnValue(() => {});
  useMachineStore.setState({ configs: [], activeConfigId: null });
});

describe("CameraPanel", () => {
  it("asks for a machine when none is selected", () => {
    render(<CameraPanel onClose={() => {}} />);
    expect(screen.getByText(/Select a machine/)).toBeInTheDocument();
  });

  it("says how to add a camera when the machine has none", () => {
    useMachine();
    render(<CameraPanel onClose={() => {}} />);
    expect(screen.getByText(/No cameras set up for/)).toBeInTheDocument();
    expect(window.terraForge.camera.start).not.toHaveBeenCalled();
  });

  it("starts a feed for each shown camera and stops them when closed", () => {
    const cfg = useMachine([nib, bed, { id: "off", name: "Off", url: "http://off", enabled: false }]);
    const { unmount } = render(<CameraPanel onClose={() => {}} />);
    expect(screen.getByRole("figure", { name: "Nib camera" })).toBeInTheDocument();
    expect(screen.getByRole("figure", { name: "Bed camera" })).toBeInTheDocument();
    expect(screen.queryByRole("figure", { name: "Off camera" })).not.toBeInTheDocument();
    expect(window.terraForge.camera.start).toHaveBeenCalledWith(`${cfg.id}:nib`, nib.url);
    expect(window.terraForge.camera.start).toHaveBeenCalledWith(`${cfg.id}:bed`, bed.url);
    unmount();
    expect(window.terraForge.camera.stop).toHaveBeenCalledWith(`${cfg.id}:nib`);
    expect(window.terraForge.camera.stop).toHaveBeenCalledWith(`${cfg.id}:bed`);
  });

  it("shows one camera on its own when clicked, and both again on a second click", () => {
    useMachine([nib, bed]);
    render(<CameraPanel onClose={() => {}} />);
    fireEvent.click(screen.getByTitle("Show only Nib"));
    expect(screen.queryByRole("figure", { name: "Bed camera" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Show all cameras"));
    expect(screen.getByRole("figure", { name: "Bed camera" })).toBeInTheDocument();
  });

  it("shows each feed's status", () => {
    const cfg = useMachine([nib]);
    const push = statusPusher();
    render(<CameraPanel onClose={() => {}} />);
    push(`${cfg.id}:nib`, { state: "live", fps: 12 });
    expect(screen.getByRole("status")).toHaveTextContent("Live · 12 fps");
    push(`${cfg.id}:nib`, { state: "error", message: "Camera not found on the network" });
    expect(screen.getByText("Camera not found on the network")).toBeInTheDocument();
  });

  it("switches to the timelapses of the same cameras, stopping the live feeds", async () => {
    const cfg = useMachine([nib, bed]);
    render(<CameraPanel onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "Timelapses" }));
    expect(screen.getByRole("tab", { name: "Timelapses" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("region", { name: "Nib timelapses" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Bed timelapses" })).toBeInTheDocument();
    expect(window.terraForge.camera.stop).toHaveBeenCalledWith(`${cfg.id}:nib`);
    expect(window.terraForge.timelapse.list).toHaveBeenCalledWith(nib.url);
  });

  it("closes from its close button", () => {
    const onClose = vi.fn();
    render(<CameraPanel onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close camera view" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("camera picture helpers", () => {
  it("swaps width and height for quarter turns", () => {
    expect(rotatedSize(800, 600, 0)).toEqual({ width: 800, height: 600 });
    expect(rotatedSize(800, 600, 90)).toEqual({ width: 600, height: 800 });
    expect(rotatedSize(800, 600, 270)).toEqual({ width: 600, height: 800 });
  });

  it("turns and mirrors about the centre", () => {
    const calls: string[] = [];
    const ctx = new Proxy({} as CanvasRenderingContext2D, {
      get: (_t, prop: string) => (...args: unknown[]) => calls.push(`${prop}(${args.map((a) => (typeof a === "number" ? Math.round(a * 100) / 100 : "img")).join(",")})`),
    });
    drawTransformed(ctx, { width: 800, height: 600 } as unknown as ImageBitmap, 90, true);
    expect(calls).toContain("translate(300,400)");
    expect(calls).toContain("rotate(1.57)");
    expect(calls).toContain("scale(-1,1)");
    expect(calls).toContain("drawImage(img,-400,-300)");
  });

  it("names feeds per machine", () => {
    expect(cameraFeedId("m1", "nib")).toBe("m1:nib");
  });
});
