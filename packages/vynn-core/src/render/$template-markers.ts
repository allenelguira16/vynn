export function getTemplateAnchorMarker(id: string): string {
  if (id.startsWith("start-")) return "$vs" + id.slice("start-".length);
  return id.startsWith("s") ? "$v~" + id : "$v" + id;
}

export function getTemplateAnchorId(value: string): string | undefined {
  const escaped = /^\$v~([A-Za-z0-9_-]+)$/.exec(value);
  if (escaped) return escaped[1];

  const compact = /^\$v(s?)([A-Za-z0-9_-]+)$/.exec(value);
  if (compact) return (compact[1] ? "start-" : "") + compact[2];

  const legacy = /^vynn:slot:(start-)?([A-Za-z0-9_-]+)$/.exec(value);
  return legacy ? (legacy[1] ?? "") + legacy[2] : undefined;
}

export function normalizeTemplateTextAnchors(root: Node): void {
  const ownerDocument = root.ownerDocument ?? document;
  const walker = ownerDocument.createTreeWalker(root, 4);
  const textNodes: Text[] = [];
  let current: Node | null;

  while ((current = walker.nextNode())) {
    if (current.nodeType === 3) textNodes.push(current as Text);
  }

  const marker = /<!--(\$v(?:~[A-Za-z0-9_-]+|s?[A-Za-z0-9_-]+)|vynn:slot:(?:start-)?[A-Za-z0-9_-]+)-->/g;

  for (const text of textNodes) {
    const value = text.data;
    marker.lastIndex = 0;

    let match: RegExpExecArray | null;
    let offset = 0;
    let found = false;
    const replacement = ownerDocument.createDocumentFragment();

    while ((match = marker.exec(value))) {
      found = true;

      if (match.index > offset) {
        replacement.appendChild(ownerDocument.createTextNode(value.slice(offset, match.index)));
      }

      replacement.appendChild(ownerDocument.createComment(match[1]));
      offset = match.index + match[0].length;
    }

    if (!found) continue;

    if (offset < value.length) {
      replacement.appendChild(ownerDocument.createTextNode(value.slice(offset)));
    }

    text.parentNode?.replaceChild(replacement, text);
  }
}

