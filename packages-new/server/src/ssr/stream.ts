import {
  renderValueToAsyncChunks,
  SSR_FLUSH,
  type AsyncChunkRunner,
  type AsyncSSRChunkSource
} from "./async.js";
import { PORTAL_BOOTSTRAP_MARKER } from "./portal-bootstrap.js";
import { SSR_ROUTER_PREFLIGHT } from "./async.js";

export interface RenderStreamOptions {
  readonly chunkSize?: number;
  readonly run?: AsyncChunkRunner;
  readonly portalBootstrap?: string;
  readonly onComplete?: () => void;
  readonly onCancel?: () => void;
}

export function renderToStream(
  node: AsyncSSRChunkSource,
  options: RenderStreamOptions = {}
): ReadableStream<Uint8Array> {
  const iterator = renderValueToAsyncChunks(node, options.run)[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  const chunkSize = Math.max(1024, options.chunkSize ?? 16_384);
  let completed = false;

  const complete = (): void => {
    if (completed) return;
    completed = true;
    options.onComplete?.();
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller): Promise<void> {
      try {
        let text = "";
        while (text.length < chunkSize) {
          const next = await iterator.next();
          if (next.done) {
            complete();
            if (text.length > 0) controller.enqueue(encoder.encode(text));
            controller.close();
            return;
          }
          if (next.value === SSR_ROUTER_PREFLIGHT) continue;
          if (next.value === SSR_FLUSH) {
            if (text.length > 0) {
              controller.enqueue(encoder.encode(text));
              return;
            }
            continue;
          }
          if (typeof next.value === "string" && next.value.includes(PORTAL_BOOTSTRAP_MARKER)) {
            if (text.length > 0) {
              controller.enqueue(encoder.encode(text));
              text = "";
            }
            if (options.portalBootstrap) {
              controller.enqueue(encoder.encode(options.portalBootstrap));
            }
            text += next.value.replace(PORTAL_BOOTSTRAP_MARKER, "");
            continue;
          }
          text += next.value;
        }
        controller.enqueue(encoder.encode(text));
      } catch (error) {
        complete();
        controller.error(error);
      }
    },
    async cancel(): Promise<void> {
      options.onCancel?.();
      try {
        await iterator.return?.(undefined);
      } finally {
        complete();
      }
    }
  });
}
