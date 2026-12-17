import { getOwnerContext, setOwnerContext } from "@vynn/reactivity/internal";

type ServerResponseStatusWriter = (status: number) => void;

const SERVER_RESPONSE_STATUS_WRITER = Symbol.for("vynn.server-response-status-writer.v1");

/** Installs the request-local response status writer on the active render Owner. */
export function setServerResponseStatusWriter(writer: ServerResponseStatusWriter): void {
  setOwnerContext(SERVER_RESPONSE_STATUS_WRITER, writer);
}

/**
 * Sets the active server response status when an SSR render is running.
 * Returns false when called outside a server render.
 */
export function setServerResponseStatus(status: number): boolean {
  if (!Number.isInteger(status) || status < 200 || status > 599) {
    throw new RangeError("[Vynn] Server response status must be an integer between 200 and 599.");
  }

  const writer = getOwnerContext<ServerResponseStatusWriter>(SERVER_RESPONSE_STATUS_WRITER);
  if (!writer) return false;

  writer(status);
  return true;
}
