import { useState } from "react";
import { useMachineStore } from "../../store/machineStore";
import { CameraView } from "./CameraView";
import { TimelapseBrowser } from "./TimelapseBrowser";

export type CameraPanelSize = "small" | "medium" | "large";

/** The panel's width in px at each size. */
export const CAMERA_PANEL_WIDTH: Record<CameraPanelSize, number> = {
  small: 300,
  medium: 480,
  large: 760,
};

const SIZES: CameraPanelSize[] = ["small", "medium", "large"];

/** Timelapse thumbnails per row at each size. */
const TIMELAPSE_COLUMNS: Record<CameraPanelSize, number> = { small: 2, medium: 3, large: 4 };

type CameraPanelView = "live" | "timelapses";

interface CameraPanelProps {
  onClose: () => void;
}

/**
 * Live views from the active machine's cameras. With two or more, they sit
 * side by side (stacked when the panel is small); clicking one shows it on
 * its own until it is clicked again.
 */
export function CameraPanel({ onClose }: CameraPanelProps) {
  const activeConfigId = useMachineStore((s) => s.activeConfigId);
  const config = useMachineStore((s) => s.configs.find((c) => c.id === s.activeConfigId));
  const [size, setSize] = useState<CameraPanelSize>("medium");
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [view, setView] = useState<CameraPanelView>("live");

  const cameras = (config?.cameras ?? []).filter((c) => c.enabled !== false && c.url.trim());
  const focused = cameras.find((c) => c.id === focusedId);
  const shown = focused ? [focused] : cameras;
  const columns = shown.length > 1 && size !== "small" ? Math.min(shown.length, 2) : 1;

  return (
    <div style={{ width: CAMERA_PANEL_WIDTH[size] }} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="flex gap-1 flex-1" role="tablist" aria-label="Camera view">
          {(["live", "timelapses"] as CameraPanelView[]).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={`text-xs font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded ${view === v ? "text-content bg-secondary" : "text-content-faint hover:text-content"}`}
            >
              {v === "live" ? "Live" : "Timelapses"}
            </button>
          ))}
        </div>
        <div className="flex rounded border border-border-ui overflow-hidden" role="group" aria-label="Camera panel size">
          {SIZES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSize(s)}
              aria-pressed={size === s}
              title={`${s[0].toUpperCase()}${s.slice(1)} view`}
              className={`px-2 py-0.5 text-[11px] ${size === s ? "bg-accent text-white" : "text-content-muted hover:bg-secondary"}`}
            >
              {s[0].toUpperCase()}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close camera view"
          title="Close camera view"
          className="text-content-muted hover:text-content px-1 leading-none"
        >
          ✕
        </button>
      </div>

      {!config || !activeConfigId ? (
        <p className="text-xs text-content-muted">Select a machine to see its cameras.</p>
      ) : cameras.length === 0 ? (
        <p className="text-xs text-content-muted">
          No cameras set up for <span className="text-content">{config.name}</span>. Add one under Machine
          settings → Cameras, for example <span className="font-mono">http://terracam.local:81/stream</span>.
        </p>
      ) : view === "timelapses" ? (
        <TimelapseBrowser cameras={cameras} columns={TIMELAPSE_COLUMNS[size]} />
      ) : (
        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {shown.map((camera) => (
            <CameraView
              key={camera.id}
              machineId={config.id}
              camera={camera}
              selected={focused?.id === camera.id}
              onSelect={
                cameras.length > 1 ? () => setFocusedId((id) => (id === camera.id ? null : camera.id)) : undefined
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
