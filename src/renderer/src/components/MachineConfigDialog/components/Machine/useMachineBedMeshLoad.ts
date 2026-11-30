import { useState } from "react";
import {
  MACHINE_BED_MESH_PATH,
  parseMachineBedMesh,
  type BedMeshBounds,
} from "../../../../../../types/bedMesh";
import { isJobInProgress, type BedMesh, type MachineStatus } from "../../../../../../types";
import { useStableMachineState } from "../../../../hooks/useStableMachineState";
import type { useBedMeshCalibration } from "./useBedMeshCalibration";

type Calibration = ReturnType<typeof useBedMeshCalibration>;

export const NO_MACHINE_BED_MESH =
  "No bed mesh on the SD card. Calibrate on terraDial first.";

/** A mesh read from the SD card, waiting for the user to review it. */
export interface PendingMachineBedMesh {
  mesh: BedMesh;
  mismatch: { file: BedMeshBounds; profile: BedMeshBounds } | null;
}

/**
 * A missing file: HTTP 404 over WiFi, or FluidNC's "file not found" /
 * "failed to open" / "file empty" errors (error:62–66) over serial.
 */
function isNotFound(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /\bHTTP 404\b|\berror:6[2-6]\b/.test(message);
}

/**
 * Loads the bed mesh another device (terraDial) left on the SD card, then
 * holds it for review. Nothing is saved until `save` is called.
 */
export function useMachineBedMeshLoad(
  calibration: Calibration,
  machineState: MachineStatus["state"] | null | undefined,
) {
  const { form, canCalibrate, persistMesh } = calibration;
  // Held through brief Run/Hold -> Idle blips, as the file browser does.
  const displayState = useStableMachineState(machineState);
  // Any HTTP request mid-job can drop a FluidNC 4.0 connection, and the job
  // with it (#170); 4.1 refuses with a 503. Hold off while a job is live.
  const jobActive = isJobInProgress(displayState);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMachineBedMesh | null>(null);

  const blocker = !canCalibrate
    ? null // the Calibrate button's reason covers this
    : jobActive
      ? "Wait for the job to finish. Reading the SD card during a job can interrupt it."
      : null;
  const disabled = !canCalibrate || jobActive || loading;

  const load = async () => {
    if (disabled) return;
    setError(null);
    setLoading(true);
    try {
      let text: string;
      try {
        text = await window.terraForge.fluidnc.fetchFileText(MACHINE_BED_MESH_PATH, "sdcard");
      } catch (err) {
        setError(
          isNotFound(err)
            ? NO_MACHINE_BED_MESH
            : `Could not read the bed mesh from the machine: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
      const result = parseMachineBedMesh(text, form);
      if (result.kind === "missing") setError(NO_MACHINE_BED_MESH);
      else if (result.kind === "invalid") {
        setError(`${MACHINE_BED_MESH_PATH} on the SD card isn't a valid bed mesh. ${result.reason}`);
      } else setPending({ mesh: result.mesh, mismatch: result.mismatch });
    } finally {
      setLoading(false);
    }
  };

  /** Same choice as the wizard's review: save, or save and enable. */
  const save = async (enable: boolean) => {
    if (!pending) return;
    await persistMesh({ bedMesh: pending.mesh, bedMeshEnabled: enable });
    setPending(null);
  };

  const discard = () => setPending(null);

  return { load, save, discard, loading, error, pending, blocker, disabled };
}
