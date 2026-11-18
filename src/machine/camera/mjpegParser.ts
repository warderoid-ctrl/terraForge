/**
 * Splits an MJPEG stream (multipart/x-mixed-replace) into JPEG frames.
 *
 * Bytes are pushed in as they arrive, in chunks of any size; each whole
 * frame found is handed to `onFrame`. A part's Content-Length is used when
 * it has one (terraCam and most ESP32 firmware send it). Without one, the
 * part runs to the next boundary.
 */

const HEADER_END = Buffer.from("\r\n\r\n");

/** Frames bigger than this are dropped and the parser starts over. */
export const MAX_MJPEG_BUFFER = 8 * 1024 * 1024;

/**
 * The boundary named in a Content-Type such as
 * `multipart/x-mixed-replace;boundary=frame`, or null when it names none.
 */
export function boundaryFromContentType(contentType: string | null | undefined): string | null {
  if (!contentType) return null;
  const match = /boundary\s*=\s*("([^"]+)"|[^;\s]+)/i.exec(contentType);
  if (!match) return null;
  return match[2] ?? match[1];
}

export class MjpegParser {
  private buffer: Buffer = Buffer.alloc(0);
  private readonly marker: Buffer;

  constructor(
    boundary: string,
    private readonly onFrame: (jpeg: Buffer) => void,
  ) {
    // Parts are opened by "--" + boundary. Some servers name the boundary
    // with its dashes already on, and write it the same way in the body:
    // searching for the name alone then still finds it.
    this.marker = Buffer.from(boundary.startsWith("--") ? boundary : `--${boundary}`);
  }

  push(chunk: Uint8Array): void {
    this.buffer = this.buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > MAX_MJPEG_BUFFER) {
      this.buffer = Buffer.alloc(0);
      return;
    }
    while (this.takePart()) {
      // keep taking whole parts
    }
  }

  /** Takes one whole part off the front of the buffer. False when there isn't one yet. */
  private takePart(): boolean {
    const start = this.buffer.indexOf(this.marker);
    if (start < 0) {
      // Keep only what could be the start of a boundary split across chunks.
      const keep = Math.min(this.buffer.length, this.marker.length);
      this.buffer = this.buffer.subarray(this.buffer.length - keep);
      return false;
    }
    const headerEnd = this.buffer.indexOf(HEADER_END, start + this.marker.length);
    if (headerEnd < 0) {
      this.buffer = this.buffer.subarray(start);
      return false;
    }
    const headers = this.buffer.subarray(start + this.marker.length, headerEnd).toString("latin1");
    const bodyStart = headerEnd + HEADER_END.length;
    const lengthMatch = /content-length\s*:\s*(\d+)/i.exec(headers);

    let body: Buffer;
    let consumedTo: number;
    if (lengthMatch) {
      const length = Number(lengthMatch[1]);
      if (this.buffer.length < bodyStart + length) {
        this.buffer = this.buffer.subarray(start);
        return false;
      }
      body = this.buffer.subarray(bodyStart, bodyStart + length);
      consumedTo = bodyStart + length;
    } else {
      const next = this.buffer.indexOf(this.marker, bodyStart);
      if (next < 0) {
        this.buffer = this.buffer.subarray(start);
        return false;
      }
      // The CRLF before the next boundary belongs to the boundary.
      let end = next;
      if (end >= 2 && this.buffer[end - 2] === 0x0d && this.buffer[end - 1] === 0x0a) end -= 2;
      body = this.buffer.subarray(bodyStart, end);
      consumedTo = next;
    }

    if (isJpeg(body)) this.onFrame(Buffer.from(body));
    this.buffer = this.buffer.subarray(consumedTo);
    return true;
  }
}

/** True when the bytes open with a JPEG start-of-image marker. */
export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
}
