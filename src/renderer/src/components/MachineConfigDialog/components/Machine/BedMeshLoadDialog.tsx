import { AlertTriangle } from "lucide-react";
import type { BedMeshBounds } from "../../../../../../types/bedMesh";
import type { MachineConfig } from "../../../../../../types";
import { useModalFocus } from "../../../../hooks/useModalFocus";
import { Button } from "../../../ui";
import { MeshHeatMap } from "./BedMeshHeatMap";
import type { PendingMachineBedMesh } from "./useMachineBedMeshLoad";

interface Props {
  form: Pick<MachineConfig, "bedWidth" | "bedHeight" | "origin">;
  pending: PendingMachineBedMesh;
  zCompensationAvailable: boolean;
  onSave: (enable: boolean) => void;
  onDiscard: () => void;
}

/**
 * Review of a mesh read from the SD card, before it replaces the saved one:
 * the same heat map as the wizard's review, plus a warning when the mesh
 * covers a different area from the one this profile's bed would.
 */
export function BedMeshLoadDialog({
  form,
  pending,
  zCompensationAvailable,
  onSave,
  onDiscard,
}: Props) {
  const { mesh, mismatch } = pending;
  const { ref, onKeyDown } = useModalFocus<HTMLDivElement>({ onEscape: onDiscard });
  const offsets = mesh.points.map((p) => p.z);
  const range = Math.max(...offsets) - Math.min(...offsets);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby="bed-mesh-load-title"
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto p-4 bg-black/60"
      onKeyDown={onKeyDown}
      tabIndex={-1}
    >
      <div className="bg-panel border border-border-ui rounded-lg shadow-2xl w-full max-w-[540px] max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-border-ui">
          <h2 id="bed-mesh-load-title" className="text-content font-semibold text-base tracking-wide">
            Load bed mesh from machine
          </h2>
        </div>

        <div className="p-5 flex-1 min-h-0 overflow-y-auto flex flex-col gap-4">
          <p className="text-sm text-content-muted leading-relaxed">
            <span className="text-content font-semibold">{mesh.name || "Unnamed mesh"}</span>
            {" · "}
            {mesh.xPoints} × {mesh.yPoints} points. The highest and lowest points differ by{" "}
            <span className="text-content font-semibold">{range.toFixed(2)} mm</span>. Saving
            replaces this profile's current mesh.
          </p>

          {mismatch && (
            <div
              role="alert"
              className="rounded border border-orange-500/40 bg-orange-500/10 p-3 text-xs text-content space-y-2"
            >
              <p className="flex items-start gap-1.5 font-semibold text-orange-400">
                <AlertTriangle size={14} className="shrink-0 mt-px" />
                This mesh covers a different area from this profile's bed.
              </p>
              <table className="font-mono">
                <tbody>
                  <BoundsRow label="Mesh file" bounds={mismatch.file} />
                  <BoundsRow label="This profile" bounds={mismatch.profile} />
                </tbody>
              </table>
              <p className="text-content-muted">
                It will be saved as it is, not rescaled. Outside the mesh, compensation uses the
                nearest edge value. Check the bed size and "X0 Y0 at bed centre" on terraDial, or
                this profile's bed size and origin.
              </p>
            </div>
          )}

          <MeshHeatMap form={form} mesh={mesh} />
        </div>

        <div className="flex gap-2 items-center px-5 py-3 border-t border-border-ui">
          <Button variant="secondary" onClick={onDiscard} className="mr-auto">
            Discard
          </Button>
          <Button variant="secondary" onClick={() => onSave(false)}>
            Save
          </Button>
          <Button
            variant="primary"
            onClick={() => onSave(true)}
            disabled={!zCompensationAvailable}
            data-autofocus
          >
            Save and enable
          </Button>
        </div>
      </div>
    </div>
  );
}

function BoundsRow({ label, bounds }: { label: string; bounds: BedMeshBounds }) {
  const mm = (value: number) => `${Number(value.toFixed(2))}`;
  return (
    <tr>
      <th scope="row" className="pr-3 text-left font-sans font-normal text-content-muted">
        {label}
      </th>
      <td>
        {mm(bounds.widthMM)} × {mm(bounds.heightMM)} mm from X{mm(bounds.xMinMM)} Y{mm(bounds.yMinMM)}
      </td>
    </tr>
  );
}
