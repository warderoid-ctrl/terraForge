import { useJogPanelPosition } from "../../components/JogControls/useJogPanelPosition";
import { PanelBoundary } from "../../components/PanelBoundary";
import { CameraPanel } from "./CameraPanel";

interface FloatingCameraPanelProps {
  /** Where the panel sits, from the window's left edge, until first dragged. */
  defaultLeft: number;
  /** Kept at least this far from the right edge, as the jog panel is. */
  minRightInset: number;
  onClose: () => void;
}

/** The camera panel, floating over the canvas and dragged by its grip like the jog panel. */
export function FloatingCameraPanel({ defaultLeft, minRightInset, onClose }: FloatingCameraPanelProps) {
  const { jogPos, jogPanelRef, startJogDrag, onJogDragMove, onJogDragEnd } = useJogPanelPosition(minRightInset);
  return (
    <div
      ref={jogPanelRef}
      className="fixed z-30 bg-panel border border-border-ui rounded-lg shadow-2xl overflow-hidden"
      style={jogPos ? { left: jogPos.x, top: jogPos.y } : { left: defaultLeft, top: 124 }}
      onPointerMove={onJogDragMove}
      onPointerUp={onJogDragEnd}
      onPointerCancel={onJogDragEnd}
    >
      <div
        className="h-2.5 w-full cursor-grab active:cursor-grabbing bg-secondary/50 hover:bg-secondary transition-colors"
        title="Drag to move"
        onPointerDown={startJogDrag}
      />
      <div className="p-3">
        <PanelBoundary name="camera">
          <CameraPanel onClose={onClose} />
        </PanelBoundary>
      </div>
    </div>
  );
}
