/**
 * Reject names that can escape attribute syntax or create inline script
 * execution. Event handlers are installed through the host event API.
 */
export function assertSafeAttributeName(name: string): void {
  if (!/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(name)) {
    throw new TypeError(
      "[vynn/render]: Invalid attribute name " + JSON.stringify(name) + ".",
    );
  }

  if (/^on[a-z]/i.test(name)) {
    throw new TypeError(
      "[vynn/render]: Inline event-handler attributes are not supported. Use an event binding.",
    );
  }
}
