import { EventEmitter } from "node:events";
import { Writable } from "node:stream";
import type { ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";

import { addBaseToRequestUrl, getClientEntryDevUrl, toDevUrl, writeResponse } from "../../../src/plugins/app/http";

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

class BackpressureResponse extends EventEmitter {
  statusCode = 200;
  destroyed = false;
  writableEnded = false;
  headersSent = false;
  readonly headers = new Map<string, string>();
  readonly chunks: string[] = [];
  private firstWrite = true;

  setHeader(name: string, value: string): void {
    this.headers.set(name.toLowerCase(), value);
  }

  getHeader(name: string): string | undefined {
    return this.headers.get(name.toLowerCase());
  }

  removeHeader(name: string): void {
    this.headers.delete(name.toLowerCase());
  }

  write(chunk: string | Uint8Array): boolean {
    this.headersSent = true;
    this.chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
    if (this.firstWrite) {
      this.firstWrite = false;
      queueMicrotask(() => this.emit("drain"));
      return false;
    }
    return true;
  }

  end(): void {
    this.writableEnded = true;
  }

  destroy(): void {
    this.destroyed = true;
    this.emit("close");
  }
}

class DisconnectingResponse extends BackpressureResponse {
  override write(chunk: string | Uint8Array): boolean {
    const result = super.write(chunk);
    queueMicrotask(() => this.destroy());
    return result;
  }
}

describe("app HTTP edge cases", () => {
  it("chooses an authored client entry or the generated virtual entry", () => {
    const entries = {
      appSpecifier: null,
      clientFile: "/project/src/client.tsx",
      serverFile: null,
      middlewareFile: null,
      clientInput: "/project/src/client.tsx",
      clientIsGenerated: false,
      serverIsGenerated: false,
    };

    expect(getClientEntryDevUrl(entries, "/project", "/base/")).toBe("/base/src/client.tsx");
    expect(getClientEntryDevUrl({ ...entries, clientFile: null }, "/project", "/"))
      .toBe("/@id/__x00__virtual:vynn/client-entry");
  });

  it("keeps the root itself and query-only paths stable", async () => {
    expect(toDevUrl("/project", "/project")).toBe("/");
    expect(addBaseToRequestUrl("/", "/users?tab=recent")).toBe("/users?tab=recent");
    expect(addBaseToRequestUrl("/base", "/base?tab=recent")).toBe("/base?tab=recent");
  });

  it("waits for drain before reading the next uncompressed response chunk", async () => {
    const target = new BackpressureResponse();
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("first"));
          controller.enqueue(new TextEncoder().encode("second"));
          controller.close();
        },
      }),
    );

    await writeResponse(target as unknown as ServerResponse, response);

    expect(target.chunks.join("")).toBe("firstsecond");
    expect(target.writableEnded).toBe(true);
  });

  it("cancels an uncompressed response when the client closes during backpressure", async () => {
    let cancelled = false;
    const target = new DisconnectingResponse();
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("first"));
        },
        cancel() {
          cancelled = true;
        },
      }),
    );

    await writeResponse(target as unknown as ServerResponse, response);

    expect(target.destroyed).toBe(true);
    expect(cancelled).toBe(true);
  });

  it("propagates errors raised while reading an uncompressed response body", async () => {
    const failure = new Error("response stream failed");
    const target = new BackpressureResponse();
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(failure);
        },
      }),
    );

    await expect(writeResponse(target as unknown as ServerResponse, response)).rejects.toBe(
      failure,
    );
  });

  it("streams large compressed chunks and preserves a wildcard Vary header", async () => {
    const target = new BufferedResponse();
    const expected = Buffer.alloc(512 * 1024, "vynn");

    await writeResponse(
      target as unknown as ServerResponse,
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(expected);
            controller.close();
          },
        }),
        {
          headers: {
            "content-type": "text/html",
            vary: "*",
          },
        },
      ),
      { acceptEncoding: "gzip" },
    );

    expect(target.getHeader("content-encoding")).toBe("gzip");
    expect(target.getHeader("vary")).toBe("*");
    const { gunzipSync } = await import("node:zlib");
    expect(gunzipSync(target.body)).toEqual(expected);
  });

  it("does not rewrite a Vary header that already includes Accept-Encoding", async () => {
    const target = new BufferedResponse();

    await writeResponse(
      target as unknown as ServerResponse,
      new Response("vynn".repeat(4096), {
        headers: {
          "content-type": "text/html",
          vary: "Origin, accept-encoding",
        },
      }),
      { acceptEncoding: "gzip" },
    );

    expect(target.getHeader("vary")).toBe("Origin, accept-encoding");
  });

  it("does not copy response-owned transfer headers into the Node response", async () => {
    const target = new BackpressureResponse();
    const response = new Response("body", {
      headers: {
        "content-type": "text/plain",
        "content-length": "4",
        "transfer-encoding": "chunked",
      },
    });

    await writeResponse(target as unknown as ServerResponse, response);

    expect(target.getHeader("content-type")).toBe("text/plain");
    expect(target.getHeader("content-length")).toBeUndefined();
    expect(target.getHeader("transfer-encoding")).toBeUndefined();
  });
});
