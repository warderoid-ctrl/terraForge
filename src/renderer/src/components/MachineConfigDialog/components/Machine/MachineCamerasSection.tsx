import type { CameraRotation, MachineCamera } from "../../../../../../types";
import type { MachineConfigDialogController } from "../../hooks/useMachineConfigDialogController";
import { Field } from "../Field";
import { Section } from "../Section";

interface MachineCamerasSectionProps {
  controller: MachineConfigDialogController;
}

const ROTATIONS: CameraRotation[] = [0, 90, 180, 270];

/** A camera to add: the first is named for the pen head, the next for the bed. */
export function newCamera(existing: MachineCamera[]): MachineCamera {
  const first = existing.length === 0;
  return {
    id: crypto.randomUUID(),
    name: first ? "Nib" : existing.length === 1 ? "Bed" : `Camera ${existing.length + 1}`,
    url: first ? "http://terracam.local:81/stream" : "",
    rotation: 0,
    mirror: false,
    enabled: true,
  };
}

/**
 * The cameras that watch this machine. Kept outside the connection lock:
 * a camera is moved and aimed with the machine running.
 */
export function MachineCamerasSection({ controller }: MachineCamerasSectionProps) {
  const { form, change, inputCls } = controller;
  const cameras = form.cameras ?? [];

  const setCameras = (next: MachineCamera[]) => change({ cameras: next });
  const update = (id: string, patch: Partial<MachineCamera>) =>
    setCameras(cameras.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  return (
    <Section title="Cameras">
      <p className="text-xs text-content-faint">
        Live views shown by the toolbar's Camera button. Use a terraCam's stream address (
        <span className="font-mono text-content-muted">http://name.local:81/stream</span>), or any camera that
        serves MJPEG or JPEG snapshots over http.
      </p>

      {cameras.map((camera, i) => (
        <div key={camera.id} className="rounded-lg border border-border-ui p-3 space-y-3" aria-label={`Camera ${i + 1}`}>
          <div className="grid grid-cols-[1fr_2fr] gap-3">
            <Field label="Name">
              <input
                type="text"
                value={camera.name}
                onChange={(e) => update(camera.id, { name: e.target.value })}
                className={inputCls}
                placeholder="Nib"
              />
            </Field>
            <Field label="Stream address">
              <input
                type="text"
                value={camera.url}
                onChange={(e) => update(camera.id, { url: e.target.value })}
                className={inputCls + " font-mono"}
                placeholder="http://terracam.local:81/stream"
                spellCheck={false}
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-sm text-content">
              Rotate
              <select
                value={camera.rotation ?? 0}
                onChange={(e) => update(camera.id, { rotation: Number(e.target.value) as CameraRotation })}
                className={inputCls + " w-auto"}
                aria-label={`Rotate ${camera.name || "camera"}`}
              >
                {ROTATIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}°
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-content cursor-pointer">
              <input
                type="checkbox"
                checked={camera.mirror === true}
                onChange={(e) => update(camera.id, { mirror: e.target.checked })}
                className="accent-accent"
              />
              Mirror
            </label>
            <label className="flex items-center gap-2 text-sm text-content cursor-pointer">
              <input
                type="checkbox"
                checked={camera.enabled !== false}
                onChange={(e) => update(camera.id, { enabled: e.target.checked })}
                className="accent-accent"
              />
              Show
            </label>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => setCameras(cameras.filter((c) => c.id !== camera.id))}
              className="text-xs text-content-muted hover:text-red-400"
              aria-label={`Remove ${camera.name || "camera"}`}
            >
              Remove
            </button>
          </div>
        </div>
      ))}

      <button
        type="button"
        onClick={() => setCameras([...cameras, newCamera(cameras)])}
        className="text-sm text-accent hover:underline"
      >
        + Add camera
      </button>
    </Section>
  );
}
