const INTERNAL_RANGE_START_MARKER = "vynn:internal:start";
const INTERNAL_RANGE_END_MARKER = "vynn:internal:end";

function renderNonceAttribute(nonce?: string): string {
  if (!nonce) return "";
  const escaped = nonce.replace(/[&<>"']/g, character => {
    switch (character) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      case "'": return "&#39;";
      default: return character;
    }
  });
  return ' nonce="' + escaped + '"';
}

/** Move streamed preload links into document.head outside the hydrated app root. */
export function injectSsrPreloadLinks(links: string, nonce?: string): string {
  if (!links) return "";
  const serialized = JSON.stringify(links).replace(/</g, "\\u003c");
  const startMarker = JSON.stringify(INTERNAL_RANGE_START_MARKER);
  const endMarker = JSON.stringify(INTERNAL_RANGE_END_MARKER);
  return '<script' + renderNonceAttribute(nonce) +
    '>(()=>{const e=document.createElement("template");e.innerHTML=' + serialized +
    ',document.head.append(document.createComment(' + startMarker +
    '),e.content,document.createComment(' + endMarker +
    '))})(),document.currentScript.remove();</script>';
}
