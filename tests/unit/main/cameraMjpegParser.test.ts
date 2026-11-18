import { describe, it, expect } from "vitest";
import { boundaryFromContentType, isJpeg, MjpegParser, MAX_MJPEG_BUFFER } from "../../../src/machine/camera/mjpegParser";

const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n, 0xff, 0xd9]);

function part(boundary: string, body: Buffer, withLength = true): Buffer {
  const head = `--${boundary}\r\nContent-Type: image/jpeg\r\n${withLength ? `Content-Length: ${body.length}\r\n` : ""}\r\n`;
  return Buffer.concat([Buffer.from(head), body, Buffer.from("\r\n")]);
}

function collect(boundary: string) {
  const frames: Buffer[] = [];
  const parser = new MjpegParser(boundary, (f) => frames.push(f));
  return { frames, parser };
}

describe("boundaryFromContentType", () => {
  it("reads plain and quoted boundaries", () => {
    expect(boundaryFromContentType("multipart/x-mixed-replace;boundary=terracamframe")).toBe("terracamframe");
    expect(boundaryFromContentType('multipart/x-mixed-replace; boundary="frame here"')).toBe("frame here");
    expect(boundaryFromContentType("multipart/x-mixed-replace; boundary=--myboundary")).toBe("--myboundary");
  });

  it("is null when there is none", () => {
    expect(boundaryFromContentType("image/jpeg")).toBeNull();
    expect(boundaryFromContentType(null)).toBeNull();
  });
});

describe("MjpegParser", () => {
  it("splits frames that carry a Content-Length", () => {
    const { frames, parser } = collect("b");
    parser.push(Buffer.concat([part("b", jpeg(1)), part("b", jpeg(2))]));
    expect(frames).toEqual([jpeg(1), jpeg(2)]);
  });

  it("joins frames split across chunks at any byte", () => {
    const stream = Buffer.concat([part("terracamframe", jpeg(1)), part("terracamframe", jpeg(2)), part("terracamframe", jpeg(3))]);
    for (const size of [1, 2, 3, 7, 13]) {
      const { frames, parser } = collect("terracamframe");
      for (let i = 0; i < stream.length; i += size) parser.push(stream.subarray(i, i + size));
      expect(frames).toEqual([jpeg(1), jpeg(2), jpeg(3)]);
    }
  });

  it("runs a part without a length up to the next boundary", () => {
    const { frames, parser } = collect("x");
    parser.push(Buffer.concat([part("x", jpeg(1), false), part("x", jpeg(2), false), Buffer.from("--x\r\n")]));
    expect(frames).toEqual([jpeg(1), jpeg(2)]);
  });

  it("accepts a boundary named with its dashes on", () => {
    const { frames, parser } = collect("--myboundary");
    // Such servers write the boundary as named, not with two more dashes.
    parser.push(Buffer.from("--myboundary\r\nContent-Type: image/jpeg\r\n\r\n"));
    parser.push(Buffer.concat([jpeg(4), Buffer.from("\r\n--myboundary\r\n")]));
    expect(frames).toEqual([jpeg(4)]);
  });

  it("skips parts that are not JPEGs", () => {
    const { frames, parser } = collect("b");
    parser.push(Buffer.concat([part("b", Buffer.from("hello there")), part("b", jpeg(5))]));
    expect(frames).toEqual([jpeg(5)]);
  });

  it("starts over rather than growing without bound", () => {
    const { frames, parser } = collect("b");
    parser.push(Buffer.from(`--b\r\nContent-Length: ${MAX_MJPEG_BUFFER * 2}\r\n\r\n`));
    parser.push(Buffer.alloc(MAX_MJPEG_BUFFER));
    parser.push(part("b", jpeg(6)));
    expect(frames).toEqual([jpeg(6)]);
  });

  it("knows a JPEG by its first bytes", () => {
    expect(isJpeg(jpeg(1))).toBe(true);
    expect(isJpeg(Buffer.from("GIF89a"))).toBe(false);
  });
});
