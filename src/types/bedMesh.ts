import type { BedMesh, BedMeshPoint, MachineConfig } from "./index";

export const MAX_BED_MESH_GRID_POINTS = 32;

export function supportsBedMeshZCompensation(
  config: Pick<MachineConfig, "penUpCommand" | "penDownCommand">,
): boolean {
  const hasZWord = (command: string) => {
    const code = command.split(/[;(]/, 1)[0];
    return /Z\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)/i.test(code);
  };
  return hasZWord(config.penUpCommand) && hasZWord(config.penDownCommand);
}

/** Returns the bilinearly interpolated Z offset, clamped to the calibrated bed. */
export function isValidBedMesh(mesh: BedMesh | null | undefined): mesh is BedMesh {
  return !!mesh &&
    mesh.version === 1 &&
    typeof mesh.name === "string" &&
    Number.isInteger(mesh.xPoints) &&
    Number.isInteger(mesh.yPoints) &&
    mesh.xPoints >= 2 &&
    mesh.xPoints <= MAX_BED_MESH_GRID_POINTS &&
    mesh.yPoints >= 2 &&
    mesh.yPoints <= MAX_BED_MESH_GRID_POINTS &&
    (mesh.xMinMM === undefined || Number.isFinite(mesh.xMinMM)) &&
    (mesh.yMinMM === undefined || Number.isFinite(mesh.yMinMM)) &&
    Number.isFinite(mesh.widthMM) &&
    Number.isFinite(mesh.heightMM) &&
    mesh.widthMM > 0 &&
    mesh.heightMM > 0 &&
    Array.isArray(mesh.points) &&
    mesh.points.length === mesh.xPoints * mesh.yPoints &&
    mesh.points.every((point) =>
      !!point &&
      Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z));
}

export function createBedMeshInterpolator(
  mesh: BedMesh | null | undefined,
): ((x: number, y: number) => number) | null {
  if (!isValidBedMesh(mesh)) return null;
  const xMin = mesh.xMinMM ?? 0;
  const yMin = mesh.yMinMM ?? 0;
  return (x: number, y: number) => {
    const tx = Math.max(0, Math.min(1, (x - xMin) / mesh.widthMM)) * (mesh.xPoints - 1);
    const ty = Math.max(0, Math.min(1, (y - yMin) / mesh.heightMM)) * (mesh.yPoints - 1);
    const x0 = Math.min(mesh.xPoints - 2, Math.floor(tx));
    const y0 = Math.min(mesh.yPoints - 2, Math.floor(ty));
    const x1 = x0 + 1;
    const y1 = y0 + 1;
    const fx = tx - x0;
    const fy = ty - y0;
    const at = (px: number, py: number): BedMeshPoint => mesh.points[py * mesh.xPoints + px];
    const z00 = at(x0, y0).z;
    const z10 = at(x1, y0).z;
    const z01 = at(x0, y1).z;
    const z11 = at(x1, y1).z;
    return z00 * (1 - fx) * (1 - fy) + z10 * fx * (1 - fy) + z01 * (1 - fx) * fy + z11 * fx * fy;
  };
}

export function interpolateBedMesh(mesh: BedMesh, x: number, y: number): number | null {
  return createBedMeshInterpolator(mesh)?.(x, y) ?? null;
}

/** Where a mesh sits on the bed, in the work-coordinate frame. */
export interface BedMeshBounds {
  xMinMM: number;
  yMinMM: number;
  widthMM: number;
  heightMM: number;
}

/**
 * The bounds the calibration wizard probes for this profile: the whole bed,
 * starting at X0 Y0, or centred on it when the origin is at the centre.
 */
export function bedMeshBoundsForProfile(
  profile: Pick<MachineConfig, "bedWidth" | "bedHeight" | "origin">,
): BedMeshBounds {
  const centred = profile.origin === "center";
  return {
    xMinMM: centred ? -profile.bedWidth / 2 : 0,
    yMinMM: centred ? -profile.bedHeight / 2 : 0,
    widthMM: profile.bedWidth,
    heightMM: profile.bedHeight,
  };
}

/** The file another device (terraDial) leaves on the SD card for terraForge to load. */
export const MACHINE_BED_MESH_PATH = "/bedmesh.json";

/** Bounds closer than this are the same; the dial writes three decimals. */
const BOUNDS_TOLERANCE_MM = 0.01;

export type MachineBedMeshResult =
  /** No file, or an empty one. */
  | { kind: "missing" }
  /** Not JSON, or not a mesh `isValidBedMesh` accepts. */
  | { kind: "invalid"; reason: string }
  /**
   * A valid mesh. `mismatch` is set when its bounds differ from the ones the
   * wizard would use for this profile, to show the user before saving.
   */
  | {
      kind: "ok";
      mesh: BedMesh;
      mismatch: { file: BedMeshBounds; profile: BedMeshBounds } | null;
    };

/**
 * Reads the text of `/bedmesh.json` as a mesh for `profile`. An empty
 * `createdAt` (the dial has no clock) is filled in with `now`. Never
 * rescales: a mesh with other bounds is returned as it is, with the mismatch.
 */
export function parseMachineBedMesh(
  text: string,
  profile: Pick<MachineConfig, "bedWidth" | "bedHeight" | "origin">,
  now: Date = new Date(),
): MachineBedMeshResult {
  if (!text.trim()) return { kind: "missing" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonObject(text));
  } catch {
    return { kind: "invalid", reason: "The file isn't valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { kind: "invalid", reason: "The file doesn't contain a bed mesh." };
  }

  const raw = parsed as Partial<BedMesh>;
  const mesh = {
    ...raw,
    createdAt:
      typeof raw.createdAt === "string" && raw.createdAt
        ? raw.createdAt
        : now.toISOString(),
  } as BedMesh;
  if (!isValidBedMesh(mesh)) {
    return { kind: "invalid", reason: describeInvalidMesh(raw) };
  }

  const file: BedMeshBounds = {
    xMinMM: mesh.xMinMM ?? 0,
    yMinMM: mesh.yMinMM ?? 0,
    widthMM: mesh.widthMM,
    heightMM: mesh.heightMM,
  };
  const expected = bedMeshBoundsForProfile(profile);
  const differs = (Object.keys(file) as (keyof BedMeshBounds)[]).some(
    (key) => Math.abs(file[key] - expected[key]) > BOUNDS_TOLERANCE_MM,
  );
  return { kind: "ok", mesh, mismatch: differs ? { file, profile: expected } : null };
}

/**
 * Over serial, `$SD/Show` returns the file's lines, which can be joined by
 * a stray status or message line. Keep the outermost `{…}`.
 */
function extractJsonObject(text: string): string {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

/** The first thing wrong with a parsed object that isn't a valid mesh. */
function describeInvalidMesh(raw: Partial<BedMesh>): string {
  if (raw.version !== 1) return "It isn't a version 1 bed mesh.";
  const { xPoints, yPoints, points } = raw;
  if (
    !Number.isInteger(xPoints) || !Number.isInteger(yPoints) ||
    xPoints! < 2 || yPoints! < 2 ||
    xPoints! > MAX_BED_MESH_GRID_POINTS || yPoints! > MAX_BED_MESH_GRID_POINTS
  ) {
    return "Its grid size isn't valid.";
  }
  if (!Array.isArray(points) || points.length !== xPoints! * yPoints!) {
    return `It should have ${xPoints! * yPoints!} points (${xPoints} × ${yPoints}) but has ${Array.isArray(points) ? points.length : "none"}.`;
  }
  return "Some of its values are missing or aren't numbers.";
}

export function createBedMeshPoints(
  xPoints: number,
  yPoints: number,
  widthMM: number,
  heightMM: number,
  xMinMM = 0,
  yMinMM = 0,
): BedMeshPoint[] {
  if (
    !Number.isInteger(xPoints) || xPoints < 2 || xPoints > MAX_BED_MESH_GRID_POINTS ||
    !Number.isInteger(yPoints) || yPoints < 2 || yPoints > MAX_BED_MESH_GRID_POINTS ||
    !Number.isFinite(widthMM) || widthMM <= 0 ||
    !Number.isFinite(heightMM) || heightMM <= 0 ||
    !Number.isFinite(xMinMM) || !Number.isFinite(yMinMM)
  ) {
    throw new RangeError("Invalid bed mesh dimensions or bounds.");
  }
  return Array.from({ length: yPoints }, (_, row) =>
    Array.from({ length: xPoints }, (_, column) => ({
      x: xMinMM + (column / (xPoints - 1)) * widthMM,
      y: yMinMM + (row / (yPoints - 1)) * heightMM,
      z: 0,
    })),
  ).flat();
}
