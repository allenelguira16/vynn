import { escapeHtml } from "vynn/internal/utils/escape-html";

/** Serializes an optional CSP nonce as a safe script tag attribute. */
export function renderNonceAttribute(nonce?: string): string {
  return nonce ? ` nonce="${escapeHtml(nonce)}"` : "";
}
