import { Writable } from "node:stream";
import type { ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";

import { writeResponse } from "../../../src/plugins/app/http";

class BufferedResponse extends Writable {
  statusCode = 200;
  readonly headers = new Map<string, string>();
  readonly chunks: Buffer[] = [];

  setHeader(name: string, value: string): void {
    this.headers.set(name.toLowerCase(), value);
  }

  getHeader(name: string): string | undefined {
    return this.headers.get(name.toLowerCase());
  }

  removeHeader(name: string): void {
    this.headers.delete(name.toLowerCase());
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(Buffer.from(chunk));
    callback();
  }

  get body(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

describe("compressed SSR response failures", () => {
  it("cancels the response body when the Node response is already closed", async () => {
    let cancelled = false;
    const target = new BufferedResponse();
    target.destroy();

    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("response body"));
        },
        cancel() {
          cancelled = true;
        },
      }),
      { headers: { "content-type": "text/html" } },
    );

    await writeResponse(
      target as unknown as ServerResponse,
      response,
      { acceptEncoding: "gzip" },
    );

    expect(cancelled).toBe(true);
    expect(target.body).toHaveLength(0);
  });

  it("propagates a compressed response body failure and destroys the target", async () => {
    const failure = new Error("compressed response stream failed");
    const target = new BufferedResponse();
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(failure);
        },
      }),
      { headers: { "content-type": "text/html" } },
    );

    await expect(
      writeResponse(
        target as unknown as ServerResponse,
        response,
        { acceptEncoding: "gzip" },
      ),
    ).rejects.toBe(failure);

    expect(target.destroyed).toBe(true);
  });
});
