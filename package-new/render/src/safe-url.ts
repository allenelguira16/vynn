const URL_ATTRIBUTES = new Set([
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

const HREF_ATTRIBUTES = new Set(["href", "xlink:href", "xlinkhref"]);
const BLOB_SOURCE_ELEMENTS = new Set(["img", "source", "audio", "video"]);
const IMAGE_DATA_ELEMENTS = new Set(["img", "source", "video"]);

function compactURLForSchemeCheck(value: string): string {
  let compact = "";
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) continue;
    compact += value[index];
  }
  return compact;
}

/** Reject executable URL schemes before a value reaches a platform host. */
export function assertSafeURLAttribute(
  name: string,
  value: string,
  elementName?: string,
): void {
  const attribute = name.toLowerCase();

  if (attribute === "srcset") {
    const compact = compactURLForSchemeCheck(value).toLowerCase();
    if (/(?:^|,)(?:javascript|vbscript|file|data):/.test(compact)) {
      throw new TypeError("[vynn/render]: Unsafe URL scheme in srcset attribute.");
    }
    return;
  }

  if (!URL_ATTRIBUTES.has(attribute)) return;

  const compact = compactURLForSchemeCheck(value);
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(compact)?.[1]?.toLowerCase();

  // Relative URLs have no scheme and remain valid.
  if (!scheme || scheme === "http" || scheme === "https") return;

  if (HREF_ATTRIBUTES.has(attribute) && (scheme === "mailto" || scheme === "tel")) {
    return;
  }

  const tag = (elementName ?? "").toLowerCase();
  if (
    scheme === "blob" &&
    ((attribute === "src" && BLOB_SOURCE_ELEMENTS.has(tag)) ||
      (attribute === "poster" && tag === "video"))
  ) {
    return;
  }

  if (
    scheme === "data" &&
    IMAGE_DATA_ELEMENTS.has(tag) &&
    (attribute === "src" || attribute === "poster") &&
    /^data:image\/(?:png|gif|jpe?g|webp|avif|bmp|x-icon);/i.test(compact)
  ) {
    return;
  }

  throw new TypeError(
    "[vynn/render]: Unsafe URL scheme \"" + scheme + "\" in " + attribute + " attribute.",
  );
}
