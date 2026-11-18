import { describe, it, expect } from "vitest";
import { normalizeCameras, normalizeMachineConfig } from "../../../src/main/config/persistence";
import { createMachineConfig } from "../../helpers/factories";

describe("normalizeCameras", () => {
  it("keeps good cameras and fills in their defaults", () => {
    expect(normalizeCameras([{ id: "a", name: "Nib", url: " http://terracam-nib.local:81/stream " }])).toEqual([
      { id: "a", name: "Nib", url: "http://terracam-nib.local:81/stream", rotation: 0, mirror: false, enabled: true },
    ]);
  });

  it("keeps rotation, mirror and hidden cameras as saved", () => {
    const [cam] = normalizeCameras([{ id: "b", name: "Bed", url: "http://x", rotation: 270, mirror: true, enabled: false }]);
    expect(cam).toMatchObject({ rotation: 270, mirror: true, enabled: false });
  });

  it("drops entries without an id or address, and repeated ids", () => {
    const out = normalizeCameras([
      { name: "no id", url: "http://x" },
      { id: "c", name: "no url" },
      { id: "d", name: "One", url: "http://one" },
      { id: "d", name: "Two", url: "http://two" },
      null,
      "camera",
    ]);
    expect(out.map((c) => c.name)).toEqual(["One"]);
  });

  it("falls back on a bad rotation and a blank name", () => {
    const [cam] = normalizeCameras([{ id: "e", name: "  ", url: "http://x", rotation: 45 }]);
    expect(cam).toMatchObject({ name: "Camera", rotation: 0 });
  });

  it("is empty for anything that is not a list", () => {
    expect(normalizeCameras(undefined)).toEqual([]);
    expect(normalizeCameras({ id: "x" })).toEqual([]);
  });
});

describe("normalizeMachineConfig with cameras", () => {
  it("leaves cameras out when there are none", () => {
    const out = normalizeMachineConfig(createMachineConfig({ cameras: [] }));
    expect("cameras" in out).toBe(false);
  });

  it("keeps a nib and a bed camera", () => {
    const out = normalizeMachineConfig(
      createMachineConfig({
        cameras: [
          { id: "n", name: "Nib", url: "http://terracam-nib.local:81/stream" },
          { id: "b", name: "Bed", url: "http://terracam-bed.local:81/stream", rotation: 180 },
        ],
      }),
    );
    expect(out.cameras?.map((c) => c.name)).toEqual(["Nib", "Bed"]);
    expect(out.cameras?.[1].rotation).toBe(180);
  });
});
