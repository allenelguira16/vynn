import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";

import { writeResponse } from "../../../src/plugins/app/http";

class MockServerResponse extends EventEmitter {
  statusCode = 200;
  destroyed = false;
  writableEnded = false;
  writableFinished = false;
  errored: Error | null = null;
  writeResults: boolean[] = [];
  afterWrite?: (response: MockServerResponse) => void;
  readonly headers = new Map<string, string>();
  readonly chunks: string[] = [];

  setHeader(name: string, value: string): this {
    this.headers.set(name.toLowerCase(), value);
    return this;
  }

  getHeader(name: string): string | undefined {
    return this.headers.get(name.toLowerCase());
  }

  removeHeader(name: string): this {
    this.headers.delete(name.toLowerCase());
    return this;
  }

  write(chunk: string | Uint8Array): boolean {
    this.chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
    const result = this.writeResults.shift() ?? true;
    if (this.afterWrite) {
      queueMicrotask(() => this.afterWrite?.(this));
    }
    return result;
  }

  end(chunk?: string | Uint8Array): this {
    if (chunk) {
      this.chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
    }
    this.writableEnded = true;
    this.writableFinished = true;
    this.emit("finish");
    return this;
  }

  destroy(error?: Error): this {
    this.errored = error ?? null;
    this.destroyed = true;
    this.emit("close");
    return this;
  }
}

function textBody(...chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new TextEncoder().encode(chunk));
      }
      controller.close();
    },
  });
}

describe("SSR response backpressure", () => {
  it("continues writing after each drain event", async () => {
    const target = new MockServerResponse();
    target.writeResults = [false, false];
    target.afterWrite = response => response.emit("drain");

    await writeResponse(
      target as unknown as ServerResponse,
      new Response(textBody("first", "second")),
    );

    expect(target.chunks).toEqual(["first", "second"]);
    expect(target.writableEnded).toBe(true);
    expect(target.listenerCount("drain")).toBe(0);
  });

  it("treats a close while waiting for drain as a normal cancellation", async () => {
    const target = new MockServerResponse();
    target.writeResults = [false];
    target.afterWrite = response => response.destroy();
    let bodyCancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("first"));
      },
      cancel() {
        bodyCancelled = true;
      },
    });

    await writeResponse(
      target as unknown as ServerResponse,
      new Response(body),
    );

    expect(target.chunks).toEqual(["first"]);
    expect(target.destroyed).toBe(true);
    expect(target.writableEnded).toBe(false);
    expect(bodyCancelled).toBe(true);
    expect(target.listenerCount("drain")).toBe(0);
  });

  it("cleans up when the response closes before drain listeners can wait", async () => {
    class DestroyOnBackpressureResponse extends MockServerResponse {
      override write(chunk: string | Uint8Array): boolean {
        const canContinue = super.write(chunk);
        if (!canContinue) this.destroyed = true;
        return canContinue;
      }
    }

    const target = new DestroyOnBackpressureResponse();
    target.writeResults = [false];

    await writeResponse(
      target as unknown as ServerResponse,
      new Response(textBody("first", "second")),
    );

    expect(target.chunks).toEqual(["first"]);
    expect(target.destroyed).toBe(true);
    expect(target.writableEnded).toBe(false);
    expect(target.listenerCount("drain")).toBe(0);
    expect(target.listenerCount("close")).toBe(0);
    expect(target.listenerCount("error")).toBe(0);
  });

  it("propagates a response error while waiting for drain", async () => {
    const target = new MockServerResponse();
    target.writeResults = [false];
    const failure = new Error("socket write failed");
    target.afterWrite = response => response.emit("error", failure);

    await expect(
      writeResponse(
        target as unknown as ServerResponse,
        new Response(textBody("first", "second")),
      ),
    ).rejects.toBe(failure);

    expect(target.chunks).toEqual(["first"]);
    expect(target.listenerCount("drain")).toBe(0);
    expect(target.listenerCount("error")).toBe(0);
  });

  it("cancels a compressed body when the response closes before piping starts", async () => {
    class CloseOnEncodingResponse extends MockServerResponse {
      override setHeader(name: string, value: string): this {
        super.setHeader(name, value);
        if (name.toLowerCase() === "content-encoding") this.destroy();
        return this;
      }
    }

    const target = new CloseOnEncodingResponse();
    let bodyCancelled = false;
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        bodyCancelled = true;
      },
    });

    await writeResponse(
      target as unknown as ServerResponse,
      new Response(body, {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
      { acceptEncoding: "gzip" },
    );

    expect(target.destroyed).toBe(true);
    expect(bodyCancelled).toBe(true);
  });
});
