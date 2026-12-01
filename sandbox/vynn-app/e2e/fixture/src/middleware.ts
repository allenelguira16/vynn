import type { VynnMiddleware } from "vynn/server";

const disconnectedRequests = new Set<string>();
const encoder = new TextEncoder();

const middleware: VynnMiddleware = (context, next) => {
  const url = new URL(context.request.url);
  const nonce = context.request.headers.get("x-e2e-nonce");

  if (nonce) {
    context.response.nonce = nonce;
  }

  if (url.pathname.endsWith("/__e2e/ready")) {
    return new Response("ready", {
      headers: {
        "content-type": "text/plain; charset=utf-8",
      },
    });
  }

  if (url.pathname.endsWith("/__e2e/metadata")) {
    const id = url.searchParams.get("id") ?? "missing-id";
    context.response.status = 201;
    context.response.headers.set("x-e2e-request-id", id);
    context.cookies.set("phase7-request", id, {
      httpOnly: true,
      path: "/",
      sameSite: "Lax",
    });

    return new Response("metadata:" + id);
  }

  if (url.pathname.endsWith("/__e2e/abort")) {
    const id = url.searchParams.get("id") ?? "missing-id";
    const onAbort = () => disconnectedRequests.add(id);

    if (context.signal.aborted) {
      onAbort();
    } else {
      context.signal.addEventListener("abort", onAbort, { once: true });
    }

    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("connected"));
        },
      }),
      {
        headers: {
          "content-type": "text/plain; charset=utf-8",
        },
      },
    );
  }

  if (url.pathname.endsWith("/__e2e/abort-status")) {
    return Response.json([...disconnectedRequests]);
  }

  return next();
};

export default middleware;
