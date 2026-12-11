/**
 * Browser-side counterpart of the server response status API.
 *
 * HTTP response metadata can only be changed while handling a server request.
 * Returning false mirrors the server implementation when no request writer is
 * active, without importing server-only Owner context into the client graph.
 */
export function setServerResponseStatus(status: number): boolean {
  if (!Number.isInteger(status) || status < 200 || status > 599) {
    throw new RangeError("[Vynn] Server response status must be an integer between 200 and 599.");
  }

  return false;
}
