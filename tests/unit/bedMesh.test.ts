import { describe, expect, it } from "vitest";
import {
  bedMeshBoundsForProfile,
  createBedMeshPoints,
  parseMachineBedMesh,
  interpolateBedMesh,
  isValidBedMesh,
  supportsBedMeshZCompensation,
} from "../../src/types/bedMesh";
import type { BedMesh } from "../../src/types";
import { createMachineConfig } from "../helpers/factories";

const mesh: BedMesh = {
  version: 1,
  name: "test",
  xPoints: 2,
  yPoints: 2,
  widthMM: 10,
  heightMM: 10,
  createdAt: "",
  points: [
    { x: 0, y: 0, z: 0 },
    { x: 10, y: 0, z: 2 },
    { x: 0, y: 10, z: 4 },
    { x: 10, y: 10, z: 6 },
  ],
};

describe("interpolateBedMesh", () => {
  it("bilinearly interpolates between four calibration points", () => {
    expect(interpolateBedMesh(mesh, 5, 5)).toBe(3);
  });

  describe("supportsBedMeshZCompensation", () => {
    it("requires a Z move in both pen commands, ignoring comments", () => {
      expect(supportsBedMeshZCompensation(createMachineConfig({
        penUpCommand: "G0Z15 ; Z is configured",
        penDownCommand: "G0Z0",
      }))).toBe(true);
      expect(supportsBedMeshZCompensation(createMachineConfig({
        penType: "servo",
        penUpCommand: "M3 S0",
        penDownCommand: "M3 S100",
      }))).toBe(false);
      expect(supportsBedMeshZCompensation(createMachineConfig({
        penUpCommand: "G0Z15",
        penDownCommand: "M3 S100 (Z0)",
      }))).toBe(false);
    });
  });

  it("clamps coordinates outside the calibrated bed", () => {
    expect(interpolateBedMesh(mesh, -5, 20)).toBe(4);
  });

  it("returns the exact value at the maximum boundary", () => {
    expect(interpolateBedMesh(mesh, 10, 10)).toBe(6);
  });

  it("uses explicit mesh bounds for centered coordinates", () => {
    const centered = { ...mesh, xMinMM: -5, yMinMM: -5 };
    expect(interpolateBedMesh(centered, -5, -5)).toBe(0);
    expect(interpolateBedMesh(centered, 0, 0)).toBe(3);
    expect(interpolateBedMesh(centered, 5, 5)).toBe(6);
    expect(createBedMeshPoints(2, 2, 10, 10, -5, -5)[0]).toEqual({ x: -5, y: -5, z: 0 });
  });

  it("rejects invalid dimensions and point counts", () => {
    expect(isValidBedMesh({ ...mesh, widthMM: 0 })).toBe(false);
    expect(interpolateBedMesh({ ...mesh, widthMM: 0 }, 5, 5)).toBeNull();
    expect(interpolateBedMesh({ ...mesh, points: mesh.points.slice(0, 3) }, 5, 5)).toBeNull();
    expect(isValidBedMesh({ ...mesh, xPoints: 33 })).toBe(false);
    expect(isValidBedMesh({ ...mesh, heightMM: 0 })).toBe(false);
    expect(() => createBedMeshPoints(2.5, 2, 10, 10)).toThrow(RangeError);
  });

  it("rejects non-finite point values", () => {
    expect(isValidBedMesh({
      ...mesh,
      points: [{ ...mesh.points[0], z: Number.NaN }, ...mesh.points.slice(1)],
    })).toBe(false);
  });
});

describe("parseMachineBedMesh", () => {
  const corner = { bedWidth: 594, bedHeight: 420, origin: "bottom-left" as const };
  const centre = { ...corner, origin: "center" as const };
  const now = new Date("2026-11-30T12:00:00.000Z");

  /** What terraDial writes: a 3×3 grid in row-major order, no timestamp. */
  function dialFile(overrides: Record<string, unknown> = {}): string {
    const xMinMM = (overrides.xMinMM as number | undefined) ?? 0;
    const yMinMM = (overrides.yMinMM as number | undefined) ?? 0;
    return JSON.stringify({
      version: 1,
      name: "terraDial 3x3",
      xPoints: 3,
      yPoints: 3,
      xMinMM,
      yMinMM,
      widthMM: 594,
      heightMM: 420,
      points: createBedMeshPoints(3, 3, 594, 420, xMinMM, yMinMM).map((p, i) => ({
        ...p,
        z: i === 0 ? 0 : -0.04 * i,
      })),
      createdAt: "",
      ...overrides,
    });
  }

  it("accepts the dial's file and fills in the empty createdAt", () => {
    const result = parseMachineBedMesh(dialFile(), corner, now);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.mesh.createdAt).toBe("2026-11-30T12:00:00.000Z");
    expect(result.mesh.name).toBe("terraDial 3x3");
    expect(result.mesh.points[1].z).toBeCloseTo(-0.04);
    expect(result.mismatch).toBeNull();
    expect(isValidBedMesh(result.mesh)).toBe(true);
  });

  it("keeps a createdAt that is already set", () => {
    const result = parseMachineBedMesh(dialFile({ createdAt: "2026-01-01T00:00:00.000Z" }), corner, now);
    expect(result.kind === "ok" && result.mesh.createdAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("treats an empty file as missing", () => {
    expect(parseMachineBedMesh("", corner).kind).toBe("missing");
    expect(parseMachineBedMesh("  \n", corner).kind).toBe("missing");
  });

  it("rejects text that isn't JSON", () => {
    const result = parseMachineBedMesh("<html>Not found</html>", corner);
    expect(result).toEqual({ kind: "invalid", reason: "The file isn't valid JSON." });
  });

  it("rejects JSON that isn't an object", () => {
    expect(parseMachineBedMesh("[1,2,3]", corner).kind).toBe("invalid");
  });

  it("rejects a wrong point count and says what it expected", () => {
    const file = JSON.parse(dialFile());
    file.points = file.points.slice(0, 8);
    const result = parseMachineBedMesh(JSON.stringify(file), corner);
    expect(result.kind).toBe("invalid");
    expect(result.kind === "invalid" && result.reason).toMatch(/9 points \(3 × 3\) but has 8/);
  });

  it("rejects another version", () => {
    const result = parseMachineBedMesh(dialFile({ version: 2 }), corner);
    expect(result.kind === "invalid" && result.reason).toMatch(/version 1/);
  });

  it("ignores a stray line around the JSON (serial $SD/Show)", () => {
    const result = parseMachineBedMesh(`[MSG:INFO: x]\n${dialFile()}\n`, corner, now);
    expect(result.kind).toBe("ok");
  });

  it("matches centre bounds against a centre-origin profile", () => {
    const result = parseMachineBedMesh(dialFile({ xMinMM: -297, yMinMM: -210 }), centre, now);
    expect(result.kind === "ok" && result.mismatch).toBeNull();
  });

  it("reports a mismatch when the dial used centre bounds but the profile is corner", () => {
    const result = parseMachineBedMesh(dialFile({ xMinMM: -297, yMinMM: -210 }), corner, now);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.mismatch).toEqual({
      file: { xMinMM: -297, yMinMM: -210, widthMM: 594, heightMM: 420 },
      profile: { xMinMM: 0, yMinMM: 0, widthMM: 594, heightMM: 420 },
    });
    // Not rescaled.
    expect(result.mesh.xMinMM).toBe(-297);
  });

  it("reports a mismatch when the bed size differs", () => {
    const result = parseMachineBedMesh(dialFile(), { ...corner, bedWidth: 420, bedHeight: 297 }, now);
    expect(result.kind === "ok" && result.mismatch?.profile.widthMM).toBe(420);
  });

  it("allows for the dial's three-decimal rounding", () => {
    const result = parseMachineBedMesh(dialFile(), { ...corner, bedWidth: 594.0004 }, now);
    expect(result.kind === "ok" && result.mismatch).toBeNull();
  });
});

describe("bedMeshBoundsForProfile", () => {
  it("starts at X0 Y0, or centres on the bed for a centre origin", () => {
    expect(bedMeshBoundsForProfile({ bedWidth: 300, bedHeight: 200, origin: "top-right" }))
      .toEqual({ xMinMM: 0, yMinMM: 0, widthMM: 300, heightMM: 200 });
    expect(bedMeshBoundsForProfile({ bedWidth: 300, bedHeight: 200, origin: "center" }))
      .toEqual({ xMinMM: -150, yMinMM: -100, widthMM: 300, heightMM: 200 });
  });
});
