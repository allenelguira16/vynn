import {
  createServer,
  request as sendHttpRequest,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from "node:http";

import { EventEmitter } from "node:events";
import { Readable } from "node:stream";

import { describe, expect, it, vi } from "vitest";

import { createListener, toWebRequest, writeResponse } from "../../src/server/node";

async function withHttpServer<T>(
  listener: RequestListener,
  run: (origin: string) => Promise<T>,
): Promise<T> {
  const server = createServer(listener);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The test server did not receive a TCP address.");
  }

  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();

    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
}

describe("server/node.ts", () => {
  it("converts an incoming Node request and removes hop-by-hop headers", async () => {
    await withHttpServer(async (incoming, response) => {
      const expressRequest = incoming as IncomingMessage & { originalUrl?: string };
      expressRequest.originalUrl = "/mounted/route?source=express";

      const request = toWebRequest(incoming, {
        origin: "https://public.example",
      });

      const body = await request.text();

      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          url: request.url,
          method: request.method,
          body,
          visibleHeader: request.headers.get("x-visible"),
          privateHeader: request.headers.get("x-private"),
        }),
      );
    }, async (origin) => {
      const result = await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
        const outgoing = sendHttpRequest(
          new URL("/original/path?ignored=true", origin),
          {
            method: "POST",
            headers: {
              connection: "x-private",
              "x-private": "do-not-forward",
              "x-visible": "keep-this",
            },
          },
          (incoming) => {
            let body = "";
            incoming.setEncoding("utf8");
            incoming.on("data", (chunk: string) => {
              body += chunk;
            });
            incoming.once("end", () => {
              resolve({ statusCode: incoming.statusCode ?? 0, body });
            });
          },
        );

        outgoing.once("error", reject);
        outgoing.end("request body");
      });

      expect(result.statusCode).toBe(200);

      const details = JSON.parse(result.body) as {
        url: string;
        method: string;
        body: string;
        visibleHeader: string | null;
        privateHeader: string | null;
      };

      expect(details).toEqual({
        url: "https://public.example/mounted/route?source=express",
        method: "POST",
        body: "request body",
        visibleHeader: "keep-this",
        privateHeader: null,
      });
    });
  });

  it("writes a Fetch Response through the Node listener without aborting on normal completion", async () => {
    let requestSignal: AbortSignal | undefined;
    await withHttpServer(
      createListener(async (request) => {
        requestSignal = request.signal;
        const body = await request.text();

        return new Response(`${request.method} ${new URL(request.url).pathname}: ${body}`, {
          status: 201,
          headers: {
            "content-type": "text/plain",
            "x-vynn-response": "written",
            connection: "upgrade",
          },
        });
      }),
      async (origin) => {
        const response = await fetch(`${origin}/api/items`, {
          method: "POST",
          body: "hello",
        });

        expect(response.status).toBe(201);
        expect(response.headers.get("x-vynn-response")).toBe("written");
        expect(response.headers.get("connection")).toBe("keep-alive");
        expect(await response.text()).toBe("POST /api/items: hello");
      },
    );

    expect(requestSignal?.aborted).toBe(false);
  });

  it("aborts the Fetch request signal when the client disconnects during handler work", async () => {
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let markAborted!: () => void;
    const aborted = new Promise<void>((resolve) => {
      markAborted = resolve;
    });

    await withHttpServer(
      createListener(async (request) => {
        await request.text();
        const waitForAbort = new Promise<void>((resolve) => {
          if (request.signal.aborted) {
            resolve();
            return;
          }
          request.signal.addEventListener("abort", () => resolve(), { once: true });
        });

        markStarted();
        await waitForAbort;
        markAborted();
        return new Response("the peer has disconnected");
      }),
      async (origin) => {
        await new Promise<void>((resolve, reject) => {
          const outgoing = sendHttpRequest(origin, { method: "POST" }, () => undefined);
          outgoing.once("error", () => undefined);
          outgoing.end("request body");
          void started.then(() => {
            outgoing.destroy();
            resolve();
          }, reject);
        });

        await aborted;
      },
    );
  });

  it("does not send a response body for HEAD requests", async () => {
    await withHttpServer(
      createListener(
        (request) =>
          new Response("this body should not be sent", {
            headers: { "x-request-method": request.method },
          }),
      ),
      async (origin) => {
        const response = await fetch(origin, { method: "HEAD" });

        expect(response.status).toBe(200);
        expect(response.headers.get("x-request-method")).toBe("HEAD");
        expect(await response.text()).toBe("");
      },
    );
  });

  it("reports handler errors and returns a safe 500 response", async () => {
    const failure = new Error("handler failed");
    const reportedErrors: unknown[] = [];
    const onError = vi.fn((error: unknown) => reportedErrors.push(error));

    await withHttpServer(
      createListener(
        () => {
          throw failure;
        },
        { onError },
      ),
      async (origin) => {
        const response = await fetch(origin);

        expect(response.status).toBe(500);
        expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
        expect(await response.text()).toBe("Internal Server Error");
        expect(onError).toHaveBeenCalledOnce();
        expect(reportedErrors).toEqual([failure]);
      },
    );
  });

class TestServerResponse extends EventEmitter {
  statusCode = 200;
  destroyed = false;
  writableEnded = false;
  writableFinished = false;
  headersSent = false;
  headers = new Map<string, string | number | readonly string[]>();
  chunks: string[] = [];
  backpressure = false;
  onWrite?: () => void;
  flushCalls = 0;

  setHeader(name: string, value: string | number | readonly string[]) {
    this.headers.set(name.toLowerCase(), value);
    return this;
  }

  write(chunk: string | Uint8Array) {
    this.chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
    this.headersSent = true;
    this.onWrite?.();
    return !this.backpressure;
  }

  end(chunk?: string | Uint8Array) {
    if (chunk !== undefined) {
      this.chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
    }
    this.writableEnded = true;
    this.writableFinished = true;
    return this;
  }

  destroy(error?: Error) {
    this.destroyed = true;
    this.emit("close", error);
    return this;
  }

  flush() {
    this.flushCalls++;
  }

  getHeader(name: string) {
    return this.headers.get(name.toLowerCase());
  }
}

function createIncomingRequest(
  overrides: Record<string, unknown> = {},
): IncomingMessage {
  const request = new Readable({
    read() {
      this.push(null);
    },
  });

  return Object.assign(request, {
    method: "GET",
    url: "/",
    headers: { host: "app.test" },
    aborted: false,
    socket: { encrypted: false },
    ...overrides,
  }) as unknown as IncomingMessage;
}

async function flushListener(): Promise<void> {
  await new Promise<void>(resolve => setImmediate(resolve));
}

describe("server/node.ts edge cases", () => {
  it("aborts the Web request when the incoming request is aborted", () => {
    const incoming = createIncomingRequest();
    const request = toWebRequest(incoming);

    incoming.emit("aborted");

    expect(request.signal.aborted).toBe(true);
  });

  it("aborts on an unfinished response close but ignores a normal finish", () => {
    const disconnectedIncoming = createIncomingRequest();
    const disconnectedResponse = new TestServerResponse();
    const disconnectedRequest = toWebRequest(disconnectedIncoming, {
      response: disconnectedResponse as unknown as ServerResponse,
    });

    disconnectedResponse.emit("close");
    expect(disconnectedRequest.signal.aborted).toBe(true);

    const finishedIncoming = createIncomingRequest();
    const finishedResponse = new TestServerResponse();
    const finishedRequest = toWebRequest(finishedIncoming, {
      response: finishedResponse as unknown as ServerResponse,
    });

    finishedResponse.writableFinished = true;
    finishedResponse.emit("finish");
    finishedResponse.emit("close");
    expect(finishedRequest.signal.aborted).toBe(false);
  });

  it("combines an external AbortSignal with Node connection cancellation", () => {
    const controller = new AbortController();
    const incoming = createIncomingRequest();
    const request = toWebRequest(incoming, { signal: controller.signal });

    controller.abort("cancelled by host");

    expect(request.signal.aborted).toBe(true);
    expect(request.signal.reason).toBe("cancelled by host");
  });

  it("uses request option callbacks and filters connection-nominated headers", () => {
    const incoming = createIncomingRequest({
      method: "HEAD",
      url: undefined,
      headers: {
        host: "internal.test",
        connection: [" X-Private, keep-alive", "x-another"],
        "x-private": "remove",
        "x-another": "remove too",
        "x-visible": ["first", "second"],
        "x-undefined": undefined,
      },
      socket: { encrypted: true },
    });
    const origin = vi.fn(() => "https://public.test:444/base?ignored=true");
    const url = vi.fn(() => "/rewritten/path?query=1");

    const request = toWebRequest(incoming, { origin, url });

    expect(request.url).toBe("https://public.test:444/rewritten/path?query=1");
    expect(request.method).toBe("HEAD");
    expect(request.headers.get("x-private")).toBeNull();
    expect(request.headers.get("x-another")).toBeNull();
    expect(request.headers.get("x-visible")).toBe("first, second");
    expect(request.headers.get("x-undefined")).toBeNull();
    expect(origin).toHaveBeenCalledWith(incoming);
    expect(url).toHaveBeenCalledWith(incoming);
  });

  it("uses localhost and the root path when the incoming host and URL are missing", () => {
    const request = toWebRequest(createIncomingRequest({
      url: undefined,
      headers: {},
      socket: { encrypted: true },
    }));

    expect(request.url).toBe("https://localhost/");
    expect(request.method).toBe("GET");
    expect(request.body).toBeNull();
  });

  it("writes an empty response and cancels a HEAD response body", async () => {
    const emptyTarget = new TestServerResponse();
    await writeResponse(emptyTarget as unknown as ServerResponse, new Response(null, { status: 204 }));

    expect(emptyTarget.statusCode).toBe(204);
    expect(emptyTarget.writableEnded).toBe(true);
    expect(emptyTarget.chunks).toEqual([]);

    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });
    const headTarget = new TestServerResponse();
    await writeResponse(
      headTarget as unknown as ServerResponse,
      new Response(body, { headers: { "x-response": "head" } }),
      "HEAD",
    );

    expect(headTarget.getHeader("x-response")).toBe("head");
    expect(headTarget.writableEnded).toBe(true);
    expect(cancelled).toBe(true);
  });

  it("filters response headers nominated by Connection and forwards multiple cookies", async () => {
    const headers = new Headers({
      connection: "x-private, x-another",
      "x-private": "remove",
      "x-another": "remove too",
      "x-visible": "keep",
    });
    headers.append("set-cookie", "first=1; Path=/");
    headers.append("set-cookie", "second=2; Path=/");

    const target = new TestServerResponse();
    await writeResponse(target as unknown as ServerResponse, new Response("ok", { headers }));

    expect(target.getHeader("connection")).toBeUndefined();
    expect(target.getHeader("x-private")).toBeUndefined();
    expect(target.getHeader("x-another")).toBeUndefined();
    expect(target.getHeader("x-visible")).toBe("keep");

    const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    if (typeof getSetCookie === "function") {
      expect(target.getHeader("set-cookie")).toEqual(["first=1; Path=/", "second=2; Path=/"]);
    }
  });

  it("waits for drain when the Node response applies backpressure", async () => {
    const target = new TestServerResponse();
    target.backpressure = true;
    target.onWrite = () => queueMicrotask(() => target.emit("drain"));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("first"));
        controller.enqueue(new TextEncoder().encode("second"));
        controller.close();
      },
    });

    await writeResponse(target as unknown as ServerResponse, new Response(body));

    expect(target.chunks).toEqual(["first", "second"]);
    expect(target.flushCalls).toBe(2);
    expect(target.writableEnded).toBe(true);
  });

  it("cancels a response stream when the client closes during backpressure", async () => {
    const target = new TestServerResponse();
    target.backpressure = true;
    target.onWrite = () => queueMicrotask(() => target.destroy());
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("first"));
      },
    });

    await expect(
      writeResponse(target as unknown as ServerResponse, new Response(body)),
    ).rejects.toThrow("client disconnected during the response stream");
    expect(target.destroyed).toBe(true);
    expect(target.writableEnded).toBe(false);
  });

  it("rejects backpressure when the response emits an error", async () => {
    const target = new TestServerResponse();
    const failure = new Error("socket write failed");
    target.backpressure = true;
    target.onWrite = () => queueMicrotask(() => target.emit("error", failure));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("first"));
      },
    });

    await expect(
      writeResponse(target as unknown as ServerResponse, new Response(body)),
    ).rejects.toBe(failure);
    expect(target.writableEnded).toBe(false);
  });

  it("cancels the unread body when the response is already destroyed", async () => {
    let cancelled = false;
    const target = new TestServerResponse();
    target.destroyed = true;
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });

    await writeResponse(target as unknown as ServerResponse, new Response(body));

    expect(cancelled).toBe(true);
    expect(target.writableEnded).toBe(false);
  });

  it("passes listener failures to next and swallows errors from onError", async () => {
    const failure = new Error("handler failed");
    const next = vi.fn();
    const onError = vi.fn(() => {
      throw new Error("reporter failed");
    });
    const target = new TestServerResponse();

    createListener(
      () => {
        throw failure;
      },
      { onError },
    )(
      createIncomingRequest(),
      target as unknown as ServerResponse,
      next,
    );

    await flushListener();

    expect(onError).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith(failure);
    expect(target.writableEnded).toBe(false);
  });

  it("returns a safe error for invalid handler responses", async () => {
    const target = new TestServerResponse();
    const onError = vi.fn();

    createListener(
      () => 42 as unknown as Response,
      { onError },
    )(createIncomingRequest(), target as unknown as ServerResponse);

    await flushListener();

    expect(onError).toHaveBeenCalledOnce();
    expect(target.statusCode).toBe(500);
    expect(target.getHeader("content-type")).toBe("text/plain; charset=utf-8");
    expect(target.chunks).toEqual(["Internal Server Error"]);
  });

  it("destroys a response when a stream fails after headers have been sent", async () => {
    const target = new TestServerResponse();
    const failure = new Error("late response failure");
    let sentFirstChunk = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sentFirstChunk) {
          sentFirstChunk = true;
          controller.enqueue(new TextEncoder().encode("first"));
        } else {
          controller.error(failure);
        }
      },
    });

    createListener(
      () => new Response(body),
    )(createIncomingRequest(), target as unknown as ServerResponse);

    await flushListener();

    expect(target.chunks).toEqual(["first"]);
    expect(target.destroyed).toBe(true);
    expect(target.writableEnded).toBe(false);
  });
});

});
