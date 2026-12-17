import { getOwnerContext, setOwnerContext } from "@vynn/reactivity/internal/context/owner-context";

type ServerResponseStatusWriter = (status: number) => void;

const SERVER_RESPONSE_STATUS_WRITER = Symbol.for("vynn.server-response-status-writer.v1");

/** Installs the request-local status writer used by server integrations. */
export function setServerResponseStatusWriter(writer: ServerResponseStatusWriter): void {
  setOwnerContext(SERVER_RESPONSE_STATUS_WRITER, writer);
}

/**
 * Sets the active server response status when a request context is available.
 * Returns false when called outside a server request.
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
