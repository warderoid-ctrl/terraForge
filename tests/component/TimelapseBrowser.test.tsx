import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TimelapseBrowser } from "@renderer/features/camera/TimelapseBrowser";
import { formatDuration, jobTitle, timelapseWhere, playbackSeconds } from "@renderer/features/camera/timelapseFormat";
import type { MachineCamera, TimelapseInfo, TimelapseList } from "../../src/types";

const nib: MachineCamera = { id: "nib", name: "Nib", url: "http://terracam-nib.local:81/stream" };

const item = (over: Partial<TimelapseInfo> = {}): TimelapseInfo => ({
  id: "0002",
  job: "drawings/refraction.gcode",
  started: 0,
  durationS: 754,
  interval: 5,
  frames: 150,
  recording: false,
  localFrames: 0,
  onCamera: true,
  ...over,
});

function listing(over: Partial<TimelapseList> = {}): TimelapseList {
  return { reachable: true, sd: true, freeMB: 900, recording: false, items: [item()], ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(window.terraForge.timelapse.list).mockResolvedValue(listing());
  vi.mocked(window.terraForge.tasks.onTaskUpdate).mockReturnValue(() => {});
});

describe("timelapse formatting", () => {
  it("formats durations", () => {
    expect(formatDuration(45)).toBe("45s");
    expect(formatDuration(754)).toBe("12m 34s");
    expect(formatDuration(8040)).toBe("2h 14m");
  });

  it("names a timelapse after its job", () => {
    expect(jobTitle({ id: "0002", job: "drawings/refraction.gcode" })).toBe("refraction");
    expect(jobTitle({ id: "0003", job: "manual" })).toBe("Timelapse 0003");
  });

  it("says where a timelapse is", () => {
    expect(timelapseWhere(item({ recording: true }))).toBe("Recording");
    expect(timelapseWhere(item({ localFrames: 150 }))).toBe("Downloaded");
    expect(timelapseWhere(item({ localFrames: 20 }))).toBe("20 of 150 downloaded");
    expect(timelapseWhere(item({ onCamera: false, localFrames: 150 }))).toBe("On this computer");
    expect(playbackSeconds(150, 12)).toBe(12.5);
  });
});

describe("TimelapseBrowser", () => {
  it("lists a camera's timelapses with its recording state", async () => {
    render(<TimelapseBrowser cameras={[nib]} columns={2} />);
    expect(await screen.findByRole("listitem", { name: "refraction" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Not recording · 900 MB free");
    expect(screen.getByText("150 frames · 12m 34s")).toBeInTheDocument();
    expect(window.terraForge.timelapse.list).toHaveBeenCalledWith(nib.url);
  });

  it("shows a recording in progress and stops it", async () => {
    vi.mocked(window.terraForge.timelapse.list).mockResolvedValue(
      listing({ recording: true, current: { id: "0003", job: "spiral.gcode", frames: 42, paused: false, durationS: 210 } }),
    );
    render(<TimelapseBrowser cameras={[nib]} columns={2} />);
    expect(await screen.findByText("● Recording spiral: 42 frames")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(window.terraForge.timelapse.stop).toHaveBeenCalledWith(nib.url));
  });

  it("says when the camera can't be reached", async () => {
    vi.mocked(window.terraForge.timelapse.list).mockResolvedValue(
      listing({ reachable: false, error: "Camera not found on the network", sd: false, items: [] }),
    );
    render(<TimelapseBrowser cameras={[nib]} columns={2} />);
    expect(await screen.findByText("Camera not reachable: Camera not found on the network")).toBeInTheDocument();
  });

  it("asks where to delete from", async () => {
    vi.mocked(window.terraForge.timelapse.list).mockResolvedValue(listing({ items: [item({ localFrames: 150 })] }));
    render(<TimelapseBrowser cameras={[nib]} columns={2} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "From camera" }));
    await waitFor(() => expect(window.terraForge.timelapse.remove).toHaveBeenCalledWith(nib.url, "0002", "camera"));
  });

  it("opens the player and downloads what isn't here yet", async () => {
    vi.mocked(window.terraForge.timelapse.download).mockResolvedValue(150);
    render(<TimelapseBrowser cameras={[nib]} columns={2} />);
    fireEvent.click(await screen.findByTitle("Play"));
    expect(screen.getByLabelText("Timelapse player")).toBeInTheDocument();
    await waitFor(() =>
      expect(window.terraForge.timelapse.download).toHaveBeenCalledWith(expect.stringMatching(/^timelapse-0002-/), nib.url, "0002"),
    );
    expect(await screen.findByText("1 / 150")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("slider", { name: "Frame" }), { target: { value: "75" } });
    expect(screen.getByText("75 / 150")).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Back to timelapses" })));
    expect(await screen.findByRole("listitem", { name: "refraction" })).toBeInTheDocument();
  });

  it("plays a downloaded timelapse without downloading again", async () => {
    vi.mocked(window.terraForge.timelapse.list).mockResolvedValue(listing({ items: [item({ localFrames: 150 })] }));
    render(<TimelapseBrowser cameras={[nib]} columns={2} />);
    fireEvent.click(await screen.findByTitle("Play"));
    expect(screen.getByText("1 / 150")).toBeInTheDocument();
    expect(window.terraForge.timelapse.download).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open folder" }));
    expect(window.terraForge.timelapse.openFolder).toHaveBeenCalledWith(nib.url, "0002");
  });
});
