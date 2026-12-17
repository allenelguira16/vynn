const urlAttributes = new Set([
  "action",
  "archive",
  "background",
  "cite",
  "classid",
  "codebase",
  "data",
  "formaction",
  "href",
  "longdesc",
  "manifest",
  "poster",
  "profile",
  "src",
  "usemap",
  "xlink:href",
  "xlinkhref",
  "xml:base",
  "xmlbase",
]);

const hrefAttributes = new Set(["href", "xlink:href", "xlinkhref"]);
const blobSourceElements = new Set(["img", "source", "audio", "video"]);
const imageDataElements = new Set(["img", "source", "video"]);

function compactURLForSchemeCheck(value: string): string {
  let compact = "";
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) continue;
    compact += value[index];
  }
  return compact;
}

/**
 * Rejects executable or otherwise unsupported URL schemes before a URL is
 * written to either the browser DOM or the SSR attribute map.
 *
 * Relative URLs are intentionally preserved. The allowlist is deliberately
 * small because this is a framework-wide security boundary, not an app router.
 */
export function assertSafeURLAttribute(
  name: string,
  value: string,
  elementName?: string,
): void {
  const attribute = name.toLowerCase();

  if (attribute === "srcset") {
    // srcset has its own URL-list grammar (including commas inside data URLs).
    // Reject executable schemes without trying to rewrite that grammar.
    const compact = compactURLForSchemeCheck(value).toLowerCase();
    if (/(?:^|,)(?:javascript|vbscript|file|data):/.test(compact)) {
      throw new TypeError("[Vynn] Unsafe URL scheme in srcset attribute.");
    }
    return;
  }

  if (!urlAttributes.has(attribute)) return;

  // Browsers ignore ASCII whitespace and control characters in scheme parsing.
  // Remove them for inspection while preserving the original safe URL value.
  const compact = compactURLForSchemeCheck(value);
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(compact)?.[1]?.toLowerCase();

  if (!scheme || scheme === "http" || scheme === "https") return;

  if (hrefAttributes.has(attribute) && (scheme === "mailto" || scheme === "tel")) {
    return;
  }

  if (
    scheme === "blob" &&
    ((attribute === "src" && blobSourceElements.has((elementName ?? "").toLowerCase())) ||
      (attribute === "poster" && (elementName ?? "").toLowerCase() === "video"))
  ) {
    return;
  }

  if (
    scheme === "data" &&
    imageDataElements.has((elementName ?? "").toLowerCase()) &&
    (attribute === "src" || attribute === "poster") &&
    /^data:image\/(?:png|gif|jpe?g|webp|avif|bmp|x-icon);/i.test(compact)
  ) {
    return;
  }

  throw new TypeError(
    "[Vynn] Unsafe URL scheme \"" + scheme + "\" in " + attribute + " attribute.",
  );
}
